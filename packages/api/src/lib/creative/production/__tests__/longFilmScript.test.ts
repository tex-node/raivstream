import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routeProduction } from '../capabilityRouter';
import * as longFilm from '../longFilm';
import { buildLongFilmPlan } from '../longFilm';
import { repeatedScenes, scriptScenes, writeFilmScript, type ScriptWriter } from '../longFilmScript';
import { approveLongFilmScript, editLongFilmScene, getLongFilmScript, writeLongFilmScript } from '../longFilmScriptService';
import { ProductionPlanService } from '../service';

/** The script is written per film, read and approved before any charge, and the run makes exactly what was approved. */

const allow = async () => ({ allowed: true });
const BRIEF = { originalIntent: 'A tailor in Lagos finds a letter sewn into an old coat' };
const BIBLE = { characters: [{ name: 'Ada', visualDescription: 'woman of 30, short braids, yellow dress' }] } as never;

/** Words no other scene shares, so these scenes really are different moments. */
function sceneAnswer(id: string, over: Record<string, unknown> = {}) {
  const own = (word: string) => `${word}${id}`;
  return {
    title: own('title'),
    place: own('street'),
    time: 'dusk',
    people: ['ada', 'Tunde', 'Nobody Known'],
    happens: `${own('she')} ${own('opens')} ${own('finds')} ${own('runs')} ${own('hides')}.`,
    leadsTo: own('because'),
    narration: own('voice'),
    look: own('light'),
    camera: own('pan'),
    shots: [own('wide'), own('close'), own('hands')],
    ...over,
  };
}

function countIn(user: string, pattern: RegExp): number {
  return Number(pattern.exec(user)?.[1]);
}

function writer(change?: (kind: 'outline' | 'chapter', answer: any, call: number, user: string) => unknown) {
  let call = 0;
  const write = vi.fn<ScriptWriter>(async ({ user }) => {
    call += 1;
    if (user.startsWith('Plan a film')) {
      const count = countIn(user, /exactly (\d+) chapters/);
      const answer = {
        title: 'The Coat',
        people: [{ name: 'Tunde', look: 'man of 60, grey beard, blue cap' }, { name: 'ADA', look: 'someone else' }],
        chapters: Array.from({ length: count }, (_, i) => ({ title: `Part ${i + 1}`, summary: `event ${i + 1}`, opens: `state ${i}`, ends: `state ${i + 1}` })),
      };
      return change?.('outline', answer, call, user) ?? answer;
    }
    const chapter = countIn(user, /Write chapter (\d+)/);
    const count = countIn(user, /exactly (\d+) scenes/);
    const answer = { scenes: Array.from({ length: count }, (_, i) => sceneAnswer(`${chapter}x${i}c${call}`)) };
    return change?.('chapter', answer, call, user) ?? answer;
  });
  return write;
}

const request = (scenesPerChapter: number[]) => ({ projectType: 'STORY' as const, brief: BRIEF, bible: BIBLE, scenesPerChapter, sceneSeconds: 16 });

