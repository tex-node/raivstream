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
 *   - a scene costs 280 credits (80 image + 200 video), measured on a real four-scene film.
 *
 * The ceiling is **30 minutes**, rendered in batches of chapters with each finished chapter persisted so a failure resumes;
 * is a build of its own. Refusing the length is more honest than producing a plan that cannot be assembled.
 */
import { buildCreativePlan, type PlanScene, type PlanTimelineEntry, type CreativeProductionPlanState } from './plan';
import { scriptScenes, type FilmScript, type ScriptScene } from './longFilmScript';
import type { ProductionContext } from './contextAdapter';
import type { CreativeBriefState, CreativeBibleState, CreativeProjectType } from '../shared/types';

/** Below this the standard four-scene plan is the right answer; a "long film" of 90 s is just a film. */
export const LONG_FILM_MIN_SECONDS = 120;
/** Chaptered ceiling (30 minutes, 2026-12-14): batches of chapters, each finished chapter persisted for resume. */
export const LONG_FILM_MAX_SECONDS = 1800;
/** Seconds of footage per chapter — well inside the assembler's 10-minute wall clock, with room for retries. */
export const CHAPTER_MAX_SECONDS = 90;
/** Measured on a real four-scene film: 80 credits image + 200 credits video per scene. */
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

/**
 * A scene with its written words in place of the template's. Timing comes from the template, so writing the script never changes
 * the price. Ids carry the script's version: a run skips scenes that are already made, so a new script that reused the old ids
 * would quietly keep the old film's pictures.
 */
function applyScript(scene: PlanScene, written: ScriptScene, script: FilmScript, version: number): PlanScene {
  const sceneId = `V${version}_${scene.sceneId}`;
  const looks = script.people.filter((person) => written.people.includes(person.name)).map((person) => `${person.name}: ${person.look}`);
  const sentences = [`${written.place}, ${written.time}`, written.look, ...looks].map((part) => part.replace(/[.\s]+$/, ''));
  return {
    ...scene,
    sceneId,
    title: written.title,
    beat: written.leadsTo,
    description: written.happens,
    location: written.place,
    timeOfDay: written.time,
    characters: written.people,
    narration: written.narration,
    creativeDirection: sentences.join('. '),
    motionDirection: written.camera.replace(/[.\s]+$/, ''),
    shots: scene.shots.map((shot, index) => {
      const words = written.shots[index] ?? written.happens;
      return { ...shot, shotId: `V${version}_${shot.shotId}`, title: words, description: words };
    }),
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
 * The plan for a film of `targetSeconds`, or the reason it cannot be planned. Without `written` this is only the film's shape
 * (scene count, chapters, price), with the project type's structure cycling to fill the length. What gets produced is the
 * same shape with every scene's own words from the approved script.
 */
export function buildLongFilmPlan(input: {
  projectType: CreativeProjectType;
  targetSeconds: number;
  brief?: CreativeBriefState | null;
  bible?: CreativeBibleState | null;
  context?: ProductionContext;
  version?: number;
  written?: { script: FilmScript; version: number };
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
    brief: input.brief ?? null,
    bible: input.bible ?? null,
    context: input.context,
    version: input.version,
  });
  if (base.scenes.length === 0) {
    return { ...empty, blocked: 'This project type has no scene structure to extend.' };
  }

  const averageSceneSeconds = base.totalRuntimeSeconds / base.scenes.length;
  const sceneBudget = Math.max(base.scenes.length, Math.ceil(targetSeconds / averageSceneSeconds));

  const words = input.written ? scriptScenes(input.written.script) : null;
  if (words && words.length !== sceneBudget) {
    return { ...empty, blocked: 'The project changed after this script was written. Write the script again.' };
  }

  const scenes: PlanScene[] = [];
  for (let index = 0; index < sceneBudget; index += 1) {
    const template = base.scenes[index % base.scenes.length];
    const scene = cloneSceneForFilm(template, index, Math.floor(index / base.scenes.length));
    scenes.push(input.written && words ? applyScript(scene, words[index] as ScriptScene, input.written.script, input.written.version) : scene);
  }

  let cursor = 0;
  const timeline: PlanTimelineEntry[] = scenes.map((scene) => {
    const start = cursor;
    cursor += scene.estimatedDurationSeconds;
    return { sceneId: scene.sceneId, startSeconds: start, endSeconds: cursor };
  });

  const chapters = groupIntoChapters(scenes);
  const credits = longFilmCredits(scenes.length);
  const plan: CreativeProductionPlanState = {
    ...base,
    structure: `${base.structure ?? 'Linear'} · chaptered`,
    targetDurationSeconds: targetSeconds,
    scenes,
    totalRuntimeSeconds: cursor,
    timeline,
    chapters,
    ...(input.written ? { scriptVersion: input.written.version } : {}),
    notes: [
      `Planned as ${chapters.length} chapter${chapters.length === 1 ? '' : 's'} of at most ${CHAPTER_MAX_SECONDS} s, so every assembly stays inside the renderer's wall clock and a failure costs one chapter, not the film.`,
      `Estimated ${credits.toLocaleString()} credits (≈ ₦${credits.toLocaleString()}) at ${CREDITS_PER_SCENE} credits per scene; the run is capped at ${longFilmCreditCeiling(credits).toLocaleString()} credits.`,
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
