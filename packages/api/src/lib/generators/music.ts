/**
 * Instrumental music from Mureka 9 on fal.ai, for every music button in Raivstream.
 *
 * Needs `MUSIC_GENERATION_ENABLED=true` and `FAL_KEY`. Callers also need an active credit rate, charge
 * before calling, and refund if this throws. The model chooses the track length; the film and story
 * renderers loop or trim a track to fit.
 */

import {
  createDefaultFalQueueTransport,
  normalizeFalQueueStatus,
  type FalQueueTransport,
} from '../mediaProviders/fal/falMediaProvider';
import { breakerFor } from '../resilience/circuitBreaker';

/** One fixed model, because the credit price is set against its cost per track. */
export const MUSIC_MODEL = 'mureka/v9/generate/instrumental';
/** Mureka refuses a longer prompt. */
export const MUSIC_PROMPT_MAX = 1024;

const TIMEOUT_MS = 4 * 60_000;
const POLL_MS = 2_000;

export interface MusicInput {
  prompt: string;
  negativePrompt?: string;
}

export interface MusicResult {
  audio: Buffer;
  mimeType: string;
}

export interface MusicDeps {
  env?: NodeJS.ProcessEnv;
  transport?: FalQueueTransport;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export function isMusicAvailable(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.MUSIC_GENERATION_ENABLED === 'true' && Boolean(env.FAL_KEY);
}

/** Shortens the description, never the "Avoid" part that keeps singing out. */
export function musicPrompt({ prompt, negativePrompt }: MusicInput): string {
  const avoid = negativePrompt ? ` Avoid: ${negativePrompt}` : '';
  return prompt.trim().slice(0, MUSIC_PROMPT_MAX - avoid.length).trimEnd() + avoid;
}

/** Makes one track and returns its bytes. Throws on any failure. */
export async function generateMusic(input: MusicInput, deps: MusicDeps = {}): Promise<MusicResult> {
  if (!isMusicAvailable(deps.env)) throw new Error('Music generation is not enabled.');
  const transport = deps.transport ?? createDefaultFalQueueTransport();
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); }));
  const now = deps.now ?? Date.now;

  return breakerFor('mureka').call(async () => {
    const requestId = await transport.submit(MUSIC_MODEL, { prompt: musicPrompt(input), num_outputs: 1, output_format: 'mp3' }, {});
    const deadline = now() + TIMEOUT_MS;
    for (;;) {
      const { status, error } = await transport.status(MUSIC_MODEL, requestId);
      const state = normalizeFalQueueStatus(status);
      if (state === 'completed') break;
      if (state === 'failed' || state === 'cancelled') throw new Error(`Music generation ${state}${error ? `: ${error}` : ''}`);
      if (now() >= deadline) {
        // The caller refunds the customer, so stop a track nobody will receive.
        await transport.cancel(MUSIC_MODEL, requestId).catch(() => {});
        throw Object.assign(new Error('Music took too long to make. Please try again.'), { code: 'TIMEOUT' });
      }
      await sleep(POLL_MS);
    }

    const result = await transport.result(MUSIC_MODEL, requestId) as { audio?: { url?: string; content_type?: string | null } } | undefined;
    const url = result?.audio?.url;
    if (!url) throw new Error('The music provider returned no audio.');
    const response = await (deps.fetchImpl ?? fetch)(url);
    if (!response.ok) throw Object.assign(new Error(`The finished music could not be downloaded (${response.status}).`), { status: response.status });
    const audio = Buffer.from(await response.arrayBuffer());
    if (audio.length === 0) throw new Error('The music provider returned an empty file.');
    const type = result.audio?.content_type;
    return { audio, mimeType: type?.startsWith('audio/') ? type : 'audio/mpeg' };
  });
}