describe('writing the script', () => {
  it('writes every scene of a 30-minute film differently, in the same shape the film is priced on', async () => {
    const shape = buildLongFilmPlan({ projectType: 'STORY', targetSeconds: 1800, brief: BRIEF });
    const script = await writeFilmScript(request(shape.chapters.map((chapter) => chapter.sceneIds.length)), { write: writer(), moderate: allow });
    const film = buildLongFilmPlan({ projectType: 'STORY', targetSeconds: 1800, brief: BRIEF, written: { script, version: 1 } });

    expect(shape.sceneCount).toBeGreaterThan(100);
    expect(film.estimatedCredits).toBe(shape.estimatedCredits);
    expect(film.totalRuntimeSeconds).toBe(shape.totalRuntimeSeconds);
    expect(film.chapters.map((chapter) => chapter.sceneIds.length)).toEqual(shape.chapters.map((chapter) => chapter.sceneIds.length));
    expect(new Set(film.plan!.scenes.map((scene) => scene.description)).size).toBe(shape.sceneCount);
    expect(film.plan!.scenes.some((scene) => scene.title.includes('pass'))).toBe(false);
    expect(film.chapters.flatMap((chapter) => chapter.sceneIds)).toEqual(film.plan!.scenes.map((scene) => scene.sceneId));
  });

  it('gives each chapter the whole story and the point it must start from', async () => {
    const write = writer();
    await writeFilmScript(request([2, 2, 2]), { write, moderate: allow });
    const second = write.mock.calls.map(([call]) => call.user).find((user) => user.startsWith('Write chapter 2'))!;
    expect(second).toContain('Start from "state 1" and finish at "state 2"');
    expect(second).toContain('3. Part 3: event 3');
    expect(second).toContain('Ada: woman of 30, short braids');
  });

  it('keeps the project cast, ignores names it does not know, and describes added people the same way every time', async () => {
    const script = await writeFilmScript(request([1, 1]), { write: writer(), moderate: allow });
    expect(script.people).toEqual([{ name: 'Tunde', look: 'man of 60, grey beard, blue cap' }]);
    expect(scriptScenes(script).map((scene) => scene.people)).toEqual([['Ada', 'Tunde'], ['Ada', 'Tunde']]);
  });

  it('asks again when scenes are missing, then uses the full answer', async () => {
    const write = writer((kind, answer, call) => (kind === 'chapter' && call === 2 ? { scenes: answer.scenes.slice(1) } : undefined));
    const script = await writeFilmScript(request([3]), { write, moderate: allow });
    expect(scriptScenes(script)).toHaveLength(3);
    expect(write).toHaveBeenCalledTimes(3);
    expect(write.mock.calls[2]![0].user).toContain('exactly 3 are needed, 2 were returned');
  });

  it('writes a chapter again when it lands on a moment from another chapter', async () => {
    const same = sceneAnswer('same');
    const write = writer((kind, _answer, _call, user) => (kind === 'chapter' && !user.includes('already in the film') ? { scenes: [same] } : undefined));
    const script = await writeFilmScript(request([1, 1]), { write, moderate: allow });
    expect(repeatedScenes(scriptScenes(script))).toEqual([]);
  });

  it('refuses a script that will not stop repeating, instead of using it', async () => {
    const write = writer((kind) => (kind === 'chapter' ? { scenes: [sceneAnswer('same')] } : undefined));
    await expect(writeFilmScript(request([1, 1]), { write, moderate: allow })).rejects.toMatchObject({ code: 'SCRIPT_UNAVAILABLE' });
  });

  it('never falls back to stock scenes when the model fails or is not set up', async () => {
    const failing = vi.fn(async () => { throw new Error('down'); });
    await expect(writeFilmScript(request([1]), { write: failing, moderate: allow })).rejects.toThrow(/Nothing was charged/);
    vi.stubEnv('OPENAI_API_KEY', '');
    await expect(writeFilmScript(request([1]), { moderate: allow })).rejects.toThrow(/not set up/);
    vi.unstubAllEnvs();
  });

  it('checks the idea and the note before the model sees them', async () => {
    const write = writer();
    const moderate = async (text: string) => ({ allowed: !text.includes('forbidden'), reason: 'Not allowed.' });
    await expect(writeFilmScript({ ...request([1]), note: 'forbidden' }, { write, moderate })).rejects.toMatchObject({ code: 'CONTENT_REJECTED' });
    expect(write).not.toHaveBeenCalled();
  });

  it.each(['happens', 'look', 'camera', 'narration', 'place'])('checks what the model wrote in "%s"', async (part) => {
    const write = writer((kind, answer) => (kind === 'chapter' ? { scenes: answer.scenes.map((scene: object) => ({ ...scene, [part]: 'forbidden' })) } : undefined));
    const moderate = async (text: string) => ({ allowed: !text.includes('forbidden'), reason: 'Not allowed.' });
    await expect(writeFilmScript(request([1]), { write, moderate })).rejects.toMatchObject({ code: 'CONTENT_REJECTED' });
  });
});

// ─── Approval and production ─────────────────────────────────────────────────

function database() {
  const state: any = {
    project: { id: 'p1', userId: 'u1', status: 'PREVIEW', projectType: 'STORY', title: 'Coat', brief: BRIEF, bible: null },
    script: null,
    plan: null,
    runs: [] as any[],
    assets: [] as any[],
  };
  const matches = (row: any, where: any) => row && Object.entries(where).every(([key, value]) => (row[key]?.getTime?.() ?? row[key] ?? null) === ((value as any)?.getTime?.() ?? value ?? null));
  const prisma: any = {
    creativeProject: {
      findFirst: async ({ where }: any) => (where.id === 'p1' && where.userId === 'u1' ? { ...state.project, longFilmScript: state.script && { ...state.script }, productionPlan: state.plan && { ...state.plan } } : null),
      update: async ({ data }: any) => Object.assign(state.project, data),
    },
    longFilmScript: {
      createMany: async ({ data }: any) => (state.script ? { count: 0 } : ((state.script = { ...data[0] }), { count: 1 })),
      updateMany: async ({ where, data }: any) => (matches(state.script, where) ? (Object.assign(state.script, data), { count: 1 }) : { count: 0 }),
    },
    creativeProductionPlan: {
      upsert: async ({ update, create }: any) => { state.plan = state.plan ? { ...state.plan, ...update } : { id: 'plan1', ...create }; },
    },
    creativeProductionRun: {
      findFirst: async ({ where }: any) => state.runs.find((run: any) => !where.status || run.status === where.status) ?? null,
      create: async ({ data }: any) => { const run = { id: `r${state.runs.length + 1}`, ...data }; state.runs.push(run); return run; },
      update: async ({ where, data }: any) => Object.assign(state.runs.find((run: any) => run.id === where.id), data),
    },
    creativeProducedAsset: { findMany: async () => state.assets },
    creativeProduct: { findFirst: async () => null },
  };
  return { state, prisma };
}

