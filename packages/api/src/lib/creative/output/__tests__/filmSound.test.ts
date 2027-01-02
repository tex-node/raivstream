import { execFile } from 'node:child_process';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { OutputService } from '../service';

/**
 * Wide and square versions of a narrated film, made with real FFmpeg on clips made here. Runs only when TEST_FFMPEG names an
 * FFmpeg program:
 *   TEST_FFMPEG=ffmpeg TEST_FONT=/path/to/font.ttf pnpm --filter @raivstream/api test filmSound
 */
const FFMPEG = process.env.TEST_FFMPEG;
const run = (args: string[]) => new Promise<string>((resolve, reject) => {
  execFile(FFMPEG!, ['-hide_banner', '-y', ...args], { maxBuffer: 1 << 26 }, (error, _out, err) => (error ? reject(new Error(err.slice(-1500))) : resolve(err)));
});
const probe = async (file: string) => {
  // No output: FFmpeg describes the file, then stops with an error that is not one here.
  const text = await new Promise<string>((resolve) => { execFile(FFMPEG!, ['-hide_banner', '-i', file], (_error, _out, err) => resolve(err)); });
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(text)!;
  return { hasAudioStream: /Stream.*Audio/.test(text), durationSeconds: Number(h) * 3600 + Number(m) * 60 + Number(s), text };
};

const MUSIC = 2000;
const CLIP = 300;
const voice = (index: number) => 600 + index * 70;

