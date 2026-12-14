import { describe, expect, it } from 'vitest';
import {
  CHAPTER_MAX_SECONDS,
  CREDITS_PER_SCENE,
  LONG_FILM_MAX_SECONDS,
  LONG_FILM_MIN_SECONDS,
  buildLongFilmPlan,
  groupIntoChapters,
  longFilmCreditCeiling,
  longFilmCredits,
} from '../longFilm';
import { buildCreativePlan } from '../plan';

/**
 * Chaptered long films (10.1, 2026-12-13).
 *
 * What has to hold is arithmetic the creator will be charged on: the number of scenes for a target length, that no chapter
 * exceeds the assembly budget, that chapters tile the film without gaps, and that the credit estimate and its ceiling come
 * from the same numbers the pre-flight shows.
 */

const base = buildCreativePlan({ projectType: 'TRANSFORMATION', brief: null, bible: null });
const averageScene = base.totalRuntimeSeconds / base.scenes.length;

describe('buildLongFilmPlan', () => {
  it('refuses a target below the long-film floor', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: LONG_FILM_MIN_SECONDS - 30 });
    expect(result.plan).toBeNull();
    expect(result.blocked).toMatch(/starts at 2 minutes/);
  });

  it('refuses a target beyond the 30-minute ceiling', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: LONG_FILM_MAX_SECONDS + 300 });
    expect(result.plan).toBeNull();
    expect(result.blocked).toMatch(/up to 30 minutes/);
  });

  it('plans a 30-minute film in chapters', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: LONG_FILM_MAX_SECONDS });
    expect(result.blocked).toBeNull();
    expect(result.plan).not.toBeNull();
    expect(result.chapters.length).toBeGreaterThan(10);
    expect(result.chapters.every((chapter) => chapter.runtimeSeconds <= 90)).toBe(true);
    expect(result.totalRuntimeSeconds).toBeGreaterThanOrEqual(LONG_FILM_MAX_SECONDS - 20);
  });

  it('plans enough scenes to reach the target, within one scene of it', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 180 });
    expect(result.blocked).toBeNull();
    expect(result.plan).not.toBeNull();
    expect(result.sceneCount).toBe(Math.ceil(180 / averageScene));
    expect(result.totalRuntimeSeconds).toBeGreaterThanOrEqual(180);
    expect(result.totalRuntimeSeconds).toBeLessThan(180 + averageScene);
  });

  it('keeps every chapter inside the assembly budget', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 600 });
    expect(result.chapters.length).toBeGreaterThan(1);
    for (const chapter of result.chapters) {
      expect(chapter.runtimeSeconds).toBeLessThanOrEqual(CHAPTER_MAX_SECONDS);
      expect(chapter.sceneIds.length).toBeGreaterThan(0);
    }
  });

  it('tiles the whole film: contiguous chapters from zero to the runtime', () => {
    const result = buildLongFilmPlan({ projectType: 'EDUCATION', targetSeconds: 300 });
    expect(result.chapters[0].startSeconds).toBe(0);
    expect(result.chapters[result.chapters.length - 1].endSeconds).toBe(result.totalRuntimeSeconds);
    for (let index = 1; index < result.chapters.length; index += 1) {
      expect(result.chapters[index].startSeconds).toBe(result.chapters[index - 1].endSeconds);
    }
    const covered = result.chapters.reduce((sum, chapter) => sum + chapter.sceneIds.length, 0);
    expect(covered).toBe(result.sceneCount);
  });

  it('gives every scene and shot a unique id across passes', () => {
    const result = buildLongFilmPlan({ projectType: 'COMMERCIAL', targetSeconds: 240 });
    const plan = result.plan!;
    const sceneIds = plan.scenes.map((scene) => scene.sceneId);
    expect(new Set(sceneIds).size).toBe(sceneIds.length);
    const shotIds = plan.scenes.flatMap((scene) => scene.shots.map((shot) => shot.shotId));
    expect(new Set(shotIds).size).toBe(shotIds.length);
  });

  it('names repeated passes so a scene is not silently duplicated', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 180 });
    const titles = result.plan!.scenes.map((scene) => scene.title);
    expect(titles.some((title) => title.includes('pass 2'))).toBe(true);
    expect(new Set(titles).size).toBe(titles.length);
  });

  it('prices the plan from the same per-scene rate the charge uses', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 180 });
    expect(result.estimatedCredits).toBe(result.sceneCount * CREDITS_PER_SCENE);
    expect(result.estimatedNaira).toBe(result.estimatedCredits);
    expect(result.creditCeiling).toBe(Math.ceil(result.estimatedCredits * 1.1));
    expect(result.creditCeiling).toBeGreaterThan(result.estimatedCredits);
  });

  it('persists the chapters with the plan so the assembler uses the priced ones', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 180 });
    const persisted = result.plan!.chapters ?? [];
    expect(persisted).toEqual(result.chapters);
    expect(persisted.map((chapter) => chapter.sceneIds).flat()).toEqual(result.plan!.scenes.map((scene) => scene.sceneId));
  });

  it('states the chapter count and the money in the plan notes', () => {
    const result = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 180 });
    const notes = result.plan!.notes.join(' ');
    expect(notes).toMatch(/chapter/i);
    expect(notes).toMatch(/credits/);
  });

  it('reports the ceiling per plan rather than the constant 1,000 the runner used', () => {
    const shortFilm = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 120 });
    const longFilm = buildLongFilmPlan({ projectType: 'TRANSFORMATION', targetSeconds: 600 });
    expect(shortFilm.creditCeiling).toBeGreaterThan(1_000);
    expect(longFilm.creditCeiling).toBeGreaterThan(shortFilm.creditCeiling);
  });
});

describe('groupIntoChapters', () => {
  const scene = (seconds: number, id: string) => ({ sceneId: id, estimatedDurationSeconds: seconds }) as never;

  it('starts a new chapter rather than exceeding the budget', () => {
    const chapters = groupIntoChapters([scene(40, 'a'), scene(40, 'b'), scene(40, 'c')]);
    expect(chapters.map((chapter) => chapter.sceneIds)).toEqual([['a', 'b'], ['c']]);
  });

  it('allows a single scene larger than the budget to stand alone instead of dropping it', () => {
    const chapters = groupIntoChapters([scene(120, 'big'), scene(10, 'small')]);
    expect(chapters[0].sceneIds).toEqual(['big']);
    expect(chapters[1].sceneIds).toEqual(['small']);
  });

  it('returns no chapters for no scenes', () => {
    expect(groupIntoChapters([])).toEqual([]);
  });
});

describe('credit helpers', () => {
  it('multiplies and rounds the ceiling up', () => {
    expect(longFilmCredits(4)).toBe(4 * CREDITS_PER_SCENE);
    expect(longFilmCreditCeiling(1_000)).toBe(1_100);
    expect(longFilmCreditCeiling(1_001)).toBe(1_102);
  });
});