describe('approving before paying', () => {
  const service = new ProductionPlanService();
  const owner = { projectId: 'p1', userId: 'u1' };
  const enqueue = vi.fn(async () => undefined);
  const start = (prisma: any, scriptVersion: number) => service.startLongFilm(prisma, { ...owner, scriptVersion }, { enqueue });
  const writeScript = (prisma: any, note?: string) => writeLongFilmScript(prisma, { ...owner, targetSeconds: 180, note }, { write: writer(), moderate: allow });
  const approve = async (prisma: any) => {
    const script = (await getLongFilmScript(prisma, owner))!;
    return approveLongFilmScript(prisma, { ...owner, version: script.version, credits: script.estimatedCredits });
  };

  beforeEach(() => {
    vi.stubEnv('RAIVSTREAM_5_ENABLED', 'true');
    vi.stubEnv('RAIVSTREAM_5_PREVIEW_ENABLED', 'true');
    vi.stubEnv('RAIVSTREAM_5_PRODUCTION_ENABLED', 'true');
    enqueue.mockClear();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('leaves the project, its plan and its runs alone while a script is written, changed and approved', async () => {
    const { state, prisma } = database();
    const first = await writeScript(prisma);
    const edited = await editLongFilmScene(prisma, { ...owner, version: 1, sceneIndex: 0, title: 'New', happens: 'Ada locks the shop.', narration: '' }, { moderate: allow });
    await approve(prisma);
    await writeScript(prisma, 'funnier');
    expect([first.version, edited.version, state.script.version]).toEqual([1, 2, 3]);
    expect(state.plan).toBeNull();
    expect(state.runs).toEqual([]);
    expect(state.project.status).toBe('PREVIEW');
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('refuses to start without a script, before approval, and for a version that is not the approved one', async () => {
    const { state, prisma } = database();
    await expect(start(prisma, 1)).rejects.toThrow(/Write and approve/);
    await writeScript(prisma);
    await expect(start(prisma, 1)).rejects.toThrow(/Approve the script/);
    await approve(prisma);
    await expect(start(prisma, 2)).rejects.toThrow(/changed/);
    expect(state.plan).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('takes the approval away when a scene is edited or the script is rewritten', async () => {
    const { prisma } = database();
    await writeScript(prisma);
    await approve(prisma);
    const edited = await editLongFilmScene(prisma, { ...owner, version: 1, sceneIndex: 1, title: 'New', happens: 'Ada locks the shop.', narration: '' }, { moderate: allow });
    expect(edited.approved).toBe(false);
    await expect(start(prisma, 2)).rejects.toThrow(/Approve the script/);
    await approve(prisma);
    await writeScript(prisma);
    await expect(start(prisma, 3)).rejects.toThrow(/Approve the script/);
  });

  it('makes exactly the approved script, capped at its own price', async () => {
    const { state, prisma } = database();
    const script = await writeScript(prisma);
    await approve(prisma);
    const result = await start(prisma, 1);
    expect(result.started).toBe(true);
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(state.runs[0].creditCeiling).toBe(script.creditCeiling);
    const shown = script.chapters.flatMap((chapter) => chapter.scenes);
    expect(state.plan.plan.scenes.map((scene: any) => scene.description)).toEqual(shown.map((scene) => scene.happens));
    expect(state.plan.plan.scenes.map((scene: any) => scene.narration)).toEqual(shown.map((scene) => scene.narration));
    const pictures = routeProduction(state.plan.plan, null).filter((spec) => spec.kind === 'IMAGE');
    expect(pictures).toHaveLength(shown.length);
    pictures.forEach((spec, index) => {
      expect(spec.prompt).toContain(shown[index]!.happens);
      expect(spec.prompt).toContain('Tunde: man of 60, grey beard, blue cap');
    });
    expect((await getLongFilmScript(prisma, owner))!.started).toBe(true);
  });

  it('draws the edited action, not the moment it replaced', async () => {
    const { state, prisma } = database();
    const before = (await writeScript(prisma)).chapters[0]!.scenes[0]!.happens;
    await editLongFilmScene(prisma, { ...owner, version: 1, sceneIndex: 0, title: 'Locked', happens: 'Ada locks the shop.', narration: '' }, { moderate: allow });
    await approve(prisma);
    await start(prisma, 2);
    const [scene] = state.plan.plan.scenes;
    expect(scene.shots.map((shot: any) => shot.description)).toEqual(Array(3).fill('Ada locks the shop.'));
    expect(JSON.stringify(scene)).not.toContain(before);
  });

  it('gives a second film its own scene ids, so the first film\'s pictures are not reused or counted', async () => {
    const { state, prisma } = database();
    state.assets = ['IMAGE', 'VIDEO'].map((kind) => ({ id: kind, sceneId: 'SCENE_01', shotId: null, kind, status: 'READY' }));
    await writeScript(prisma);
    await approve(prisma);
    await start(prisma, 1);
    expect(state.plan.plan.scenes.some((scene: any) => scene.sceneId === 'SCENE_01')).toBe(false);
    expect((await service.productionStatus(prisma, owner)).ready).toBe(0);
  });

  it('restarts a stopped film without losing finished chapters or narration', async () => {
    const { state, prisma } = database();
    await writeScript(prisma);
    await approve(prisma);
    await start(prisma, 1);
    state.runs[0].status = 'FAILED';
    state.project.status = 'REVIEW';
    state.plan.plan.chapterFilmUrls = { 1: 'chapter.mp4' };
    state.plan.plan.scenes[0].narrationUrl = 'voice.mp3';
    expect((await start(prisma, 1)).started).toBe(true);
    expect(state.plan.plan.chapterFilmUrls).toEqual({ 1: 'chapter.mp4' });
    expect(state.plan.plan.scenes[0].narrationUrl).toBe('voice.mp3');
  });

  it('does not touch the plan of a film that is still being made', async () => {
    const { state, prisma } = database();
    await writeScript(prisma);
    await approve(prisma);
    await start(prisma, 1);
    const running = state.plan;
    await writeScript(prisma);
    await approve(prisma);
    expect(await start(prisma, 2)).toMatchObject({ started: false, reason: 'already_running' });
    expect(state.plan).toBe(running);
  });

  it('refuses a price that is not the one shown, and one that rose after approval', async () => {
    const { state, prisma } = database();
    const script = await writeScript(prisma);
    await expect(approveLongFilmScript(prisma, { ...owner, version: 1, credits: script.estimatedCredits - 1 })).rejects.toThrow(/price is now/);
    await approve(prisma);
    state.script.approvedCredits -= 1;
    await expect(start(prisma, 1)).rejects.toThrow(/Nothing was charged/);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('checks edited words, and refuses edits to an old version or a started film', async () => {
    const { prisma } = database();
    await writeScript(prisma);
    const change = { ...owner, sceneIndex: 0, title: 'T', happens: 'forbidden', narration: '' };
    const moderate = async (text: string) => ({ allowed: !text.includes('forbidden'), reason: 'Not allowed.' });
    await expect(editLongFilmScene(prisma, { ...change, version: 1 }, { moderate })).rejects.toMatchObject({ code: 'CONTENT_REJECTED' });
    await expect(editLongFilmScene(prisma, { ...change, version: 9 }, { moderate: allow })).rejects.toThrow(/changed/);
    await approve(prisma);
    await start(prisma, 1);
    await expect(editLongFilmScene(prisma, { ...change, version: 1 }, { moderate: allow })).rejects.toThrow(/already started/);
  });

  it('does not overwrite a script that was changed while a new one was being written', async () => {
    const { state, prisma } = database();
    await writeScript(prisma);
    const slow = writer((kind) => { if (kind === 'outline') state.script.version = 7; return undefined; });
    await expect(writeLongFilmScript(prisma, { ...owner, targetSeconds: 180 }, { write: slow, moderate: allow })).rejects.toThrow(/changed/);
    expect(state.script.version).toBe(7);
  });

  it('keeps scripts private to their owner and never sends the picture wording to the browser', async () => {
    const { prisma } = database();
    const script = await writeScript(prisma);
    await expect(getLongFilmScript(prisma, { projectId: 'p1', userId: 'u2' })).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });
    expect(Object.keys(script.chapters[0]!.scenes[0]!).sort()).toEqual(['happens', 'index', 'leadsTo', 'narration', 'people', 'place', 'time', 'title']);
  });
});

/**
 * #532 adds `planLongFilm`, which prices a film from the live rates. Git merges the two without a conflict on the line that
 * matters, so this fails as soon as that function exists and the script is still priced the old way.
 */
it('prices the script from the live rates as soon as they are available', () => {
  const source = readFileSync(join(__dirname, '../longFilmScriptService.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const planner = 'planLongFilm' in longFilm ? 'planLongFilm' : 'buildLongFilmPlan';
  expect([...source.matchAll(/\b(planLongFilm|buildLongFilmPlan)\(/g)].map((call) => call[1])).toEqual([planner]);
});
