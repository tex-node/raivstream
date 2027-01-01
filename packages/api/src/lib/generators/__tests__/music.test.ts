import { describe, expect, it, vi } from 'vitest';
import { generateMusic, isMusicAvailable, MUSIC_MODEL, MUSIC_PROMPT_MAX, musicPrompt } from '../music';

const env = { MUSIC_GENERATION_ENABLED: 'true', FAL_KEY: 'test' } as unknown as NodeJS.ProcessEnv;

function setup(statuses = ['IN_QUEUE', 'IN_PROGRESS', 'COMPLETED'], file: unknown = { url: 'https://v3.fal.media/a.mp3', content_type: 'audio/mpeg' }) {
  let time = 0;
  const transport = {
    submit: vi.fn(async () => 'req-1'),
    status: vi.fn(async () => ({ status: statuses.length > 1 ? statuses.shift()! : statuses[0]! })),
    result: vi.fn(async () => ({ audio: file })),
    cancel: vi.fn(async () => undefined),
  };
  const fetchImpl = vi.fn(async () => new Response('mp3-bytes'));
  return { env, transport, fetchImpl: fetchImpl as unknown as typeof fetch, now: () => time, sleep: async (ms: number) => { time += ms; } };
}

describe('music', () => {
  it('needs both the switch and the fal key', async () => {
    expect(isMusicAvailable(env)).toBe(true);
    expect(isMusicAvailable({ ...env, FAL_KEY: '' })).toBe(false);
    expect(isMusicAvailable({ ...env, MUSIC_GENERATION_ENABLED: 'false' })).toBe(false);
    const deps = setup();
    await expect(generateMusic({ prompt: 'piano' }, { ...deps, env: {} as NodeJS.ProcessEnv })).rejects.toThrow(/not enabled/);
    expect(deps.transport.submit).not.toHaveBeenCalled();
  });

  it('asks Mureka 9 for one instrumental, waits, and returns the file', async () => {
    const deps = setup();
    const result = await generateMusic({ prompt: 'Warm piano', negativePrompt: 'vocals' }, deps);
    expect(deps.transport.submit).toHaveBeenCalledTimes(1);
    expect(deps.transport.submit).toHaveBeenCalledWith(MUSIC_MODEL, { prompt: 'Warm piano Avoid: vocals', num_outputs: 1, output_format: 'mp3' }, {});
    expect(result).toEqual({ audio: Buffer.from('mp3-bytes'), mimeType: 'audio/mpeg' });
  });

  it('treats an unlabelled file as mp3', async () => {
    const result = await generateMusic({ prompt: 'piano' }, setup(['COMPLETED'], { url: 'https://v3.fal.media/a', content_type: 'application/octet-stream' }));
    expect(result.mimeType).toBe('audio/mpeg');
  });

  it('keeps within the prompt limit without losing what to avoid', () => {
    const text = musicPrompt({ prompt: 'x'.repeat(2000), negativePrompt: 'vocals, singing' });
    expect(text).toHaveLength(MUSIC_PROMPT_MAX);
    expect(text.endsWith(' Avoid: vocals, singing')).toBe(true);
  });

  it('gives up on a stuck track and cancels it', async () => {
    const deps = setup(['IN_PROGRESS']);
    await expect(generateMusic({ prompt: 'piano' }, deps)).rejects.toThrow(/too long/);
    expect(deps.transport.cancel).toHaveBeenCalledWith(MUSIC_MODEL, 'req-1');
  });

  it('throws when the track fails, is missing, or cannot be downloaded', async () => {
    await expect(generateMusic({ prompt: 'piano' }, setup(['FAILED']))).rejects.toThrow(/failed/);
    await expect(generateMusic({ prompt: 'piano' }, setup(['COMPLETED'], null))).rejects.toThrow(/no audio/);
    await expect(generateMusic({ prompt: 'piano' }, { ...setup(['COMPLETED']), fetchImpl: (async () => new Response('', { status: 404 })) as typeof fetch })).rejects.toThrow(/404/);
  });
});
