/**
 * Keeps a long film's script: written, read, changed and approved before anything is paid for.
 *
 * The script lives apart from the production plan on purpose. A plan is what a film is made from, so a script only becomes
 * one when the creator starts an approved script. Any change makes a new version and removes the approval.
 */
import type { PrismaClient } from '@raivstream/database';
import { isCreativePreviewEnabled } from '../featureFlags';
import { CreativeError } from '../shared/errors';
import type { CreativeBibleState, CreativeBriefState, CreativeProjectType } from '../shared/types';
import { buildLongFilmPlan, type LongFilmPlan } from './longFilm';
import { assertTextAllowed, scriptScenes, writeFilmScript, type FilmScript, type ScriptDeps } from './longFilmScript';

interface ScriptRow {
  version: number;
  targetSeconds: number;
  script: unknown;
  approvedAt: Date | null;
  approvedCredits: number | null;
  startedAt: Date | null;
}

interface ProjectRow {
  id: string;
  projectType: string;
  brief: unknown;
  bible: unknown;
  longFilmScript: ScriptRow | null;
}

type Owner = { projectId: string; userId: string };

const CHANGED = 'The script changed while you were looking at it. Read the latest version and try again.';

async function loadProject(prisma: PrismaClient, input: Owner): Promise<ProjectRow> {
  if (!isCreativePreviewEnabled()) throw new CreativeError('CREATIVE_DISABLED', 'Raivstream 5.0 preview is not enabled.');
  const project = await prisma.creativeProject.findFirst({
    where: { id: input.projectId, userId: input.userId },
    include: { brief: true, bible: true, longFilmScript: true },
  });
  if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
  return project as unknown as ProjectRow;
}

/**
 * The one place a film is planned from a project, so the price shown, approved and charged is the same.
 *
 * MERGE NOTE: when this meets the live-rate pricing (#532), call `planLongFilm(prisma, ...)` here instead. Git reports no
 * conflict on this line, and `buildLongFilmPlan` alone would show and cap the film at the old flat price.
 */
async function planFilm(_prisma: PrismaClient, project: ProjectRow, targetSeconds: number, written?: { script: FilmScript; version: number }): Promise<LongFilmPlan> {
  const film = buildLongFilmPlan({
    projectType: project.projectType as CreativeProjectType,
    targetSeconds,
    brief: project.brief as CreativeBriefState | null,
    bible: project.bible as CreativeBibleState | null,
    written,
  });
  if (!film.plan) throw new CreativeError('PLAN_NOT_APPROVED', film.blocked ?? 'The long film could not be planned.');
  return film;
}

function view(row: ScriptRow, film: LongFilmPlan) {
  const script = row.script as FilmScript;
  let sceneNumber = 0;
  return {
    version: row.version,
    targetSeconds: row.targetSeconds,
    title: script.title,
    approved: Boolean(row.approvedAt),
    started: Boolean(row.startedAt),
    sceneCount: film.sceneCount,
    totalRuntimeSeconds: film.totalRuntimeSeconds,
    estimatedCredits: film.estimatedCredits,
    estimatedNaira: film.estimatedNaira,
    creditCeiling: film.creditCeiling,
    // Only what a creator reads. Camera, look and shot wording feed the picture prompts and stay on the server.
    chapters: script.chapters.map((chapter, index) => ({
      title: chapter.title,
      summary: chapter.summary,
      runtimeSeconds: film.chapters[index]?.runtimeSeconds ?? 0,
      scenes: chapter.scenes.map((scene) => ({
        index: sceneNumber++,
        title: scene.title,
        place: scene.place,
        time: scene.time,
        people: scene.people,
        happens: scene.happens,
        narration: scene.narration,
        leadsTo: scene.leadsTo,
      })),
    })),
  };
}

export type LongFilmScriptView = ReturnType<typeof view>;

async function viewOf(prisma: PrismaClient, project: ProjectRow, row: ScriptRow): Promise<LongFilmScriptView> {
  return view(row, await planFilm(prisma, project, row.targetSeconds, { script: row.script as FilmScript, version: row.version }));
}

export async function getLongFilmScript(prisma: PrismaClient, input: Owner): Promise<LongFilmScriptView | null> {
  const project = await loadProject(prisma, input);
  return project.longFilmScript ? viewOf(prisma, project, project.longFilmScript) : null;
}