describe.skipIf(!FFMPEG)('the sound of wide and square versions', () => {
  let dir = '';
  const at = (name: string) => path.join(dir, name.replace(/[^\w.]/g, '_'));
  /** Loudness of one tone, so that each voice, the clips and the music can be told apart. */
  const tone = async (file: string, hz: number, from: number, seconds = 0.6) =>
    Number(/mean_volume: (-?[\d.]+|-inf)/.exec(await run(['-ss', String(from), '-t', String(seconds), '-i', file, '-vn', '-af', `bandpass=f=${hz}:w=25,bandpass=f=${hz}:w=25,volumedetect`, '-f', 'null', '-']))![1]);

  /** A film of `count` scenes, two seconds of narration each. `silent` scenes have words but no voice yet. */
  async function make(name: string, count: number, format: 'LANDSCAPE' | 'SQUARE', options: { silent?: number[]; music?: boolean; sceneSeconds?: number } = {}) {
    const scene = (index: number) => ({ sceneId: `S${index}`, narration: `Line ${index}`, estimatedDurationSeconds: options.sceneSeconds ?? 3 });
    const saved = { totalRuntimeSeconds: count * 3, scenes: Array.from({ length: count }, (_, index) => scene(index)) };
    // Narration and music were added after the version was approved, so only the current plan has them.
    const current = {
      ...saved,
      scenes: saved.scenes.map((entry, index) => (options.silent?.includes(index) ? entry : { ...entry, narrationUrl: `voice${index}.mp3` })),
      ...(options.music === false ? {} : { scoreUrl: 'music.mp3' }),
    };
    const row: Record<string, unknown> = { id: 'o1', projectId: 'p1', versionId: 'v1', format, durationSeconds: null, status: 'PENDING', version: { versionNumber: 1 } };
    const prisma = {
      creativeOutput: { findFirst: async () => row, findUnique: async () => row, update: async ({ data }: { data: object }) => Object.assign(row, data) },
      creativeApproval: { findUnique: async () => ({ status: 'APPROVED' }) },
      creativeVersion: { findUnique: async () => ({ id: 'v1', snapshot: { plan: saved } }) },
      creativeProductionPlan: { findUnique: async () => ({ plan: current }) },
      creativeProject: { findFirst: async () => ({ id: 'p1' }), findUnique: async () => null },
      // Every other clip has its own sound.
      creativeProducedAsset: { findMany: async () => saved.scenes.map((entry, index) => ({ sceneId: entry.sceneId, kind: 'VIDEO', status: 'READY', assetUrl: index % 2 ? 'mute.mp4' : 'sound.mp4' })) },
    };
    const output = await new OutputService().render(prisma as never, { projectId: 'p1', userId: 'u1', outputId: 'o1' } as never, {
      ffmpeg: async (args: string[]) => { await run(args); },
      probe,
      endCardPreflight: async () => ({ drawtext: true, font: true, ok: true }),
      fetch: (async (file: string) => new Response(new Uint8Array(await readFile(at(file))))) as never,
      upload: async (buffer: Buffer, key: string) => { await writeFile(at(key), buffer); return key; },
    });
    expect(output).toMatchObject({ status: 'READY', errorMessage: null });
    if (process.env.TEST_KEEP_DIR) await copyFile(at(output.assetUrl!), path.join(process.env.TEST_KEEP_DIR, name));
    return { file: at(output.assetUrl!), ...(await probe(at(output.assetUrl!))), recorded: output.durationSeconds! };
  }

  beforeAll(async () => {
    vi.stubEnv('RAIVSTREAM_END_CARD_FONT', process.env.TEST_FONT ?? '');
    dir = await mkdtemp(path.join(os.tmpdir(), 'film-sound-'));
    const clip = (name: string, sound: string[]) => run(['-f', 'lavfi', '-i', 'testsrc2=s=360x640:r=24:d=3', ...sound, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at(name)]);
    await Promise.all([
      clip('mute.mp4', []),
      clip('sound.mp4', ['-f', 'lavfi', '-i', `sine=${CLIP}:r=44100:d=3`, '-c:a', 'aac']),
      run(['-f', 'lavfi', '-i', `sine=${MUSIC}:r=44100:d=4`, at('music.mp3')]),
      // Narration arrives as 24 kHz mono, unlike the clips.
      ...Array.from({ length: 10 }, (_, index) => run(['-f', 'lavfi', '-i', `sine=${voice(index)}:r=24000:d=2`, '-ac', '1', at(`voice${index}.mp3`)])),
    ]);
  }, 60_000);
  afterAll(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

  it.each([['LANDSCAPE', '1920x1080'], ['SQUARE', '1080x1080']] as const)('%s keeps every voice in its place, with the music underneath', async (format, size) => {
    const made = await make(`short-${format}.mp4`, 3, format);
    expect(made.text).toContain(size);
    expect(made.durationSeconds).toBeGreaterThan(7.8); // three narrated scenes and the end card
    expect(made.durationSeconds).toBeLessThan(8.5);
    for (const index of [0, 1, 2]) {
      expect(await tone(made.file, voice(index), index * 2 + 0.7), `voice ${index}`).toBeGreaterThan(-35);
      expect(await tone(made.file, voice(index), ((index + 1) % 3) * 2 + 0.7), `voice ${index} elsewhere`).toBeLessThan(-45);
      const music = await tone(made.file, MUSIC, index * 2 + 0.7);
      expect(music, `music ${index}`).toBeGreaterThan(-45);
      expect(music).toBeLessThan(await tone(made.file, voice(index), index * 2 + 0.7) - 6);
    }
    expect(await tone(made.file, CLIP, 0.7)).toBeGreaterThan(-35);
  }, 180_000);

  it('plays a scene that has no voice yet at its own length, with its own sound', async () => {
    const made = await make('partial.mp4', 3, 'LANDSCAPE', { silent: [1, 2], music: false });
    expect(made.durationSeconds).toBeGreaterThan(9.8); // 2 narrated, 3 and 3 not, 2 end card
    expect(made.durationSeconds).toBeLessThan(10.5);
    expect(await tone(made.file, voice(0), 0.7)).toBeGreaterThan(-35);
    expect(await tone(made.file, CLIP, 3)).toBeLessThan(-60);
    expect(await tone(made.file, CLIP, 6)).toBeGreaterThan(-35);
  }, 180_000);

  // Nine or more scenes are rendered in chapters of up to 90 seconds: one chapter, then four, the last with no voice at all.
  it.each([['one chapter', 3], ['four chapters', 30]])('keeps the sound of a long film rendered in %s', async (name, sceneSeconds) => {
    vi.stubEnv('LONG_FILM_CHAPTER_BATCH_SIZE', '2');
    const made = await make(`long-${name}.mp4`, 10, 'LANDSCAPE', { silent: [8, 9], sceneSeconds });
    expect(made.durationSeconds).toBeGreaterThan(21.5);
    expect(made.durationSeconds).toBeLessThan(23);
    expect(Math.abs(made.durationSeconds - made.recorded)).toBeLessThan(0.5);
    for (const index of [0, 4, 7]) expect(await tone(made.file, voice(index), index * 2 + 0.7), `voice ${index}`).toBeGreaterThan(-35);
    for (const second of [1, 11, 20]) expect(await tone(made.file, MUSIC, second), `music at ${second}`).toBeGreaterThan(-45);
    expect(await tone(made.file, CLIP, 17)).toBeGreaterThan(-35);
  }, 180_000);
});
