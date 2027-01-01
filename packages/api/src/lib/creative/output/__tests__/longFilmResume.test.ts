import { describe, expect, it, vi } from 'vitest';
import {
  buildScoreMuxArgs,
  planChapterBatches,
  renderChapteredDerivative,
} from '../chapteredRender';
import type { LongFilmChapter } from '../../production/longFilm';

/**
 * Long films beyond ten minutes (2026-12-14): resume, batching, and the score mux.
 *
 * A 30-minute film is twenty chapters. What matters here is that a failed assembly does not re-render (or re-buy) finished
 * chapters, that no single concatenation has to hold twenty files, and that the score is laid under the finished film once
 * rather than restarting every chapter.
 */

const scene = (sceneId: string) => ({ sceneId, videoUrl: `https://cdn/${sceneId}.mp4` });
const chapter = (index: number, sceneIds: string[]): LongFilmChapter => ({
  index,
  sceneIds,
  startSeconds: index * 90,
  endSeconds: index * 90 + 90,
  runtimeSeconds: 90,
});

const derivation = { targetWidth: 720, targetHeight: 1280, declaredDurationSeconds: 600 } as never;

function twentyChapters() {
  const scenes = Array.from({ length: 20 }, (_, index) => scene(`S${index + 1}`));
  const chapters = Array.from({ length: 20 }, (_, index) => chapter(index, [`S${index + 1}`]));
  return { scenes, chapters };
}

describe('planChapterBatches', () => {
  it('splits twenty chapters into five batches of four', () => {
    const batches = planChapterBatches(20, 4);
    expect(batches).toHaveLength(5);
    expect(batches.every((batch) => batch.length === 4)).toBe(true);
    expect(batches.flat()).toEqual(Array.from({ length: 20 }, (_, index) => index));
  });

  it('keeps a short remainder as its own batch and never drops a chapter', () => {
    expect(planChapterBatches(10, 4).map((batch) => batch.length)).toEqual([4, 4, 2]);
    expect(planChapterBatches(3, 4)).toEqual([[0, 1, 2]]);
    expect(planChapterBatches(0)).toEqual([]);
  });
});

describe('resume', () => {
  it('reuses chapters that already have a film instead of rendering them again', async () => {
    const { scenes, chapters } = twentyChapters();
    const renderChapter = vi.fn(async (input: { r2Prefix: string }) => ({
      assetUrl: `https://cdn/${input.r2Prefix}/film.mp4`,
      endCardApplied: false,
      durationSeconds: 90,
    }));
    const existing = Object.fromEntries(Array.from({ length: 13 }, (_, index) => [String(index + 1), `https://cdn/chapter-${index + 1}.mp4`]));

    const result = await renderChapteredDerivative(
      { scenes, chapters, derivation, r2Prefix: 'creative/p1/outputs/o1', existingChapterUrls: existing },
      {
        renderChapter,
        concatChapters: async () => ({ assetUrl: 'https://cdn/film.mp4', durationSeconds: 1800 }),
      },
    );

    // Thirteen chapters were already done; only the remaining seven were rendered.
    expect(renderChapter).toHaveBeenCalledTimes(7);
    expect(result.chapterUrls.slice(0, 13)).toEqual(Object.values(existing));
    expect(result.chapterUrls).toHaveLength(20);
  });

  it('reports each freshly rendered chapter so the caller can persist it', async () => {
    const { scenes, chapters } = twentyChapters();
    const persisted: Array<[number, string]> = [];

    await renderChapteredDerivative(
      { scenes, chapters, derivation, r2Prefix: 'creative/p1/outputs/o1' },
      {
        renderChapter: async (input: { r2Prefix: string }) => ({ assetUrl: `https://cdn/${input.r2Prefix}.mp4`, endCardApplied: false, durationSeconds: 90 }),
        onChapterRendered: (index, assetUrl) => { persisted.push([index, assetUrl]); },
        concatChapters: async () => ({ assetUrl: 'https://cdn/film.mp4', durationSeconds: 1800 }),
      },
    );

    expect(persisted).toHaveLength(20);
    expect(persisted[0][0]).toBe(1);
    expect(persisted[19][0]).toBe(20);
  });
});

describe('batched concatenation', () => {
  it('concatenates each batch, then the batch films', async () => {
    const { scenes, chapters } = twentyChapters();
    const concatCalls: string[][] = [];

    const result = await renderChapteredDerivative(
      { scenes, chapters, derivation, r2Prefix: 'creative/p1/outputs/o1' },
      {
        renderChapter: async (input: { r2Prefix: string }) => ({ assetUrl: `https://cdn/${input.r2Prefix}.mp4`, endCardApplied: false, durationSeconds: 90 }),
        concatChapters: async (call: { chapterUrls: string[]; r2Prefix: string }) => {
          concatCalls.push(call.chapterUrls);
          return { assetUrl: `https://cdn/${call.r2Prefix}/film.mp4`, durationSeconds: 1800 };
        },
      },
    );

    // Five batches of four, then one final concat of the five batch films.
    expect(concatCalls).toHaveLength(6);
    expect(concatCalls.slice(0, 5).every((urls) => urls.length === 4)).toBe(true);
    expect(concatCalls[5]).toHaveLength(5);
    expect(result.assetUrl).toBe('https://cdn/creative/p1/outputs/o1/film.mp4');
  });
});

describe('score mux', () => {
  it('mixes at 30 % under narration and keeps the film length', () => {
    const args = buildScoreMuxArgs({ hasFilmAudio: true, filmSeconds: 1800, filmPath: 'film.mp4', scorePath: 'score.mp3', outputPath: 'out.mp4' });
    expect(args.join(' ')).toContain('amix=inputs=2:duration=first');
    expect(args.join(' ')).toContain('[1:a]volume=0.3[m]');
    expect(args.join(' ')).toContain('volume=2');
    expect(args.join(' ')).toContain('-t 1800.000');
    expect(args).toContain('copy');
  });

  it('maps the score directly when the film has no audio', () => {
    const args = buildScoreMuxArgs({ hasFilmAudio: false, filmSeconds: 1800, filmPath: 'film.mp4', scorePath: 'score.mp3', outputPath: 'out.mp4' });
    expect(args.join(' ')).toContain('-map 1:a:0');
    expect(args.join(' ')).not.toContain('amix');
    expect(args.join(' ')).toContain('-stream_loop -1');
  });

  it('applies the score once, after concatenation', async () => {
    const { scenes, chapters } = twentyChapters();
    const muxScore = vi.fn(async () => ({ assetUrl: 'https://cdn/film-scored.mp4' }));

    const result = await renderChapteredDerivative(
      { scenes, chapters, derivation, r2Prefix: 'creative/p1/outputs/o1', backgroundMusicUrl: 'https://cdn/score.mp3' },
      {
        renderChapter: async (input: { r2Prefix: string }) => ({ assetUrl: `https://cdn/${input.r2Prefix}.mp4`, endCardApplied: false, durationSeconds: 90 }),
        concatChapters: async (call: { r2Prefix: string }) => ({ assetUrl: `https://cdn/${call.r2Prefix}/film.mp4`, durationSeconds: 1800 }),
        muxScore,
      },
    );

    expect(muxScore).toHaveBeenCalledTimes(1);
    expect(muxScore).toHaveBeenCalledWith(expect.objectContaining({ scoreUrl: 'https://cdn/score.mp3' }));
    expect(result.assetUrl).toBe('https://cdn/film-scored.mp4');
  });
});
