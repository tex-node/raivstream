import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { renderShortCut } from '../shortCutRender';

/**
 * Real FFmpeg, on clips made here. Runs only when TEST_FFMPEG names an FFmpeg program:
 *   TEST_FFMPEG=ffmpeg TEST_FONT=/path/to/font.ttf pnpm --filter @raivstream/api test shortCutRealRender
 */
const FFMPEG = process.env.TEST_FFMPEG;
const run = (args: string[]) => new Promise<string>((resolve, reject) => {
  execFile(FFMPEG!, ['-hide_banner', '-y', ...args], { maxBuffer: 1 << 26 }, (error, _out, err) => (error ? reject(new Error(err.slice(-1500))) : resolve(err)));
});
const describeFile = (file: string) => run(['-i', file, '-f', 'null', '-']);
const probe = async (file: string) => {
  const text = await describeFile(file);
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(text)!;
  return { hasAudioStream: /Stream.*Audio/.test(text), durationSeconds: Number(h) * 3600 + Number(m) * 60 + Number(s) };
};

describe.skipIf(!FFMPEG)('short cuts made with real FFmpeg', () => {
  let dir = '';
  const at = (name: string) => path.join(dir, name);
  const colour = async (file: string, second: number) => {
    await run(['-ss', String(second), '-i', file, '-frames:v', '1', '-vf', 'crop=100:100,scale=1:1:flags=area,format=rgb24', '-f', 'rawvideo', at('pixel.raw')]);
    return [...await readFile(at('pixel.raw'))];
  };
  /** Loudness of one tone, so that voices, clips and music can be told apart. */
  const tone = async (file: string, hz: number, from: number, seconds: number) =>
    Number(/mean_volume: (-?[\d.]+|-inf)/.exec(await run(['-ss', String(from), '-t', String(seconds), '-i', file, '-af', `bandpass=f=${hz}:w=40,bandpass=f=${hz}:w=40,volumedetect`, '-f', 'null', '-']))![1]);
  const clip = async (name: string, size: string, rate: number, colours: Array<[string, number]>, hz?: number) => {
    const length = colours.reduce((sum, [, seconds]) => sum + seconds, 0);
    await run([
      ...colours.flatMap(([c, seconds]) => ['-f', 'lavfi', '-i', `color=${c}:s=${size}:r=${rate}:d=${seconds}`]),
      // Sound a little longer than the picture, as AI clips have.
      ...(hz ? ['-f', 'lavfi', '-i', `sine=${hz}:r=44100:d=${length + 0.15}`] : []),
      '-filter_complex', `${colours.map((_, i) => `[${i}]`).join('')}concat=n=${colours.length}[v]`, '-map', '[v]',
      ...(hz ? ['-map', String(colours.length), '-c:a', 'aac'] : []),
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at(name),
    ]);
  };
  const cut = async (name: string, input: Partial<Parameters<typeof renderShortCut>[0]> & Pick<Parameters<typeof renderShortCut>[0], 'scenes'>, size = [1080, 1920]) => {
    const made = await renderShortCut(
      { seconds: 15, derivation: { targetWidth: size[0]!, targetHeight: size[1]! }, r2Prefix: 'x', creatorHandle: 'ada', ...input },
      {
        ffmpeg: async (args) => { await run(args); },
        probe,
        endCardPreflight: async () => ({ drawtext: true, font: true, ok: true }),
        fetch: (async (file: string) => new Response(Readable.toWeb(createReadStream(at(file))) as never)) as never,
        upload: async (buffer) => { await writeFile(at(name), buffer); return name; },
      },
    );
    if (process.env.TEST_KEEP_DIR) await copyFile(at(name), path.join(process.env.TEST_KEEP_DIR, name));
    return { file: at(name), ...made };
  };

  beforeAll(async () => {
    process.env.RAIVSTREAM_END_CARD_FONT = process.env.TEST_FONT ?? '';
    dir = await mkdtemp(path.join(os.tmpdir(), 'short-real-'));
    await Promise.all([
      clip('hook.mp4', '720x1280', 24, [['red', 6]], 300),
      // Green only in the middle two seconds of eight.
      clip('middle.mp4', '720x1280', 30, [['white', 3], ['green', 2], ['white', 3]]),
      // The message is in the last three seconds.
      clip('closing.mp4', '1280x720', 30, [['white', 3], ['blue', 3]], 500),
      run(['-f', 'lavfi', '-i', 'color=yellow:s=800x800', '-frames:v', '1', at('still.png')]),
      run(['-f', 'lavfi', '-i', 'sine=900:d=7', at('line.mp3')]),
      run(['-f', 'lavfi', '-i', 'sine=2000:d=4', at('music.mp3')]),
    ]);
  }, 60_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it('keeps every scene in order, the whole closing scene, and comes out at 15 seconds', async () => {
    const { file, durationSeconds, moments } = await cut('plain.mp4', {
      scenes: [{ sceneId: '1', videoUrl: 'hook.mp4' }, { sceneId: '2', videoUrl: 'middle.mp4' }, { sceneId: '3', stillUrl: 'still.png' }, { sceneId: '4', videoUrl: 'closing.mp4' }],
    });
    expect(durationSeconds).toBeGreaterThan(14.8);
    expect(durationSeconds).toBeLessThanOrEqual(15.1);
    expect(await describeFile(file)).toMatch(/h264.*yuv420p.*1080x1920/);
    const starts = moments.map((_, i) => moments.slice(0, i).reduce((sum, m) => sum + m.frames / 30, 0));
    const middle = (i: number) => starts[i]! + moments[i]!.frames / 60;
    expect((await colour(file, middle(0)))[0]).toBeGreaterThan(200);
    const green = await colour(file, middle(1));
    expect(green[1]! - green[0]!).toBeGreaterThan(80);
    const yellow = await colour(file, middle(2));
    expect(yellow[0]! - yellow[2]!).toBeGreaterThan(150);
    const blue = await colour(file, 12.5);
    expect(blue[2]! - blue[0]!).toBeGreaterThan(150);
    // Each clip's own sound stays with its picture.
    expect(await tone(file, 300, 0.3, 1.5)).toBeGreaterThan(-35);
    expect(await tone(file, 300, starts[3]! + 0.5, 4)).toBeLessThan(-50);
    expect(await tone(file, 500, starts[3]! + 0.5, 4)).toBeGreaterThan(-35);
  }, 120_000);

  it('speaks the closing line in full over a longer picture, with music throughout', async () => {
    const { file, moments, durationSeconds } = await cut('voiced.mp4', {
      musicUrl: 'music.mp3',
      scenes: [{ sceneId: '1', videoUrl: 'hook.mp4', audioUrl: 'missing.mp3' }, { sceneId: '2', videoUrl: 'middle.mp4' }, { sceneId: '3', videoUrl: 'closing.mp4', audioUrl: 'line.mp3' }],
    }, [1080, 1080]);
    const from = (moments[0]!.frames + moments[1]!.frames) / 30;
    expect(from + moments[2]!.frames / 30).toBeLessThanOrEqual(13);
    expect(durationSeconds).toBeLessThanOrEqual(15.1);
    expect(await tone(file, 900, 0.2, from - 0.6)).toBeLessThan(-50);
    expect(await tone(file, 900, from + 0.1, 0.5)).toBeGreaterThan(-35);
    expect(await tone(file, 900, from + 6.3, 0.5)).toBeGreaterThan(-35);
    for (const second of [0.5, 5, 11]) expect(await tone(file, 2000, second, 0.5)).toBeGreaterThan(-45);
  }, 120_000);

  it('fits eleven scenes into 15 seconds', async () => {
    const { durationSeconds, moments } = await cut('many.mp4', {
      scenes: Array.from({ length: 11 }, (_, i) => ({ sceneId: String(i), videoUrl: i % 2 ? 'middle.mp4' : 'hook.mp4' })),
    }, [1920, 1080]);
    expect(moments).toHaveLength(11);
    expect(durationSeconds).toBeGreaterThan(14.8);
    expect(durationSeconds).toBeLessThanOrEqual(15.1);
  }, 120_000);
});
