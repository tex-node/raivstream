/**
 * Turns a clip edit into one MP4, with the film renderer's own FFmpeg runner, limits, sizes and probe.
 *
 * Each clip is cut from a temporary copy, so the original is only ever read. Cuts hold exact frame
 * counts and uncompressed sound; the join copies the picture and compresses the sound once, which
 * keeps sound and picture together across many clips.
 */

import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { deriveOutput } from '../creative/output/derivation';
import { probeWithFfprobe, runEndCardPreflight, runFfmpeg, type MediaProbe } from '../creative/output/render';
import { buildConcatList } from '../story/shotConcat';
import { totalSeconds, wrapCaption, type ClipShape, type EditClip } from './rules';

const FPS = 30;
/** The upload page allows 500 MB. */
const MAX_SOURCE_BYTES = 550 * 1024 * 1024;
const DOWNLOAD_MS = 5 * 60_000;
/** Shorter than the queue's 30 minutes, so a slow export stops before the queue hands it out again. */
const DEADLINE_MS = 18 * 60_000;
/** How far past the end of a video a trim may reach. Browsers and FFmpeg can disagree slightly. */
const END_TOLERANCE_SECONDS = 0.5;

/** A failure whose message is written for the person who made the edit. */
export class ClipExportError extends Error {}

export interface ClipRenderDeps {
  ffmpeg?: (args: string[], expectedSeconds?: number) => Promise<void>;
  probe?: (filePath: string) => Promise<MediaProbe>;
  captionsReady?: () => Promise<boolean>;
  fetch?: typeof fetch;
  now?: () => number;
}

/** A file path inside a filter: forward slashes, with a Windows drive colon escaped. */
const filterPath = (file: string) => file.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "'\\''");

/** Large enough to read on a phone, and the same on every shape. */
export const captionFontSize = (width: number, height: number) => Math.round(Math.min(width, height) / 20);
/** In font sizes, leaving a margin on both sides. */
export const captionLineWidth = (width: number, height: number) => (width * 0.88) / captionFontSize(width, height);

export function buildCutArgs(opts: {
  input: string;
  output: string;
  start: number;
  frames: number;
  hasAudio: boolean;
  width: number;
  height: number;
  /** One file per caption line. Reading the words from a file means they can never become filter commands. */
  captionFiles: string[];
  /** The same for the label at the top of the picture. */
  labelFiles?: string[];
  fontFile?: string | null;
}): string[] {
  const { width, height } = opts;
  const length = (opts.frames / FPS).toFixed(4);
  const size = captionFontSize(width, height);
  const lineHeight = Math.round(size * 1.5);
  const bottom = Math.round(height * 0.88);
  const font = opts.fontFile ? `:fontfile='${filterPath(opts.fontFile)}'` : '';
  const words = (file: string, y: number) =>
    `drawtext=textfile='${filterPath(file)}':expansion=none${font}:fontcolor=white:fontsize=${size}:box=1:boxcolor=black@0.6:boxborderw=${Math.round(size * 0.22)}`
    + `:x=(w-text_w)/2:y=${y}`;
  const captions = [
    ...opts.captionFiles.map((file, index) => words(file, bottom - (opts.captionFiles.length - index) * lineHeight)),
    // Below the strip where phones and video apps put their own buttons.
    ...(opts.labelFiles ?? []).map((file, index) => words(file, Math.round(height * 0.1) + index * lineHeight)),
  ];
  const picture = [
    `fps=${FPS}`,
    `scale=${width}:${height}:force_original_aspect_ratio=increase`,
    `crop=${width}:${height}`,
    'setsar=1',
    // Holds the last frame if the file ends a moment before its stated length.
    'tpad=stop_mode=clone:stop_duration=1',
    ...captions,
    'format=yuv420p',
  ].join(',');
  const sound = opts.hasAudio
    ? '[0:a:0]aresample=48000:async=1:first_pts=0,aformat=sample_fmts=s16:channel_layouts=stereo,apad[a]'
    : 'anullsrc=channel_layout=stereo:sample_rate=48000,aformat=sample_fmts=s16[a]';
  return [
    '-ss', opts.start.toFixed(3),
    '-i', opts.input,
    '-filter_complex', `[0:v:0]${picture}[v];${sound}`,
    '-map', '[v]', '-map', '[a]',
    '-frames:v', String(opts.frames),
    '-t', length,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-video_track_timescale', '15360',
    '-c:a', 'pcm_s16le',
    '-map_metadata', '-1',
    opts.output,
  ];
}

