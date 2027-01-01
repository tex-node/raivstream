/**
 * Chaptered long films (10.1, 2026-12-13).
 *
 * The memo ([`docs/decisions/phase-10-longer-form-memo.md`](../../../../../docs/decisions/phase-10-longer-form-memo.md))
 * recommends building length on the existing clip path before any realtime provider: the planner gains a length target, the
 * film is produced in chapters that each fit the assembly budget, and the price is shown before generation. This module is
 * the planning half — pure, deterministic, and the same function a charge would read, so a preview cannot drift from the
 * charge.
 *
 * Three facts from the code shape every constant here:
 *
 *   - a scene is three shots of 5/6/5 s, i.e. ~16 s (`plan.ts` `SHOT_DURATIONS` and `buildShots`);
 *   - the assembler runs one ffmpeg pass and is capped at 10 minutes of wall clock (`output/render.ts`), so a chapter
 *     must stay far below the film's length — 90 s of footage per chapter leaves a wide margin;
 *   - a scene is charged for its picture and for each second of its clip, from the live rates (`pricing.ts`).
 *
 * The ceiling is **30 minutes**, rendered in batches of chapters with each finished chapter persisted so a failure resumes;
 * is a build of its own. Refusing the length is more honest than producing a plan that cannot be assembled.
 */
import { buildCreativePlan, type PlanScene, type PlanTimelineEntry, type CreativeProductionPlanState } from './plan';
import type { PrismaClient } from '@raivstream/database';
import { estimateProduction } from './pricing';
import type { ProductionContext } from './contextAdapter';
import type { CreativeBriefState, CreativeBibleState, CreativeProjectType } from '../shared/types';

/** Below this the standard four-scene plan is the right answer; a "long film" of 90 s is just a film. */
export const LONG_FILM_MIN_SECONDS = 120;
/** Chaptered ceiling (30 minutes, 2026-12-14): batches of chapters, each finished chapter persisted for resume. */
export const LONG_FILM_MAX_SECONDS = 1800;
/** Seconds of footage per chapter — well inside the assembler's 10-minute wall clock, with room for retries. */
export const CHAPTER_MAX_SECONDS = 90;
/** Fallback for a plan built without live rates: 80 image + 200 flat video. `planLongFilm` prices from the rates. */
export const CREDITS_PER_SCENE = 280;
/** 1 credit = ₦1 (`apps/web/src/lib/paystack.ts`), so money and credits are the same number in naira. */
export const NAIRA_PER_CREDIT = 1;
/** Headroom on the ceiling: retries are per-shot (2 attempts), not per-scene, but a failed scene is re-rendered whole. */
const CEILING_MARGIN = 1.1;

export interface LongFilmChapter {
  index: number;
  sceneIds: string[];
  startSeconds: number;
  endSeconds: number;
  runtimeSeconds: number;
}

export interface LongFilmPlan {
  /** Null when the target is outside what v1 supports, so the caller can explain rather than guess. */
  plan: CreativeProductionPlanState | null;
  targetSeconds: number;
  /** Why this target cannot be planned today; the caller turns it into a user-facing message. */
  blocked: string | null;
  chapters: LongFilmChapter[];
  sceneCount: number;
  totalRuntimeSeconds: number;
  estimatedCredits: number;
  estimatedNaira: number;
  /** Per-plan ceiling, replacing the constant 1,000 in `produce`. */
  creditCeiling: number;
  notes: string[];
}

export function longFilmCredits(sceneCount: number): number {
  return sceneCount * CREDITS_PER_SCENE;
}

/** Round up the ceiling so a retry cannot strand a run mid-chapter. */
export function longFilmCreditCeiling(credits: number): number {
  return Math.ceil(credits * CEILING_MARGIN);
}

function cloneSceneForFilm(scene: PlanScene, order: number, pass: number): PlanScene {
  const sceneNumber = String(order + 1).padStart(2, '0');
  const shots = scene.shots.map((shot, shotIndex) => ({
    ...shot,
    shotId: `SCENE_${sceneNumber}_SHOT_${String(shotIndex + 1).padStart(2, '0')}`,
  }));
  return {
    ...scene,
    sceneId: `SCENE_${sceneNumber}`,
    order: order + 1,
    title: pass === 0 ? scene.title : `${scene.title} · pass ${pass + 1}`,
    shots,
    estimatedDurationSeconds: shots.reduce((sum, shot) => sum + shot.durationSeconds, 0),
  };
}

/** Greedy grouping: fill a chapter until the next scene would exceed the budget, then start the next one. */
export function groupIntoChapters(scenes: PlanScene[]): LongFilmChapter[] {
  const chapters: LongFilmChapter[] = [];
  let cursor = 0;
  let current: { sceneIds: string[]; runtime: number } | null = null;

  const flush = () => {
    if (!current) return;
    chapters.push({
      index: chapters.length,
      sceneIds: current.sceneIds,
      startSeconds: cursor - current.runtime,
      endSeconds: cursor,
      runtimeSeconds: current.runtime,
    });
    current = null;
  };

  for (const scene of scenes) {
    const runtime = scene.estimatedDurationSeconds;
    if (current && current.runtime + runtime > CHAPTER_MAX_SECONDS) flush();
    if (!current) current = { sceneIds: [], runtime: 0 };
    current.sceneIds.push(scene.sceneId);
    current.runtime += runtime;
    cursor += runtime;
  }
  flush();
  return chapters;
}

