import { describe, expect, it, vi } from 'vitest';
import {
  CHAPTER_SCENE_THRESHOLD,
  buildConcatArgs,
  buildConcatList,
  concatToleranceSeconds,
  renderChapteredDerivative,
  shouldChapterScenes,
} from '../chapteredRender';
import type { LongFilmChapter } from '../../production/longFilm';

/**
 * Chaptered rendering (10.1 execution half, 2026-12-13).
 *
 * The concatenation is the one piece the short path never exercised, so the assertions here are about the seams: the right
 * scenes go to the right chapter, chapters render in film order, a missing scene fails loudly instead of shortening the
 * film, and one chapter does not trigger a pointless copy.
 */

const scene = (sceneId: string) => ({ sceneId, videoUrl: `https://cdn/${sceneId}.mp4` });
const chapter = (index: number, sceneIds: string[]): LongFilmChapter => ({
  index,
  sceneIds,
  startSeconds: index * 90,
  endSeconds: index * 90 + 90,
  runtimeSeconds: 90,
});

const input = {
  scenes: ['S1', 'S2', 'S3', 'S4'].map(scene),
  chapters: [chapter(0, ['S1', 'S2']), chapter(1, ['S3', 'S4'])],
  derivation: { targetWidth: 720, targetHeight: 1280, declaredDurationSeconds: 60 } as never,
  r2Prefix: 'creative/p1/outputs/o1',
};

describe('shouldChapterScenes', () => {
  it('chapters only plans long enough to benefit', () => {
    expect(shouldChapterScenes(CHAPTER_SCENE_THRESHOLD)).toBe(false);
    expect(shouldChapterScenes(CHAPTER_SCENE_THRESHOLD + 1)).toBe(true);
  });

  it('can be switched off without a deploy', () => {
    expect(shouldChapterScenes(20, { LONG_FILM_CHAPTERED_ENABLED: 'false' })).toBe(false);
    expect(shouldChapterScenes(20, {})).toBe(true);
  });
});

describe('concat arguments', () => {
  it('quotes each file, escaping single quotes', () => {
    const list = buildConcatList(['/tmp/a.mp4', "/tmp/it's.mp4"]);
    expect(list).toBe("file '/tmp/a.mp4'\nfile '/tmp/it'\\''s.mp4'\n");
  });

  it('stream-copies rather than re-encoding', () => {
    const args = buildConcatArgs('/tmp/list.txt', '/tmp/film.mp4');
    expect(args).toEqual(['-y', '-f', 'concat', '-safe', '0', '-i', '/tmp/list.txt', '-c', 'copy', '/tmp/film.mp4']);
  });

  it('allows one frame of slack per join', () => {
    expect(concatToleranceSeconds(2)).toBeGreaterThan(concatToleranceSeconds(1));
    expect(concatToleranceSeconds(10)).toBeCloseTo(0.5 + 10 / 30, 5);
  });
});

describe('renderChapteredDerivative', () => {
  it('renders each chapter with its own scenes, in order, then concatenates', async () => {
    const rendered: string[][] = [];
    const concat = vi.fn(async ({ chapterUrls }: { chapterUrls: string[] }) => ({
      assetUrl: 'https://cdn/film.mp4',
      durationSeconds: 120,
    }));

    const result = await renderChapteredDerivative(input, {
      renderChapter: async (chapterInput) => {
        rendered.push(chapterInput.scenes.map((s) => s.sceneId));
        return { assetUrl: `https://cdn/${chapterInput.r2Prefix.split('/').pop()}.mp4`, endCardApplied: false, durationSeconds: 60 };
      },
      concatChapters: concat,
    });

    expect(rendered).toEqual([['S1', 'S2'], ['S3', 'S4']]);
    expect(concat).toHaveBeenCalledTimes(1);
    expect((concat.mock.calls[0] as any)[0].chapterUrls).toEqual(['https://cdn/01.mp4', 'https://cdn/02.mp4']);
    expect(result.assetUrl).toBe('https://cdn/film.mp4');
    expect(result.chapterCount).toBe(2);
    expect(result.chapterUrls).toHaveLength(2);
  });

  it('fails loudly when a chapter references a scene with no produced asset', async () => {
    await expect(
      renderChapteredDerivative(
        { ...input, chapters: [chapter(0, ['S1']), chapter(1, ['S9'])] },
        { renderChapter: async () => ({ assetUrl: 'u', endCardApplied: false, durationSeconds: 60 }), concatChapters: async () => ({ assetUrl: 'f', durationSeconds: 60 }) },
      ),
    ).rejects.toThrow(/Chapter 2 references scene S9/);
  });

  it('does not concatenate a single chapter — it is already a film', async () => {
    const concat = vi.fn();
    const result = await renderChapteredDerivative(
      { ...input, chapters: [chapter(0, ['S1', 'S2', 'S3', 'S4'])] },
      { renderChapter: async () => ({ assetUrl: 'https://cdn/only.mp4', endCardApplied: false, durationSeconds: 64 }), concatChapters: concat },
    );
    expect(concat).not.toHaveBeenCalled();
    expect(result.assetUrl).toBe('https://cdn/only.mp4');
    expect(result.chapterCount).toBe(1);
  });

  it('propagates a chapter failure without concatenating a partial film', async () => {
    const concat = vi.fn();
    await expect(
      renderChapteredDerivative(input, {
        renderChapter: async (chapterInput) => {
          if (chapterInput.r2Prefix.endsWith('02')) throw new Error('chapter 2 render failed');
          return { assetUrl: 'u', endCardApplied: false, durationSeconds: 60 };
        },
        concatChapters: concat,
      }),
    ).rejects.toThrow(/chapter 2 render failed/);
    expect(concat).not.toHaveBeenCalled();
  });

  it('refuses a plan with no chapters', async () => {
    await expect(renderChapteredDerivative({ ...input, chapters: [] }, {})).rejects.toThrow(/at least one chapter/);
  });
});
