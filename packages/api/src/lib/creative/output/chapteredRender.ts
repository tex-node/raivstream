/**
 * Chaptered rendering (10.1 execution half, 2026-12-13).
 *
 * The planner (`production/longFilm.ts`) turns a length target into chapters of ≤ 90 s of footage. This module renders each
 * chapter through the same `renderOutputDerivative` the short path uses — so a chapter is a real film with the same
 * derivation, segment cache and verification — then concatenates the chapter files into the final film.
 *
 * Why this shape:
 *
 *   - **A chapter is a checkpoint.** If chapter 6 fails, chapters 1–5 are already rendered and their URLs are known; a
 *     retry re-renders the failed chapter, not a ten-minute film that just died at the nine-minute mark.
 *   - **Every ffmpeg call stays small.** The assembler caps itself at ten minutes of wall clock; each chapter is ~90 s of
 *     footage, which is a fraction of that even under load.
 *   - **The end card is appended once.** Chapters render with `omitEndCard`, and the card is appended to the concatenated
 *     film by the caller's final pass — or left out here, because the concat is a stream copy and must not re-encode.
 *
 * The concatenation is a stream-copy concat (identical encoder settings, since every chapter came from the same renderer),
 * followed by an ffprobe duration check against the sum of the chapters. A duration mismatch fails the film rather than
 * shipping a truncated one — the same fail-closed rule the audio mux uses.
 */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renderOutputDerivative, type OutputRenderDeps, type RenderScene } from './render';
import { uploadBufferToR2 } from '../../r2';
import type { OutputDerivation } from './derivation';
import type { LongFilmChapter } from '../production/longFilm';

/** Below this a chapter split buys nothing: two chapters of one scene each is just the short path with extra steps. */
export const CHAPTER_SCENE_THRESHOLD = 8;

/**
 * Chaptered rendering is on by default for long plans and can be switched off without a deploy, because the concatenation
 * is the one piece the short path never exercised.
 */
export function shouldChapterScenes(sceneCount: number, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.LONG_FILM_CHAPTERED_ENABLED === 'false') return false;
  return sceneCount > CHAPTER_SCENE_THRESHOLD;
}

/** The concat demuxer's list file: one `file '…'` line per chapter, in film order. */
export function buildConcatList(files: string[]): string {
  return files.map((file) => `file '${file.replace(/'/g, "'\\''")}'`).join('\n') + '\n';
}