async function download(url: string, file: string, doFetch: typeof fetch): Promise<void> {
  const response = await doFetch(url, { signal: AbortSignal.timeout(DOWNLOAD_MS) });
  if (!response.ok || !response.body) throw new Error(`clip download failed (${response.status})`);
  let bytes = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      bytes += chunk.length;
      done(bytes > MAX_SOURCE_BYTES ? new ClipExportError('One of the clips is too large to edit.') : null, chunk);
    },
  });
  // To disk as it arrives: phone videos are far too big to hold in the worker's memory.
  await pipeline(Readable.fromWeb(response.body as any), limit, createWriteStream(file));
}

/**
 * Makes the video and gives the finished file to `save` before the working folder is removed.
 * `locate` returns a fresh address for a clip, or null when it is no longer there to use.
 */
export async function renderClipEdit(
  edit: { shape: ClipShape; clips: EditClip[]; label?: string | null },
  locate: (source: string) => Promise<string | null>,
  save: (file: string) => Promise<void>,
  deps: ClipRenderDeps = {},
): Promise<{ durationSeconds: number }> {
  const ffmpeg = deps.ffmpeg ?? runFfmpeg;
  const probe = deps.probe ?? probeWithFfprobe;
  const captionsReady = deps.captionsReady ?? (async () => (await runEndCardPreflight()).ok);
  const now = deps.now ?? Date.now;
  const deadline = now() + DEADLINE_MS;
  const { targetWidth: width, targetHeight: height } = deriveOutput(edit.shape, null, totalSeconds(edit.clips));

  // Leaving the words out without saying so would be worse than not making the video.
  if ((edit.label || edit.clips.some((clip) => clip.caption)) && !await captionsReady()) {
    throw new ClipExportError(edit.label
      ? 'Your label cannot be added right now, so the video was not made. Please try again later.'
      : 'Captions cannot be added right now. Remove them, or try again later.');
  }

  const dir = await mkdtemp(path.join(os.tmpdir(), 'raivstream-clips-'));
  const writeLines = (text: string, name: string) =>
    Promise.all(wrapCaption(text, captionLineWidth(width, height)).map(async (line, row) => {
      const file = path.join(dir, `${name}-${row}.txt`);
      await writeFile(file, line, 'utf8');
      return file;
    }));
  try {
    const labelFiles = await writeLines(edit.label ?? '', 'label');
    const cuts: string[] = [];
    let frameTotal = 0;
    for (const [index, clip] of edit.clips.entries()) {
      if (now() > deadline) throw new ClipExportError('The video took too long to make. Try fewer or shorter clips.');
      const name = `Clip ${index + 1}`;
      const url = await locate(clip.source);
      if (!url) throw new ClipExportError(`${name} is no longer available. Remove it or choose another.`);

      const original = path.join(dir, 'original.bin');
      await download(url, original, deps.fetch ?? fetch);
      const info = await probe(original).catch(() => null);
      if (!info?.durationSeconds) throw new ClipExportError(`${name} could not be read. Remove it or choose another.`);
      if (clip.end > info.durationSeconds + END_TOLERANCE_SECONDS) {
        throw new ClipExportError(`${name} is trimmed past the end of its video. Trim it again.`);
      }
      const frames = Math.floor((Math.min(clip.end, info.durationSeconds) - clip.start) * FPS + 1e-6);
      if (frames < 1) throw new ClipExportError(`${name} is trimmed past the end of its video. Trim it again.`);

      const captionFiles = await writeLines(clip.caption, `caption-${index}`);
      const output = path.join(dir, `cut-${index}.mov`);
      await ffmpeg(buildCutArgs({
        input: original, output, start: clip.start, frames, hasAudio: info.hasAudioStream, width, height, captionFiles, labelFiles,
        fontFile: process.env.RAIVSTREAM_END_CARD_FONT,
      }), frames / FPS);
      await rm(original, { force: true });
      cuts.push(output);
      frameTotal += frames;
    }

    const list = path.join(dir, 'clips.txt');
    await writeFile(list, buildConcatList(cuts.map((cut) => cut.replace(/\\/g, '/'))), 'utf8');
    const finished = path.join(dir, 'finished.mp4');
    const expected = frameTotal / FPS;
    await ffmpeg([
      '-f', 'concat', '-safe', '0', '-i', list,
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart',
      finished,
    ], expected);

    // FFmpeg stops quietly at its size limit, so a short file must never be called finished.
    const result = await probe(finished).catch(() => null);
    if (!result?.durationSeconds || !result.hasAudioStream || Math.abs(result.durationSeconds - expected) > 0.25) {
      throw new Error(`finished clip edit failed its check: expected ${expected.toFixed(2)}s, got ${result?.durationSeconds ?? 'nothing'}`);
    }
    await save(finished);
    return { durationSeconds: result.durationSeconds };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
