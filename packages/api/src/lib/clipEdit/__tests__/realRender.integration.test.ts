import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import os from 'node:os';
import path from 'node:path';
import { renderClipEdit } from '../render';
import { editSchema, type ClipShape } from '../rules';

/**
 * Real FFmpeg, on clips made here. Runs only when TEST_FFMPEG names an FFmpeg program:
 *   TEST_FFMPEG=ffmpeg TEST_FONT=/path/to/font.ttf pnpm --filter @raivstream/api test:integration
 */
const FFMPEG = process.env.TEST_FFMPEG;
const KEEP = process.env.TEST_KEEP_DIR;

const run = (args: string[]) => new Promise<string>((resolve, reject) => {
  execFile(FFMPEG!, ['-hide_banner', '-y', ...args], { maxBuffer: 1 << 26 }, (error, _out, err) => (error ? reject(new Error(err.slice(-1500))) : resolve(err)));
});
/** The same facts ffprobe gives, read from FFmpeg itself. */
const describeFile = (file: string) => run(['-i', file, '-f', 'null', '-']);
const probe = async (file: string) => {
  const text = await describeFile(file);
  const [, h, m, s] = /Duration: (\d+):(\d+):([\d.]+)/.exec(text)!;
  return { hasAudioStream: /Stream.*Audio/.test(text), durationSeconds: Number(h) * 3600 + Number(m) * 60 + Number(s) };
};
const frames = async (file: string) => Number([...(await describeFile(file)).matchAll(/frame=\s*(\d+)/g)].at(-1)![1]);
/** Average colour of a small area at a moment, as [r, g, b]. */
const colour = async (dir: string, file: string, at: number, crop = 'crop=200:200') => {
  const out = path.join(dir, 'pixel.raw');
  await run(['-ss', String(at), '-i', file, '-frames:v', '1', '-vf', `${crop},scale=1:1:flags=area,format=rgb24`, '-f', 'rawvideo', out]);
  return [...await readFile(out)];
};
const loudness = async (file: string, from: number, seconds: number) =>
  Number(/mean_volume: (-?[\d.]+|-inf)/.exec(await run(['-ss', String(from), '-t', String(seconds), '-i', file, '-af', 'volumedetect', '-f', 'null', '-']))![1]);