/** Stream-copy concatenation — no re-encode, so the chapters' encoder settings must match (they do: one renderer). */
export function buildConcatArgs(listPath: string, outputPath: string): string[] {
  return ['-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outputPath];
}

/** Seconds the final film may differ from the sum of its chapters before the render is treated as broken. */
export function concatToleranceSeconds(chapterCount: number): number {
  // One frame of slack per join plus a small constant; a dropped chapter is seconds, not a frame.
  return 0.5 + chapterCount * (1 / 30);
}

export interface ChapterRenderResult {
  assetUrl: string;
  endCardApplied: boolean;
  durationSeconds?: number | null;
}

export interface ChapteredRenderDeps extends OutputRenderDeps {
  /** Renders one chapter's scenes into one file. Defaults to `renderOutputDerivative` with `omitEndCard`. */
  renderChapter?: (input: {
    scenes: RenderScene[];
    derivation: OutputDerivation;
    r2Prefix: string;
    projectId?: string;
    creatorHandle?: string | null;
  }) => Promise<ChapterRenderResult>;
  /** Concatenates chapter URLs into one film URL. Overridable so the flow is testable without ffmpeg. */
  concatChapters?: (input: { chapterUrls: string[]; r2Prefix: string }) => Promise<{ assetUrl: string; durationSeconds: number }>;
}

export interface ChapteredRenderInput {
  scenes: RenderScene[];
  chapters: LongFilmChapter[];
  derivation: OutputDerivation;
  r2Prefix: string;
  projectId?: string;
  creatorHandle?: string | null;
}

export interface ChapteredRenderResult {
  assetUrl: string;
  endCardApplied: boolean;
  durationSeconds: number | null;
  chapterUrls: string[];
  chapterCount: number;
}

/**
 * Render the chapters, then concatenate them. Chapter order comes from the plan; a chapter with no produced scene throws
 * rather than silently shortening the film.
 */
export async function renderChapteredDerivative(
  input: ChapteredRenderInput,
  deps: ChapteredRenderDeps = {},
  renderDeps: OutputRenderDeps = {},
): Promise<ChapteredRenderResult> {
  const bySceneId = new Map(input.scenes.map((scene) => [scene.sceneId, scene]));

  const renderChapter = deps.renderChapter ?? (async (chapterInput) => renderOutputDerivative(
    {
      scenes: chapterInput.scenes,
      derivation: chapterInput.derivation,
      r2Prefix: chapterInput.r2Prefix,
      projectId: chapterInput.projectId,
      creatorHandle: chapterInput.creatorHandle,
      omitEndCard: true,
    },
    renderDeps,
  ));

  const chapterResults: ChapterRenderResult[] = [];
  for (const [index, chapter] of input.chapters.entries()) {
    const scenes = chapter.sceneIds.map((sceneId) => {
      const scene = bySceneId.get(sceneId);
      if (!scene) throw new Error(`Chapter ${index + 1} references scene ${sceneId}, which has no produced asset.`);
      return scene;
    });
    if (scenes.length === 0) throw new Error(`Chapter ${index + 1} has no scenes.`);

    chapterResults.push(await renderChapter({
      scenes,
      derivation: input.derivation,
      r2Prefix: `${input.r2Prefix}/chapters/${String(index + 1).padStart(2, '0')}`,
      projectId: input.projectId,
      creatorHandle: input.creatorHandle,
    }));
  }

  if (chapterResults.length === 0) throw new Error('A chaptered film needs at least one chapter.');

  // One chapter is a film already — concatenating it would only copy the file.
  if (chapterResults.length === 1) {
    return {
      assetUrl: chapterResults[0].assetUrl,
      endCardApplied: false,
      durationSeconds: chapterResults[0].durationSeconds ?? null,
      chapterUrls: [chapterResults[0].assetUrl],
      chapterCount: 1,
    };
  }

  const concatChapters = deps.concatChapters ?? defaultConcatChapters(renderDeps);
  const film = await concatChapters({
    chapterUrls: chapterResults.map((result) => result.assetUrl),
    r2Prefix: input.r2Prefix,
  });

  return {
    assetUrl: film.assetUrl,
    endCardApplied: false,
    durationSeconds: film.durationSeconds,
    chapterUrls: chapterResults.map((result) => result.assetUrl),
    chapterCount: chapterResults.length,
  };
}

/**
 * Download the chapters, stream-copy concat them, verify the measured duration against the chapters' own durations, and
 * upload the film. Any verification failure throws; a half-length film must not reach a creator looking whole.
 */
function defaultConcatChapters(renderDeps: OutputRenderDeps) {
  return async (input: { chapterUrls: string[]; r2Prefix: string }): Promise<{ assetUrl: string; durationSeconds: number }> => {
    const doFetch = renderDeps.fetch ?? fetch;
    const doFfmpeg = renderDeps.ffmpeg ?? (async (args: string[]) => {
      const { execFile } = await import('node:child_process');
      await new Promise<void>((resolve, reject) => {
        execFile('ffmpeg', args, (error) => (error ? reject(error) : resolve()));
      });
    });
    const doProbe = renderDeps.probe ?? (async (filePath: string) => {
      const { execFile } = await import('node:child_process');
      const out = await new Promise<string>((resolve, reject) => {
        execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', filePath], (error, stdout) =>
          (error ? reject(error) : resolve(stdout)));
      });
      return { hasAudioStream: false, durationSeconds: Number.parseFloat(out) || null };
    });
    const doUpload = renderDeps.upload ?? uploadBufferToR2;

    const dir = await mkdtemp(path.join(os.tmpdir(), 'raivstream-chapters-'));
    try {
      const files: string[] = [];
      let expectedSeconds = 0;
      for (const [index, url] of input.chapterUrls.entries()) {
        const response = await doFetch(url);
        if (!response.ok) throw new Error(`Failed to fetch chapter ${index + 1} (${response.status}).`);
        const file = path.join(dir, `chapter-${String(index + 1).padStart(2, '0')}.mp4`);
        await writeFile(file, Buffer.from(await response.arrayBuffer()));
        files.push(file);
        const probe = await doProbe(file);
        if (typeof probe.durationSeconds === 'number' && probe.durationSeconds > 0) expectedSeconds += probe.durationSeconds;
      }

      const listPath = path.join(dir, 'chapters.txt');
      await writeFile(listPath, buildConcatList(files));
      const outputPath = path.join(dir, 'film.mp4');
      await doFfmpeg(buildConcatArgs(listPath, outputPath));

      const probed = await doProbe(outputPath);
      const measured = typeof probed.durationSeconds === 'number' ? probed.durationSeconds : null;
      if (measured === null) throw new Error('The concatenated film could not be measured with ffprobe.');
      if (expectedSeconds > 0 && Math.abs(measured - expectedSeconds) > concatToleranceSeconds(files.length)) {
        throw new Error(`Concatenated film is ${measured.toFixed(2)}s but its chapters total ${expectedSeconds.toFixed(2)}s.`);
      }

      const buffer = await readFile(outputPath);
      const uploaded = await doUpload(buffer, `${input.r2Prefix}/film.mp4`, 'video/mp4');
      if (!uploaded) throw new Error('The concatenated film could not be uploaded.');
      return { assetUrl: uploaded, durationSeconds: measured };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  };
}
