/**
 * D-076 — VEED Fabric input safety.
 *
 * Fabric takes no text prompt: the request is `image_url` + `audio_url` +
 * `resolution`. That makes the uploaded media the entire safety surface, and
 * until now nothing inspected it (the only moderation in `generation.create`
 * ran `if (input.prompt)`, which a Fabric client never sends).
 *
 * Gate order in `generation.create`:
 *   consent → file types → image moderation → audio duration → credits → submit
 *
 * Everything here is fail-open on infrastructure failure (`unknown` verdicts are
 * logged, never used to reject): a moderation outage must not take the feature
 * down. The one hard gate is consent, which is client-supplied and free.
 */

import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { TRPCError } from '@trpc/server';
import { moderateImage } from './contentScanner';
import { transcribeAudio } from './mediaProviders/fal/falWhisper';
import { moderatePrompt } from './promptModeration';
import { openPrivateMedia, privateKeyOf } from './privateMedia';

export const VEED_IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic', 'heif'] as const;
export const VEED_AUDIO_EXTENSIONS = ['mp3', 'ogg', 'wav', 'm4a', 'aac'] as const;

/** Fabric caps audio at 1 minute; anything longer fails at the provider. */
export const VEED_MAX_AUDIO_SECONDS = 60;

const PROBE_TIMEOUT_MS = 5_000;
const FRAME_TIMEOUT_MS = 20_000;

/**
 * Extension of the URL *path*, ignoring query string and fragment.
 * R2/S3 URLs carry `?X-Amz-Signature=...`, so a naive `endsWith('.png')` check
 * rejects every signed URL.
 */
export function extensionOf(url: string): string | null {
  try {
    const path = new URL(url).pathname;
    const match = /\.([a-z0-9]+)$/i.exec(path);
    return match ? match[1]!.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Throws BAD_REQUEST for a disallowed image/audio extension. Pure — no I/O. */
export function assertVeedMediaTypes(seedImageUrl: string, audioUrl: string): void {
  const imageExt = extensionOf(seedImageUrl);
  if (!imageExt || !(VEED_IMAGE_EXTENSIONS as readonly string[]).includes(imageExt)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `VEED Fabric requires an image ending in one of: ${VEED_IMAGE_EXTENSIONS.join(', ')}.`,
    });
  }

  const audioExt = extensionOf(audioUrl);
  if (!audioExt || !(VEED_AUDIO_EXTENSIONS as readonly string[]).includes(audioExt)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `VEED Fabric requires audio ending in one of: ${VEED_AUDIO_EXTENSIONS.join(', ')}.`,
    });
  }
}

/**
 * SHA-256 of the URL, not the bytes.
 *
 * LIMITATION: a URL is not the media. The same host can serve different bytes
 * later, and the same bytes can move. The audit trail records `hashKind: 'url'`
 * so nobody mistakes this for a content fingerprint. Hashing fetched bytes would
 * be stronger but doubles the download cost on every request.
 */
export function hashUrl(url: string): string {
  return createHash('sha256').update(url).digest('hex');
}

function runCapture(
  bin: string,
  args: string[],
  timeoutMs: number,
): Promise<Buffer | null> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(bin, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    } catch {
      resolve(null);
      return;
    }

    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      resolve(null);
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk));
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 && chunks.length > 0 ? Buffer.concat(chunks) : null);
    });
  });
}

/**
 * ffprobe a remote URL. Returns null when the length cannot be read. The safety gate treats null as
 * "unknown" and carries on; per-second billing cannot, so one retry covers a slow first read.
 */
export async function probeRemoteAudioSeconds(url: string): Promise<number | null> {
  return (await probeOnce(url)) ?? probeOnce(url);
}

async function probeOnce(url: string): Promise<number | null> {
  const out = await runCapture(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', url],
    PROBE_TIMEOUT_MS,
  );
  if (!out) return null;
  const seconds = Number.parseFloat(out.toString().trim());
  return Number.isFinite(seconds) ? seconds : null;
}