describe.skipIf(!FFMPEG)('clip edits made with real FFmpeg', () => {
  let dir = '';
  const made: string[] = [];
  const clip = (source: string, start: number, end: number, caption = '') => ({ source, start, end, caption });
  const render = async (name: string, shape: ClipShape, clips: ReturnType<typeof clip>[], label?: string) => {
    const edit = editSchema.parse({ title: 'x', shape, clips });
    const out = path.join(dir, `${name}.mp4`);
    const result = await renderClipEdit({ ...edit, label }, async (source) => path.join(dir, source), (file) => copyFile(file, out), {
      ffmpeg: async (args) => { await run(args); },
      probe,
      captionsReady: async () => true,
      fetch: (async (file: string) => new Response(Readable.toWeb(createReadStream(file)) as never)) as never,
    });
    made.push(out);
    return { out, ...result };
  };

  beforeAll(async () => {
    process.env.RAIVSTREAM_END_CARD_FONT = process.env.TEST_FONT ?? '';
    dir = await mkdtemp(path.join(os.tmpdir(), 'clip-real-'));
    const at = (name: string) => path.join(dir, name);
    // A "phone" clip: stored sideways with a turn instruction, odd frame rate, mono sound, red then green after 2 s.
    await run(['-f', 'lavfi', '-i', 'color=red:s=640x360:r=29.97:d=2', '-f', 'lavfi', '-i', 'color=green:s=640x360:r=29.97:d=2', '-f', 'lavfi', '-i', 'sine=440:r=44100:d=4',
      '-filter_complex', '[0][1]concat=n=2[v]', '-map', '[v]', '-map', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '1', at('flat.mp4')]);
    await run(['-display_rotation', '90', '-i', at('flat.mp4'), '-c', 'copy', at('phone.mp4')]);
    // An "AI" clip: 24 frames a second, tall, blue, no sound.
    await run(['-f', 'lavfi', '-i', 'color=blue:s=720x1280:r=24:d=5', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', at('ai.mp4')]);
  }, 60_000);
  afterAll(async () => {
    if (KEEP) { await mkdir(KEEP, { recursive: true }); for (const file of made) await copyFile(file, path.join(KEEP, path.basename(file))); }
    await rm(dir, { recursive: true, force: true });
  });

  it('joins a phone clip and a silent AI clip in the chosen order, trimmed to the frame', async () => {
    const { out, durationSeconds } = await render('joined', 'PORTRAIT', [clip('ai.mp4', 1, 2.5), clip('phone.mp4', 1.5, 3), clip('ai.mp4', 0, 1)]);
    expect(durationSeconds).toBeCloseTo(4, 1);
    expect(await frames(out)).toBe(120);
    const info = await describeFile(out);
    expect(info).toMatch(/h264.*yuv420p.*1080x1920/);
    expect(info).toMatch(/aac.*48000 Hz, stereo/);
    const [blue, red, green, blueAgain] = [await colour(dir, out, 0.7), await colour(dir, out, 1.7), await colour(dir, out, 2.5), await colour(dir, out, 3.5)];
    expect(blue[2]).toBeGreaterThan(200);
    expect(red[0]).toBeGreaterThan(200);
    expect(green[1]).toBeGreaterThan(100);
    expect(green[0]).toBeLessThan(40);
    expect(blueAgain[2]).toBeGreaterThan(200);
    // Sound belongs to the phone clip only, and stays where that clip is.
    expect(await loudness(out, 0.1, 1.2)).toBeLessThan(-60);
    expect(await loudness(out, 1.7, 1.1)).toBeGreaterThan(-35);
    expect(await loudness(out, 3.2, 0.7)).toBeLessThan(-60);
  }, 120_000);

  it.each(['PORTRAIT', 'SQUARE', 'LANDSCAPE'] as const)('draws awkward captions inside a %s picture', async (shape) => {
    const caption = `Bob's 100%: "best" \\ [v];drop, %{pts} Ẹ káàbọ̀ ${'W'.repeat(60)}`;
    const { out } = await render(`caption-${shape}`, shape, [clip('ai.mp4', 0, 1, caption), clip('ai.mp4', 1, 2)]);
    // The lowest line sits just above 88% of the height.
    const line = 'crop=iw*0.1:ih*0.02:iw*0.45:ih*0.845';
    expect((await colour(dir, out, 0.5, line))[2]).not.toBe((await colour(dir, out, 1.5, line))[2]);
    // Nothing is drawn against either side or the bottom, where a phone hides it.
    for (const edge of ['crop=iw*0.02:ih*0.5:0:ih*0.45', 'crop=iw*0.02:ih*0.5:iw*0.98:ih*0.45', 'crop=iw:ih*0.05:0:ih*0.95']) {
      expect(await colour(dir, out, 0.5, edge)).toEqual(await colour(dir, out, 1.5, edge));
    }
  }, 120_000);

  it('draws the label at the top of every clip, clear of the captions', async () => {
    const clips = [clip('ai.mp4', 0, 1, 'I used to spend more on lunch than on transport.'), clip('phone.mp4', 0, 1, 'It has not leaked.')];
    const plain = (await render('unlabelled', 'PORTRAIT', clips)).out;
    const { out } = await render('labelled', 'PORTRAIT', clips, "Ad for Mama's Kitchen 100%. Includes clips made with AI");
    for (const at of [0.5, 1.5]) {
      const top = 'crop=iw*0.1:ih*0.02:iw*0.45:ih*0.102';
      expect(await colour(dir, out, at, top)).not.toEqual(await colour(dir, plain, at, top));
      // The very top, both sides and the captions are as they were.
      for (const area of ['crop=iw:ih*0.08:0:0', 'crop=iw*0.02:ih*0.3:0:0', 'crop=iw*0.02:ih*0.3:iw*0.98:0', 'crop=iw:ih*0.3:0:ih*0.6']) {
        const [now, before] = [await colour(dir, out, at, area), await colour(dir, plain, at, area)];
        now.forEach((value, index) => expect(Math.abs(value - before[index]!)).toBeLessThanOrEqual(2));
      }
    }
  }, 120_000);

  it('keeps sound and picture the same length across 20 clips', async () => {
    const { out, durationSeconds } = await render('twenty', 'SQUARE', Array.from({ length: 20 }, (_, i) => clip(i % 2 ? 'phone.mp4' : 'ai.mp4', 0.33, 0.97)));
    expect(await frames(out)).toBe(20 * 19);
    expect(durationSeconds).toBeCloseTo((20 * 19) / 30, 1);
    expect(await loudness(out, 12.15, 0.4)).toBeGreaterThan(-35);
  }, 180_000);

  it('refuses a trim beyond the end and a file that is not a video', async () => {
    await expect(render('late', 'PORTRAIT', [clip('ai.mp4', 4, 8)])).rejects.toThrow('past the end');
    await expect(render('gone', 'PORTRAIT', [clip('none.mp4', 0, 1)])).rejects.toThrow();
  }, 60_000);
});