/** Write the script, or a new one in place of the last. Free: no credits are read or spent here. */
export async function writeLongFilmScript(
  prisma: PrismaClient,
  input: Owner & { targetSeconds: number; note?: string },
  deps: ScriptDeps = {},
): Promise<LongFilmScriptView> {
  const project = await loadProject(prisma, input);
  const outline = await planFilm(prisma, project, input.targetSeconds);
  const script = await writeFilmScript(
    {
      projectType: project.projectType as CreativeProjectType,
      brief: project.brief as CreativeBriefState | null,
      bible: project.bible as CreativeBibleState | null,
      scenesPerChapter: outline.chapters.map((chapter) => chapter.sceneIds.length),
      sceneSeconds: Math.round(outline.totalRuntimeSeconds / outline.sceneCount),
      note: input.note,
    },
    deps,
  );
  const previous = project.longFilmScript;
  const row: ScriptRow = { version: (previous?.version ?? 0) + 1, targetSeconds: input.targetSeconds, script, approvedAt: null, approvedCredits: null, startedAt: null };
  const result = await viewOf(prisma, project, row);
  if (previous) {
    // Writing takes a while: never replace a script that was changed, approved or started in the meantime.
    const saved = await prisma.longFilmScript.updateMany({
      where: { projectId: project.id, version: previous.version, approvedAt: previous.approvedAt, startedAt: previous.startedAt },
      data: row as never,
    });
    if (saved.count !== 1) throw new CreativeError('PLAN_NOT_APPROVED', CHANGED);
  } else {
    const saved = await prisma.longFilmScript.createMany({ data: [{ projectId: project.id, ...row }] as never, skipDuplicates: true });
    if (saved.count !== 1) throw new CreativeError('PLAN_NOT_APPROVED', CHANGED);
  }
  return result;
}

/** Change the words of one scene. The film now differs from what was approved, so it needs approving again. */
export async function editLongFilmScene(
  prisma: PrismaClient,
  input: Owner & { version: number; sceneIndex: number; title: string; happens: string; narration: string },
  deps: ScriptDeps = {},
): Promise<LongFilmScriptView> {
  const project = await loadProject(prisma, input);
  const current = project.longFilmScript;
  if (!current || current.version !== input.version) throw new CreativeError('PLAN_NOT_APPROVED', CHANGED);
  if (current.startedAt) throw new CreativeError('PLAN_NOT_APPROVED', 'This film has already started. Write a new script to make a different one.');
  const words = { title: input.title.trim(), happens: input.happens.trim(), narration: input.narration.trim() };
  if (!words.title || !words.happens) throw new CreativeError('PLAN_NOT_APPROVED', 'A scene needs a title and something that happens in it.');
  await assertTextAllowed([words.title, words.happens, words.narration].join('. '), deps);

  const script = structuredClone(current.script) as FilmScript;
  const scene = scriptScenes(script)[input.sceneIndex];
  if (!scene) throw new CreativeError('PLAN_NOT_APPROVED', 'That scene is not in the script.');
  // The shots were written for the old action, so a new action replaces them; otherwise the old moment would still be drawn.
  if (words.happens !== scene.happens) scene.shots = scene.shots.map(() => words.happens);
  Object.assign(scene, words);

  const row: ScriptRow = { ...current, version: current.version + 1, script, approvedAt: null, approvedCredits: null };
  const saved = await prisma.longFilmScript.updateMany({
    where: { projectId: project.id, version: current.version, startedAt: null },
    data: { version: row.version, script: script as never, approvedAt: null, approvedCredits: null },
  });
  if (saved.count !== 1) throw new CreativeError('PLAN_NOT_APPROVED', CHANGED);
  return viewOf(prisma, project, row);
}

/** The creator has read this version and agrees to this price. */
export async function approveLongFilmScript(
  prisma: PrismaClient,
  input: Owner & { version: number; credits: number },
): Promise<LongFilmScriptView> {
  const project = await loadProject(prisma, input);
  const current = project.longFilmScript;
  if (!current || current.version !== input.version) throw new CreativeError('PLAN_NOT_APPROVED', CHANGED);
  const result = await viewOf(prisma, project, current);
  if (result.estimatedCredits !== input.credits) {
    throw new CreativeError('PLAN_NOT_APPROVED', `The price is now ${result.estimatedCredits.toLocaleString()} credits. Nothing was charged. Check the new price, then approve again.`);
  }
  const saved = await prisma.longFilmScript.updateMany({
    where: { projectId: project.id, version: current.version },
    data: { approvedAt: new Date(), approvedCredits: input.credits },
  });
  if (saved.count !== 1) throw new CreativeError('PLAN_NOT_APPROVED', CHANGED);
  return { ...result, approved: true };
}

/** The film to produce, or a refusal: only the approved version, at no more than the approved price. */
export async function approvedLongFilm(prisma: PrismaClient, input: Owner & { version: number }): Promise<LongFilmPlan> {
  const project = await loadProject(prisma, input);
  const current = project.longFilmScript;
  if (!current) throw new CreativeError('PLAN_NOT_APPROVED', 'Write and approve the script before starting the film.');
  if (current.version !== input.version) throw new CreativeError('PLAN_NOT_APPROVED', CHANGED);
  if (!current.approvedAt) throw new CreativeError('PLAN_NOT_APPROVED', 'Approve the script before starting the film.');
  const film = await planFilm(prisma, project, current.targetSeconds, { script: current.script as FilmScript, version: current.version });
  if (film.estimatedCredits > (current.approvedCredits ?? 0)) {
    throw new CreativeError('PLAN_NOT_APPROVED', `The price is now ${film.estimatedCredits.toLocaleString()} credits. Nothing was charged. Approve the script again to accept it.`);
  }
  return film;
}

export async function markLongFilmStarted(prisma: PrismaClient, input: { projectId: string; version: number }): Promise<void> {
  await prisma.longFilmScript.updateMany({ where: { projectId: input.projectId, version: input.version, startedAt: null }, data: { startedAt: new Date() } });
}