/** First frame of a remote video as JPEG bytes (for the best-effort output scan). */
export async function extractFirstFrameJpeg(videoUrl: string): Promise<Buffer | null> {
  return runCapture(
    'ffmpeg',
    ['-hide_banner', '-loglevel', 'error', '-ss', '0', '-i', videoUrl, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1'],
    FRAME_TIMEOUT_MS,
  );
}

export interface VeedAuditEntry {
  userId: string;
  jobId: string;
  imageHash?: string;
  audioHash?: string;
  hashKind: 'url';
  consent: boolean; // false only on consent_missing
  consentAt: string;
  verdict: 'allowed' | 'flagged' | 'rejected' | 'unknown';
  reason?: string;
  detail?: string;
  /** Step 4b — audio content gate. Never contains raw transcript text. */
  audioVerdict?: 'allowed' | 'flagged' | 'unknown';
  audioReason?: string;
  transcriptHash?: string;
  transcriptEmpty?: boolean;
}

/** Structured audit line — the audit trail for now (no DB table in D-076). */
export function logVeedAudit(entry: VeedAuditEntry): void {
  console.info('[veed.audit]', JSON.stringify(entry));
}

export interface VeedGateResult {
  image: 'allowed' | 'unknown';
  audioSeconds: number | null;
  /** Step 4b outcome. `unknown` = transcription unavailable (fail-open). */
  audioVerdict: 'allowed' | 'unknown';
  audioReason?: string;
  transcriptHash?: string;
  transcriptEmpty?: boolean;
}

export interface VeedGateDeps {
  moderateImage: typeof moderateImage;
  probe: (url: string) => Promise<number | null>;
  log: (entry: VeedAuditEntry) => void;
  transcribe: (url: string, audioDurationSeconds?: number | null) => Promise<string>;
  moderateText: (text: string) => Promise<{ allowed: boolean; reason?: string }>;
}

const defaultGateDeps: VeedGateDeps = {
  moderateImage,
  probe: probeRemoteAudioSeconds,
  log: logVeedAudit,
  transcribe: transcribeAudio,
  moderateText: (text: string) => moderatePrompt(text),
};

/**
 * The full Fabric gate, in order: consent → file types → image → audio.
 *
 * Extracted from the router so the ORDER is testable — the expensive mistake
 * would be moderating after charging, or charging after a rejected image.
 * Throws TRPCError for every rejection, so nothing downstream runs.
 */
let gateDepsOverride: Partial<VeedGateDeps> | null = null;

/**
 * Test seam: substitute the gate's I/O (image moderator, ffprobe) without
 * replacing the gate itself — so tests exercise the real ordering logic while a
 * router wiring test can still drive `generation.create` end to end.
 */
export function __setVeedGateDepsForTests(deps: Partial<VeedGateDeps> | null): void {
  gateDepsOverride = deps;
}

/**
 * Length of an avatar recording, for the price shown before generating. Uses the same probe as the
 * gate, so the quote and the charge read the same number.
 */
export async function measureVeedAudioSeconds(audioUrl: string): Promise<number | null> {
  const ext = extensionOf(audioUrl);
  if ((!/^https?:\/\//i.test(audioUrl) && !privateKeyOf(audioUrl)) || !ext || !(VEED_AUDIO_EXTENSIONS as readonly string[]).includes(ext)) return null;
  const seconds = await (gateDepsOverride?.probe ?? defaultGateDeps.probe)(await openPrivateMedia(audioUrl));
  return seconds !== null && Number.isFinite(seconds) && seconds > 0 ? seconds : null;
}

export async function gateVeedFabricInputs(
  input: { consent?: boolean; seedImageUrl: string; audioUrl: string; userId: string },
  deps: Partial<VeedGateDeps> = {},
): Promise<VeedGateResult> {
  const d: VeedGateDeps = { ...defaultGateDeps, ...(gateDepsOverride ?? {}), ...deps };

  // A rejection must be as traceable as an approval. Every throw below audits
  // first, with `jobId: 'pre-create'` because the gate runs before the row
  // exists (rejected media must never create a job).
  type RejectReason =
    | 'consent_missing'
    | 'file_type_invalid'
    | 'image_flagged'
    | 'audio_too_long'
    | 'transcript_flagged';

  const auditRejection = (reason: RejectReason, detail?: string, consent = true): void => {
    d.log({
      userId: input.userId,
      jobId: 'pre-create',
      ...(input.seedImageUrl ? { imageHash: hashUrl(input.seedImageUrl) } : {}),
      ...(input.audioUrl ? { audioHash: hashUrl(input.audioUrl) } : {}),
      hashKind: 'url',
      consent,
      consentAt: new Date().toISOString(),
      verdict: 'rejected',
      reason,
      detail,
    });
  };

  // 1. Consent - cheapest gate, no I/O.
  if (input.consent !== true) {
    auditRejection('consent_missing', 'consent flag not set', false);
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'Consent attestation is required for VEED Fabric.',
    });
  }

  // 2. File types - no I/O.
  try {
    assertVeedMediaTypes(input.seedImageUrl, input.audioUrl);
  } catch (error) {
    auditRejection('file_type_invalid', (error as Error).message.slice(0, 200));
    throw error;
  }

  // The checks below fetch the files, so they need links that open. They fail open when a file cannot
  // be read: passing a private reference here would skip moderation without any error. The audit keeps
  // hashing the references, which stay the same from one link to the next.
  const [imageLink, audioLink] = await Promise.all([openPrivateMedia(input.seedImageUrl), openPrivateMedia(input.audioUrl)]);

  // 3. Image moderation. `unknown` (API down) passes: fail-open.
  const verdict = await d.moderateImage({ url: imageLink });
  if (verdict.verdict === 'flagged') {
    auditRejection('image_flagged', `imageVerdict=flagged reason=${verdict.reason ?? 'n/a'}`);
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'CONTENT_REJECTED: the presenter image violates our content guidelines.',
    });
  }

  // 4. Audio duration. Null (probe failed) passes and is logged as unknown.
  const audioSeconds = await d.probe(audioLink);
  if (audioSeconds !== null && audioSeconds > VEED_MAX_AUDIO_SECONDS) {
    auditRejection('audio_too_long', `receivedSeconds: ${Math.round(audioSeconds)}`);
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: `VEED Fabric audio must be ${VEED_MAX_AUDIO_SECONDS}s or shorter (received ${Math.round(audioSeconds)}s).`,
    });
  }

  // 4b. Transcribe the audio and moderate the words.
  // Policy (c): fail OPEN with a countable audit trail. If Whisper is down the
  // job proceeds, but `audioVerdict: 'unknown'` makes the blind spot visible.
  // A content rejection is the only hard stop.
  let audioVerdict: 'allowed' | 'unknown' = 'unknown';
  let audioReason: string | undefined;
  let transcriptHash: string | undefined;
  let transcriptEmpty: boolean | undefined;

  try {
    const transcript = await d.transcribe(audioLink, audioSeconds);
    const trimmed = (transcript ?? '').trim();
    transcriptEmpty = trimmed.length === 0;
    transcriptHash = createHash('sha256').update(transcript ?? '').digest('hex');

    // Silent / music-only audio has nothing to moderate; still recorded so the
    // audit shows "allowed because empty", not "allowed because checked".
    if (!transcriptEmpty) {
      const textVerdict = await d.moderateText(trimmed);
      if (!textVerdict.allowed) {
        auditRejection('transcript_flagged', `transcriptionRejected reason=${textVerdict.reason ?? 'n/a'}`);
        throw new TRPCError({
          code: 'BAD_REQUEST',
          message: `CONTENT_REJECTED: the audio track violates our content guidelines${textVerdict.reason ? ` (${textVerdict.reason})` : ''}.`,
        });
      }
    }

    audioVerdict = 'allowed';
  } catch (error) {
    // A moderation rejection is a decision, not an infrastructure failure.
    if (error instanceof TRPCError) throw error;

    audioVerdict = 'unknown';
    // Distinguish "we ran out of time" from "the provider refused": a timeout on
    // long audio is a capacity problem we can size for, a refusal is not.
    audioReason = /timed out/i.test((error as Error).message)
      ? 'transcription_timeout'
      : 'transcription_unavailable';
    console.warn('[veed.audit] transcription_failed', {
      reason: (error as Error).message,
    });
  }

  return {
    image: verdict.verdict === 'allowed' ? 'allowed' : 'unknown',
    audioSeconds,
    audioVerdict,
    audioReason,
    transcriptHash,
    transcriptEmpty,
  };
}

/**
 * Best-effort output scan: first frame of the rendered talking-video through the
 * image moderator. Logged, never blocking — the job is already COMPLETED and
 * paid for by the time this runs, so a failure here can only inform review.
 */
export async function scanVeedFabricOutput(input: {
  videoUrl: string | null;
  jobId: string;
  userId: string;
}): Promise<void> {
  if (!input.videoUrl) return;

  try {
    const frame = await extractFirstFrameJpeg(input.videoUrl);
    if (!frame) {
      console.warn('[veed.audit] output-scan', JSON.stringify({
        jobId: input.jobId, verdict: 'unknown', reason: 'frame extraction failed',
      }));
      return;
    }

    const verdict = await moderateImage({
      dataUrl: `data:image/jpeg;base64,${frame.toString('base64')}`,
    });

    console.info('[veed.audit] output-scan', JSON.stringify({
      jobId: input.jobId,
      userId: input.userId,
      verdict: verdict.verdict,
      reason: verdict.reason,
      categories: verdict.categories,
    }));
  } catch (error) {
    console.warn('[veed.audit] output-scan failed:', (error as Error).message);
  }
}
