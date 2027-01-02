/**
 * Renders a short cut (FILM-4). `shortCut.ts` decides the moments; this file makes the video.
 *
 * Each moment becomes its own piece with exactly as much sound as picture, then the pieces are joined once. Clips keep
 * their own sound. Narration is left out except for the closing line, which plays in full, because a sentence cut in half
 * says nothing. The film's music runs underneath from start to finish.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { uploadBufferToR2 } from '../../r2';
import type { OutputDerivation } from './derivation';
import {
  buildEndCardArgs,
  END_CARD_FALLBACK_HANDLE,
  preflightFailureMessage,
  probeWithFfprobe,
  runEndCardPreflight,
  runFfmpeg,
  type OutputRenderDeps,
  type RenderScene,
} from './render';
import { planShortCut, ShortCutError, type Moment } from './shortCut';

const DOWNLOADS_AT_ONCE = 4;
const SOUND = 'aresample=48000,aformat=sample_fmts=s16:channel_layouts=stereo';

interface Source {
  file: string;
  still: boolean;
  hasSound: boolean;
  seconds: number | null;
}

function pieceArgs(source: Source, moment: Moment, line: string | null, size: { width: number; height: number }, out: string): string[] {
  const length = (moment.frames / 30).toFixed(4);
  const args = source.still
    ? ['-loop', '1', '-framerate', '30', '-i', source.file]
    // Looped only when the closing line is longer than its clip, as in the full film.
    : [...(line ? ['-stream_loop', '-1'] : []), '-ss', moment.start.toFixed(3), '-i', source.file];
  const filters = [
    // A file is often measured a little longer than its picture. Holding the last frame covers that gap.
    `[0:v]scale=${size.width}:${size.height}:force_original_aspect_ratio=increase,crop=${size.width}:${size.height},setsar=1,fps=30,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop=-1[v]`,
  ];
  const sounds: string[] = [];
  let input = 1;
  const addSound = (file: string, before: string[], fade: string) => {
    args.push(...before, '-i', file);
    filters.push(`[${input}:a]${SOUND},asetpts=PTS-STARTPTS${fade}[a${input}]`);
    sounds.push(`[a${input}]`);
    input += 1;
  };
  if (source.hasSound) {
    // Opened a second time so that the clip's sound never loops. Short fades stop a click at each join.
    addSound(source.file, ['-ss', moment.start.toFixed(3)], `,atrim=duration=${length},afade=t=in:d=0.05,afade=t=out:st=${Math.max(0, moment.frames / 30 - 0.05).toFixed(4)}:d=0.05`);
  }
  if (line) addSound(line, [], '');
  if (sounds.length === 0) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
    sounds.push('[1:a]');
  }
  filters.push(`${sounds.join('')}amix=inputs=${sounds.length}:duration=longest:normalize=0,apad,atrim=duration=${length}[a]`);
  return [
    ...args,
    '-filter_complex', filters.join(';'),
    '-map', '[v]', '-map', '[a]',
    '-frames:v', String(moment.frames),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    // Uncompressed until the join: compressed sound adds a few milliseconds to every piece.
    '-c:a', 'pcm_s16le',
    '-t', length,
    out,
  ];
}

function joinArgs(list: string, music: string | null, seconds: number, out: string): string[] {
  const end = ['-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-t', seconds.toFixed(4), '-movflags', '+faststart', out];
  const pieces = ['-f', 'concat', '-safe', '0', '-i', list];
  if (!music) return [...pieces, '-map', '0:v', '-map', '0:a', ...end];
  return [
    ...pieces,
    '-stream_loop', '-1', '-i', music,
    '-filter_complex',
    `[1:a]${SOUND},volume=0.3,afade=t=out:st=${Math.max(0, seconds - 1).toFixed(3)}:d=1[m];[0:a][m]amix=inputs=2:duration=first:normalize=0[a]`,
    '-map', '0:v', '-map', '[a]', ...end,
  ];
}

export async function renderShortCut(
  input: {
    /** Every scene of the film, in order. The last one is the closing scene. */
    scenes: RenderScene[];
    seconds: number;
    derivation: Pick<OutputDerivation, 'targetWidth' | 'targetHeight'>;
    r2Prefix: string;
    musicUrl?: string | null;
    creatorHandle?: string | null;
  },
  deps: OutputRenderDeps = {},
): Promise<{ assetUrl: string; durationSeconds: number | null; moments: Moment[] }> {
  const ffmpeg = deps.ffmpeg ?? runFfmpeg;
  const probe = deps.probe ?? probeWithFfprobe;
  const size = { width: input.derivation.targetWidth, height: input.derivation.targetHeight };
  const dir = await mkdtemp(path.join(os.tmpdir(), 'raivstream-short-'));
  const at = (name: string) => path.join(dir, name);
  const download = async (url: string, name: string, what: string) => {
    const response = await (deps.fetch ?? fetch)(url);
    if (!response.ok) throw new Error(`Could not read ${what} (${response.status}).`);
    await writeFile(at(name), Buffer.from(await response.arrayBuffer()));
    return at(name);
  };

  try {
    const lineUrl = input.scenes.at(-1)?.audioUrl;
    const line = lineUrl ? await download(lineUrl, 'line.bin', 'the closing line') : null;
    const lineSeconds = line ? (await probe(line)).durationSeconds : null;
    if (line && !lineSeconds) throw new Error('Could not measure the closing line.');

    const sources: Source[] = new Array(input.scenes.length);
    for (let from = 0; from < input.scenes.length; from += DOWNLOADS_AT_ONCE) {
      await Promise.all(input.scenes.slice(from, from + DOWNLOADS_AT_ONCE).map(async (scene, offset) => {
        const index = from + offset;
        const url = scene.videoUrl ?? scene.stillUrl;
        if (!url) throw new ShortCutError(`Scene ${index + 1} has no picture or video yet. Make it first.`);
        const file = await download(url, `source-${index}.bin`, `scene ${index + 1}`);
        const still = !scene.videoUrl;
        const facts = still ? null : await probe(file);
        if (facts && !facts.durationSeconds) throw new Error(`Could not measure scene ${index + 1}.`);
        sources[index] = { file, still, hasSound: facts?.hasAudioStream ?? false, seconds: facts?.durationSeconds ?? null };
      }));
    }

    const moments = planShortCut(
      sources.map((source, index) => ({ clipSeconds: source.seconds, lineSeconds: index === sources.length - 1 ? lineSeconds : null })),
      input.seconds,
    );

    const pieces: string[] = [];
    for (const [index, moment] of moments.entries()) {
      const piece = at(`piece-${index}.mov`);
      await ffmpeg(pieceArgs(sources[index]!, moment, index === moments.length - 1 ? line : null, size, piece));
      pieces.push(piece);
      await rm(sources[index]!.file, { force: true });
    }

    const seconds = moments.reduce((sum, moment) => sum + moment.frames, 0) / 30;
    const music = input.musicUrl ? await download(input.musicUrl, 'music.bin', 'the music') : null;
    await writeFile(at('pieces.txt'), pieces.map((piece) => `file '${path.basename(piece)}'\n`).join(''));
    let finished = at('joined.mp4');
    await ffmpeg(joinArgs(at('pieces.txt'), music, seconds, finished));

    const ready = await (deps.endCardPreflight ?? runEndCardPreflight)();
    if (ready.ok) {
      await ffmpeg(buildEndCardArgs({
        mainPath: finished,
        mainHasAudio: true,
        mainDurationSeconds: seconds,
        outputPath: at('final.mp4'),
        ...size,
        handle: input.creatorHandle?.trim() || END_CARD_FALLBACK_HANDLE,
        fontFile: process.env.RAIVSTREAM_END_CARD_FONT ?? null,
      }));
      finished = at('final.mp4');
    } else {
      console.warn(`[short-cut] end card skipped: ${preflightFailureMessage(ready)}`);
    }

    const { durationSeconds } = await probe(finished);
    if (!durationSeconds || durationSeconds > input.seconds + 0.2) {
      throw new Error(`The short cut came out at ${durationSeconds ?? 'an unknown number of'} seconds instead of ${input.seconds}.`);
    }
    const assetUrl = await (deps.upload ?? uploadBufferToR2)(await readFile(finished), `${input.r2Prefix}/out.mp4`, 'video/mp4');
    if (!assetUrl) throw new Error('The short cut could not be stored.');
    return { assetUrl, durationSeconds, moments };
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}