/**
 * The plan for a film of `targetSeconds`, or the reason it cannot be planned. Scenes cycle the project type's structure
 * (`pass 2`, `pass 3` …) so the beats stay in proportion rather than repeating a single template in one block.
 */
export function buildLongFilmPlan(input: {
  projectType: CreativeProjectType;
  targetSeconds: number;
  brief?: CreativeBriefState | null;
  bible?: CreativeBibleState | null;
  context?: ProductionContext;
  version?: number;
  /** The film's price from the live rates (`planLongFilm`). */
  estimatedCredits?: number;
}): LongFilmPlan {
  const targetSeconds = Math.round(input.targetSeconds);
  const empty = {
    plan: null,
    targetSeconds,
    chapters: [] as LongFilmChapter[],
    sceneCount: 0,
    totalRuntimeSeconds: 0,
    estimatedCredits: 0,
    estimatedNaira: 0,
    creditCeiling: 0,
    notes: [] as string[],
  };

  if (targetSeconds < LONG_FILM_MIN_SECONDS) {
    return {
      ...empty,
      blocked: `A long film starts at ${LONG_FILM_MIN_SECONDS / 60} minutes — shorter projects use the standard plan.`,
    };
  }
  if (targetSeconds > LONG_FILM_MAX_SECONDS) {
    return {
      ...empty,
      blocked: `Chaptered production supports up to ${LONG_FILM_MAX_SECONDS / 60} minutes; longer films need a different structure.`,
    };
  }

  const base = buildCreativePlan({
    projectType: input.projectType,
    // The film's own target sets the scene count; a length in the brief would shrink every scene to match it.
    brief: input.brief ? { ...input.brief, durationSeconds: undefined } : null,
    bible: input.bible ?? null,
    context: input.context,
    version: input.version,
  });
  if (base.scenes.length === 0) {
    return { ...empty, blocked: 'This project type has no scene structure to extend.' };
  }

  const averageSceneSeconds = base.totalRuntimeSeconds / base.scenes.length;
  const sceneBudget = Math.max(base.scenes.length, Math.ceil(targetSeconds / averageSceneSeconds));

  const scenes: PlanScene[] = [];
  for (let index = 0; index < sceneBudget; index += 1) {
    const template = base.scenes[index % base.scenes.length];
    scenes.push(cloneSceneForFilm(template, index, Math.floor(index / base.scenes.length)));
  }

  let cursor = 0;
  const timeline: PlanTimelineEntry[] = scenes.map((scene) => {
    const start = cursor;
    cursor += scene.estimatedDurationSeconds;
    return { sceneId: scene.sceneId, startSeconds: start, endSeconds: cursor };
  });

  const chapters = groupIntoChapters(scenes);
  const credits = input.estimatedCredits ?? longFilmCredits(scenes.length);
  const plan: CreativeProductionPlanState = {
    ...base,
    structure: `${base.structure ?? 'Linear'} · chaptered`,
    targetDurationSeconds: targetSeconds,
    scenes,
    totalRuntimeSeconds: cursor,
    timeline,
    chapters,
    notes: [
      `Planned as ${chapters.length} chapter${chapters.length === 1 ? '' : 's'} of at most ${CHAPTER_MAX_SECONDS} s, so every assembly stays inside the renderer's wall clock and a failure costs one chapter, not the film.`,
      `Estimated ${credits.toLocaleString()} credits (≈ ₦${credits.toLocaleString()}) at about ${Math.round(credits / scenes.length).toLocaleString()} credits per scene; the run is capped at ${longFilmCreditCeiling(credits).toLocaleString()} credits.`,
      base.notes[base.notes.length - 1] ?? '',
    ].filter(Boolean),
  };

  return {
    plan,
    targetSeconds,
    blocked: null,
    chapters,
    sceneCount: scenes.length,
    totalRuntimeSeconds: cursor,
    estimatedCredits: credits,
    estimatedNaira: credits * NAIRA_PER_CREDIT,
    creditCeiling: longFilmCreditCeiling(credits),
    notes: plan.notes,
  };
}


/** The same plan, priced from the live rates: what the price page shows and what the run is held to. */
export async function planLongFilm(
  prisma: PrismaClient,
  owner: { userId: string; projectId: string },
  input: Omit<Parameters<typeof buildLongFilmPlan>[0], 'estimatedCredits'>,
): Promise<LongFilmPlan> {
  const film = buildLongFilmPlan(input);
  if (!film.plan) return film;
  const { totalCredits } = await estimateProduction(prisma, owner, film.plan, input.bible);
  return buildLongFilmPlan({ ...input, estimatedCredits: totalCredits });
}
