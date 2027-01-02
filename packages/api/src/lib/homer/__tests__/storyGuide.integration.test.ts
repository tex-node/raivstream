/**
 * Homer's story guide against a real PostgreSQL: using, undoing and carrying over a suggestion, and who may do it.
 *
 * Database: the disposable localhost:5433 cluster the other integration tests use (never the VPS).
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '@raivstream/database';
import { seriesService } from '../../creative/series/service';
import {
  acceptSuggestion, addStoryline, carriedCliffhanger, getLeaning, guideState, rejectSuggestion, resetLeaning, suggest, undoSuggestion,
} from '../storyGuideService';

const URL = 'postgresql://postgres@localhost:5433/raivstream_phase6d_test';
const db = new PrismaClient({ datasources: { db: { url: URL } }, log: [] });
const allow = async () => ({ allowed: true });
const BODY = 'Ada finds a letter.\n\nShe runs to the lagoon.\n\nEverybody goes home.';

let call = 0;
const write = async ({ user }: { user: string }) => {
  call += 1;
  const count = Number(/exactly (\d+)/.exec(user)![1]);
  const kept = Number(/Use (\d+) to add/.exec(user)?.[1] ?? 0);
  return JSON.stringify({
    missing: ['Nobody says who wrote the letter.'],
    suggestions: Array.from({ length: count }, (_, i) => ({
      title: `Title ${i}`, text: `alpha${call}x${i} beta${call}x${i} gamma${call}x${i}`, why: `Reason ${i}`,
      keep: i === 0 ? Math.max(kept - 1, kept - Math.floor(kept / 3)) : kept, nextAnswer: `Who wrote it ${i}?`, storyline: 1,
    })),
  });
};
const deps = { write, moderate: allow };

describe('Homer story guide (real DB)', () => {
  let userId: string;
  let otherId: string;
  const me = () => ({ userId, isR16: false });
  const other = () => ({ userId: otherId, isR16: false });

  beforeAll(async () => { await db.$queryRaw`SELECT 1`; });
  beforeEach(async () => {
    vi.stubEnv('RAIVSTREAM_5_ENABLED', 'true');
    vi.stubEnv('RAIVSTREAM_5_SERIES_ENABLED', 'true');
    vi.stubEnv('RAIVSTREAM_5_STORY_GUIDE_ENABLED', 'true');
    const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
    const make = (name: string) => db.user.create({ data: { email: `${name}${stamp}@test.local`, username: `${name}${stamp}`, displayName: name, passwordHash: 'x' } as never });
    userId = (await make('guide')).id;
    otherId = (await make('other')).id;
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await db.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
  });
  afterAll(async () => { await db.$disconnect(); });

  async function story(audienceMode: 'GENERAL' | 'KIDS' = 'GENERAL') {
    const project = await db.storyProject.create({
      data: { userId, title: 'The Coat', audienceMode, chapters: { create: { chapterNumber: 1, title: 'One', summary: 'Ada finds a letter.', body: BODY, storyContract: { old: true } } } },
      include: { chapters: true },
    });
    const chapter = project.chapters[0]!;
    return { projectId: project.id, chapterId: chapter.id, body: async () => (await db.storyChapter.findUniqueOrThrow({ where: { id: chapter.id } })).body };
  }

  async function series(storyline = true) {
    const made = await seriesService.create(db, { userId, title: 'Lagoon' });
    await seriesService.createEpisode(db, { seriesId: made.id, userId, prompt: 'Ada finds a letter.' });
    if (storyline) await addStoryline(db, { ...me(), seriesId: made.id, storyline: 'Who wrote the letter?' }, { moderate: allow });
    return made.id;
  }

  it('changes nothing until one is used, then keeps the old text as a version and can undo it', async () => {
    const { projectId, chapterId, body } = await story();
    const offer = await suggest(db, { ...me(), projectId, kind: 'ENDING', styles: 'homer' }, deps);
    expect(offer.suggestions).toHaveLength(4);
    expect(new Set(offer.suggestions.map((one) => one.styles.join())).size).toBe(4);
    expect(await body()).toBe(BODY);

    const first = offer.suggestions[0]!;
    expect(first.replaces).toBe('Everybody goes home.');
    await acceptSuggestion(db, { ...me(), id: first.id }, deps);
    expect(await body()).toBe(`Ada finds a letter.\n\nShe runs to the lagoon.\n\n${first.text}`);
    expect((await db.storyChapter.findUniqueOrThrow({ where: { id: chapterId } })).storyContract).toBeNull();
    const versions = await db.storyChapterVersion.findMany({ where: { chapterId } });
    expect(versions).toMatchObject([{ body: BODY, source: 'HOMER' }]);

    const state = await guideState(db, { ...me(), projectId });
    expect(state.used?.id).toBe(first.id);
    expect(state.suggestions).toEqual([]);
    await undoSuggestion(db, { ...me(), id: first.id });
    expect(await body()).toBe(BODY);
    expect((await guideState(db, { ...me(), projectId })).used).toBeNull();
    expect((await getLeaning(db, userId)).favourite).toBeNull();
  });

  it('shows the same suggestions after a reload, without the rejected ones', async () => {
    const { projectId, body } = await story();
    const offer = await suggest(db, { ...me(), projectId, kind: 'FINISH', styles: 'none' }, deps);
    await rejectSuggestion(db, { userId, id: offer.suggestions[1]!.id });
    const state = await guideState(db, { ...me(), projectId });
    expect(state.missing).toEqual(['Nobody says who wrote the letter.']);
    expect(state.suggestions.map((one) => one.id)).toEqual([offer.suggestions[0]!.id, offer.suggestions[2]!.id]);
    expect(await body()).toBe(BODY);
  });

  it('uses the person\'s own version, checked again', async () => {
    const { projectId, body } = await story();
    const offer = await suggest(db, { ...me(), projectId, kind: 'FINISH', styles: ['drama'] }, deps);
    const id = offer.suggestions[0]!.id;
    const strict = { moderate: async (text: string) => ({ allowed: !text.includes('forbidden'), reason: 'Not allowed.' }) };
    await expect(acceptSuggestion(db, { ...me(), id, text: 'forbidden' }, strict)).rejects.toThrow('Not allowed.');
    expect(await body()).toBe(BODY);
    await acceptSuggestion(db, { ...me(), id, text: 'Ada keeps the letter.' }, strict);
    expect(await body()).toBe(`${BODY}\n\nAda keeps the letter.`);
  });

  it('refuses a suggestion written for older text, and undo after a later edit', async () => {
    const { projectId, chapterId, body } = await story();
    const offer = await suggest(db, { ...me(), projectId, kind: 'ENDING', styles: 'homer' }, deps);
    await acceptSuggestion(db, { ...me(), id: offer.suggestions[1]!.id }, deps);
    await expect(acceptSuggestion(db, { ...me(), id: offer.suggestions[2]!.id }, deps)).rejects.toThrow(/has changed/);
    await db.storyChapter.update({ where: { id: chapterId }, data: { body: 'My own new text.' } });
    await expect(undoSuggestion(db, { ...me(), id: offer.suggestions[1]!.id })).rejects.toThrow(/has changed since/);
    expect(await body()).toBe('My own new text.');
  });

  it('applies a double click once', async () => {
    const { projectId, chapterId, body } = await story();
    const offer = await suggest(db, { ...me(), projectId, kind: 'FINISH', styles: 'homer' }, deps);
    const one = offer.suggestions[0]!;
    const results = await Promise.allSettled([1, 2, 3].map(() => acceptSuggestion(db, { ...me(), id: one.id }, deps)));
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await body()).toBe(`${BODY}\n\n${one.text}`);
    expect(await db.storyChapterVersion.count({ where: { chapterId } })).toBe(1);
  });

  it('is closed to everyone but the owner', async () => {
    const { projectId, body } = await story();
    const seriesId = await series();
    const offer = await suggest(db, { ...me(), projectId, kind: 'ENDING', styles: 'homer' }, deps);
    const id = offer.suggestions[0]!.id;
    const refused = { code: 'NOT_FOUND' };
    await expect(guideState(db, { ...other(), projectId })).rejects.toMatchObject(refused);
    await expect(suggest(db, { ...other(), projectId, kind: 'ENDING', styles: 'homer' }, deps)).rejects.toMatchObject(refused);
    await expect(acceptSuggestion(db, { ...other(), id }, deps)).rejects.toMatchObject(refused);
    await expect(rejectSuggestion(db, { userId: otherId, id })).rejects.toMatchObject(refused);
    await expect(guideState(db, { ...other(), seriesId })).rejects.toMatchObject(refused);
    await expect(addStoryline(db, { ...other(), seriesId, storyline: 'Mine now' }, { moderate: allow })).rejects.toMatchObject(refused);
    await acceptSuggestion(db, { ...me(), id }, deps);
    await expect(undoSuggestion(db, { ...other(), id })).rejects.toMatchObject(refused);
    expect(await body()).not.toBe(BODY);
  });

  it('remembers a leaning until it is reset, without touching the story', async () => {
    const { projectId, body } = await story();
    const offer = await suggest(db, { ...me(), projectId, kind: 'ENDING', styles: ['action'] }, deps);
    await acceptSuggestion(db, { ...me(), id: offer.suggestions[1]!.id }, deps);
    expect((await getLeaning(db, userId)).favourite?.label).toBe('Action');
    const changed = await body();
    await resetLeaning(db, userId);
    expect((await getLeaning(db, userId)).favourite).toBeNull();
    expect(await body()).toBe(changed);
  });

  it('carries a chapter\'s cliffhanger on only while the chapter still ends on it', async () => {
    const { projectId, chapterId, body } = await story();
    const offer = await suggest(db, { ...me(), projectId, kind: 'CLIFFHANGER', styles: 'homer' }, deps);
    const one = offer.suggestions[1]!;
    await acceptSuggestion(db, { ...me(), id: one.id }, deps);
    await db.storyCharacterMemory.create({ data: { projectId, name: 'Tobe', role: 'Schoolboy', visualDescription: 'carries the only key' } });
    const carried = await carriedCliffhanger(db, { chapterId }, await body());
    expect(carried).toContain(one.nextAnswer);
    expect(carried).toContain('must not contradict:\n- Tobe, Schoolboy, carries the only key');
    vi.stubEnv('RAIVSTREAM_5_STORY_GUIDE_ENABLED', 'false');
    expect(await carriedCliffhanger(db, { chapterId }, await body())).toBeNull();
    vi.stubEnv('RAIVSTREAM_5_STORY_GUIDE_ENABLED', 'true');
    await undoSuggestion(db, { ...me(), id: one.id });
    expect(await carriedCliffhanger(db, { chapterId }, await body())).toBeNull();
  });

  it('needs a real open storyline, then the next episode\'s plan picks up the cliffhanger', async () => {
    const bare = await series(false);
    await expect(suggest(db, { ...me(), seriesId: bare, kind: 'CLIFFHANGER', styles: 'homer' }, deps)).rejects.toThrow(/open storyline/);

    const seriesId = await series();
    const offer = await suggest(db, { ...me(), seriesId, kind: 'CLIFFHANGER', styles: 'homer' }, deps);
    const one = offer.suggestions[1]!;
    expect(one.storyline).toBe('Who wrote the letter?');
    await acceptSuggestion(db, { ...me(), id: one.id }, deps);
    const [first] = await seriesService.listEpisodes(db, { seriesId, userId });
    expect(first!.synopsis).toBe(`Ada finds a letter.\n\n${one.text}`);
    expect((await db.creativeBrief.findUniqueOrThrow({ where: { projectId: first!.projectId } })).originalIntent).toContain(one.text);

    const next = await seriesService.createEpisode(db, { seriesId, userId, prompt: 'Ada opens the letter.' });
    const brief = await db.creativeBrief.findUniqueOrThrow({ where: { projectId: next.projectId } });
    expect(brief.originalIntent).toMatch(/^Ada opens the letter\./);
    expect(brief.originalIntent).toContain(one.text);
    expect(brief.originalIntent).toContain(`This part must answer: ${one.nextAnswer}`);
    await expect(undoSuggestion(db, { ...me(), id: one.id })).rejects.toThrow(/already picks up/);
  });

  it('undoes an episode\'s cliffhanger completely before the next episode exists', async () => {
    const seriesId = await series();
    const before = await db.creativeEpisode.findFirstOrThrow({ where: { seriesId }, include: { project: { include: { brief: true } } } });
    const offer = await suggest(db, { ...me(), seriesId, kind: 'CLIFFHANGER', styles: ['suspense'] }, deps);
    await acceptSuggestion(db, { ...me(), id: offer.suggestions[1]!.id }, deps);
    await undoSuggestion(db, { ...me(), id: offer.suggestions[1]!.id });
    const after = await db.creativeEpisode.findFirstOrThrow({ where: { seriesId }, include: { project: { include: { brief: true } } } });
    expect(after.synopsis).toBe(before.synopsis);
    expect(after.project.brief).toMatchObject({ originalIntent: before.project.brief!.originalIntent, refinedIntent: before.project.brief!.refinedIntent });
  });

  it('gives ideas from an empty page, and keeps series off the kids site', async () => {
    const offer = await suggest(db, { userId, isR16: true, kind: 'IDEA', styles: 'homer' }, deps);
    expect(offer.suggestions).toHaveLength(3);
    expect((await acceptSuggestion(db, { userId, isR16: true, id: offer.suggestions[0]!.id }, deps)).text).toBe(offer.suggestions[0]!.text);
    const seriesId = await series();
    await expect(guideState(db, { userId, isR16: true, seriesId })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
