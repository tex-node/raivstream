import { EventEmitter } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Only ffprobe is faked, so the renderer's own default sound check is what runs here. */
const ffprobe = vi.hoisted(() => ({ streams: [] as string[], film: '180.0', scored: '180.0' }));
vi.mock('node:child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:child_process')>()),
  spawn: (_command: string, args: string[]) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: () => true });
    const duration = args.at(-1)!.endsWith('film-scored.mp4') ? ffprobe.scored : ffprobe.film;
    setImmediate(() => {
      child.stdout.emit('data', Buffer.from(JSON.stringify({
        streams: ffprobe.streams.map((codec_type) => ({ codec_type })),
        format: duration ? { duration } : {},
      })));
      child.emit('close', 0);
    });
    return child;
  },
}));

async function addMusic(sceneIds = ['S1', 'S2']) {
  // The shared test setup may already have loaded the renderer with the real ffprobe.
  vi.resetModules();
  const { renderChapteredDerivative } = await import('../chapteredRender');
  const ffmpeg = vi.fn(async (args: string[]) => { await writeFile(args.at(-1)!, 'scored'); });
  const result = await renderChapteredDerivative(
    {
      scenes: sceneIds.map((sceneId) => ({ sceneId, videoUrl: `https://cdn/${sceneId}.mp4` })),
      chapters: sceneIds.map((sceneId, index) => ({
        index, sceneIds: [sceneId], startSeconds: index * 90, endSeconds: index * 90 + 90, runtimeSeconds: 90,
      })),
      derivation: { targetWidth: 720, targetHeight: 1280, declaredDurationSeconds: 180 } as never,
      r2Prefix: 'creative/p1/outputs/o1',
      backgroundMusicUrl: 'https://cdn/score.mp3',
    },
    {
      renderChapter: async () => ({ assetUrl: 'https://cdn/chapter.mp4', endCardApplied: false, durationSeconds: 90 }),
      concatChapters: async () => ({ assetUrl: 'https://cdn/film.mp4', durationSeconds: 180 }),
    },
    { ffmpeg, fetch: (async () => new Response('media')) as never, upload: async (_buffer: Buffer, key: string) => `https://cdn/${key}` },
  );
  return { result, ffmpeg, command: ffmpeg.mock.calls[0]?.[0].join(' ') ?? '' };
}

afterEach(() => Object.assign(ffprobe, { streams: [], film: '180.0', scored: '180.0' }));

describe('adding music to a finished long film', () => {
  it('keeps the narration when the film has sound', async () => {
    ffprobe.streams = ['video', 'audio'];
    const { command, result } = await addMusic();
    expect(command).toContain('[0:a]');
    expect(command).toContain('amix');
    expect(result.assetUrl).toBe('https://cdn/creative/p1/outputs/o1/film-scored.mp4');
  });

  it('uses the music alone when the film is silent', async () => {
    ffprobe.streams = ['video'];
    const { command } = await addMusic();
    expect(command).toContain('-map 1:a:0');
    expect(command).not.toContain('amix');
  });

  it('adds the music to a film of a single chapter', async () => {
    ffprobe.streams = ['video', 'audio'];
    const { result } = await addMusic(['S1']);
    expect(result.assetUrl).toBe('https://cdn/creative/p1/outputs/o1/film-scored.mp4');
  });

  it('never starts a mix it cannot bound', async () => {
    Object.assign(ffprobe, { streams: ['video', 'audio'], film: '' });
    await expect(addMusic()).rejects.toThrow('could not be measured');
  });

  it('rejects a scored film of the wrong length', async () => {
    Object.assign(ffprobe, { streams: ['video', 'audio'], scored: '120.0' });
    await expect(addMusic()).rejects.toThrow('120.00s but the film was 180.00s');
  });
});
