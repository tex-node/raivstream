/**
 * Keeps Homer's suggestions and applies the one a person chooses (HOMER-1).
 *
 * Homer never changes a story alone. Suggestions are stored first, so what is applied is what was shown and checked, or the
 * person's own edit of it, which is checked again. A suggestion only fits the text it was written for: when that text has
 * changed, it is refused rather than joined to something Homer never read.
 */
import { createHash, randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@raivstream/database';
import { isCreativeSeriesEnabled, isStoryGuideEnabled } from '../creative/featureFlags';
import type { SeriesCanon, SeriesMemory } from '../creative/series/types';
import { snapshotChapterVersion } from '../story/chapterVersioning';
import { MAX_STORY_BODY_CHARS } from '../storyTextService';
import { assertGuideTextAllowed, askHomer, IDEA_MAX_CHARS, paragraphsOf, StoryGuideError, type GuideDeps, type GuideKind, type GuideStory } from './storyGuide';
import { deriveLeaning, MAX_SUGGESTIONS, STYLE_GUIDES, styleSlots, type Leaning, type StoryStyle, type StyleChoice } from './storyStyles';

/** Who is asking, and whether they are on the kids site. */
export interface GuideUser {
  userId: string;
  isR16: boolean;
}

export type GuideTarget = { projectId?: string; seriesId?: string };

interface Detail {
  missing?: string[];
  nextAnswer?: string;
  storyline?: string;
  /** Set when the suggestion is used, so it can be undone. */
  applied?: { text: string; hash: string; versionId?: string; previous?: { synopsis: string | null; originalIntent: string | null; refinedIntent: string | null } };
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex');
const CHANGED = 'The story has changed since Homer suggested this. Ask for new suggestions.';
const notFound = () => new StoryGuideError('NOT_FOUND', 'Not found.');

async function latestChapter(prisma: PrismaClient, user: GuideUser, projectId: string) {
  const project = await prisma.storyProject.findFirst({
    where: { id: projectId, userId: user.userId },
    include: { chapters: { orderBy: { chapterNumber: 'asc' } }, characterMemory: { orderBy: { createdAt: 'asc' } } },
  });
  if (!project) throw notFound();
  const chapter = project.chapters[project.chapters.length - 1];
  if (!chapter) throw new StoryGuideError('BAD_REQUEST', 'Write the first chapter, then Homer can help with it.');
  return { project, chapter, kids: user.isR16 || project.audienceMode === 'KIDS' };
}

async function latestEpisode(prisma: PrismaClient, user: GuideUser, seriesId: string) {
  if (user.isR16 || !isCreativeSeriesEnabled()) throw notFound();
  const series = await prisma.creativeSeries.findFirst({
    where: { id: seriesId, userId: user.userId },
    include: { episodes: { orderBy: [{ seasonNumber: 'asc' }, { episodeNumber: 'asc' }], include: { project: { include: { brief: true } } } } },
  });
  if (!series) throw notFound();
  return { series, episode: series.episodes[series.episodes.length - 1] ?? null };
}

function seriesFacts(canon: SeriesCanon | null, memory: SeriesMemory | null): string[] {
  return [
    ...(canon?.characterCanon ?? []).map((person) => `Character: ${person.name}`),
    ...(canon?.storyRules ?? []),
    ...(canon?.worldRules ?? []),
    ...(canon?.characterRules ?? []),
    ...(memory?.learned ?? []).map((entry) => entry.fact),
  ].slice(0, 60);
}

const characterFacts = (people: Array<{ name: string; role: string | null; visualDescription: string | null }>): string[] =>
  people.map((person) => [person.name, person.role, person.visualDescription].filter(Boolean).join(', '));

const openStorylines = (memory: unknown): string[] =>
  ((memory as SeriesMemory | null)?.openThreads ?? []).map((entry) => entry.thread).filter(Boolean).slice(-20);

async function evidence(prisma: PrismaClient, userId: string) {
  return prisma.storyGuideSuggestion.findMany({
    where: { userId, countsForLeaning: true },
    orderBy: { createdAt: 'desc' },
    take: 400,
    select: { styles: true, status: true },
  });
}

export async function getLeaning(prisma: PrismaClient, userId: string): Promise<Leaning> {
  return deriveLeaning(await evidence(prisma, userId));
}

/** Forgets the leaning. The suggestions and the stories stay as they are. */
export async function resetLeaning(prisma: PrismaClient, userId: string): Promise<Leaning> {
  await prisma.storyGuideSuggestion.updateMany({ where: { userId, countsForLeaning: true }, data: { countsForLeaning: false } });
  return deriveLeaning([]);
}

export async function suggest(
  prisma: PrismaClient,
  input: GuideUser & GuideTarget & { kind: GuideKind; styles: StyleChoice; idea?: string },
  deps: GuideDeps = {},
) {
  let story: GuideStory;
  let base = '';
  let chapterId: string | null = null;
  let episodeId: string | null = null;

  if (input.kind === 'IDEA') {
    story = { title: '', kids: input.isR16, idea: input.idea };
  } else if (input.projectId) {
    const { project, chapter, kids } = await latestChapter(prisma, input, input.projectId);
    chapterId = chapter.id;
    base = chapter.body;
    story = {
      title: project.title,
      kids,
      before: project.chapters.slice(0, -1).map((one) => `Chapter ${one.chapterNumber}, ${one.title}: ${one.summary}`).join('\n'),
      paragraphs: paragraphsOf(chapter.body),
      facts: characterFacts(project.characterMemory),
    };
  } else if (input.seriesId) {
    if (input.kind !== 'CLIFFHANGER') throw new StoryGuideError('BAD_REQUEST', 'A series takes cliffhangers.');
    const { series, episode } = await latestEpisode(prisma, input, input.seriesId);
    if (!episode?.synopsis?.trim()) throw new StoryGuideError('BAD_REQUEST', 'Say what happens in the latest episode first.');
    const storylines = openStorylines(series.memory);
    if (storylines.length === 0) throw new StoryGuideError('BAD_REQUEST', 'Add an open storyline first. A cliffhanger needs a real question to leave open.');
    episodeId = episode.id;
    base = episode.synopsis;
    story = {
      title: `${series.title}: ${episode.title}`,
      kids: false,
      before: series.episodes.slice(0, -1).slice(-10).map((one) => `Episode ${one.episodeNumber}, ${one.title}: ${one.synopsis ?? ''}`).join('\n'),
      paragraphs: paragraphsOf(episode.synopsis),
      facts: seriesFacts(series.canon as never, series.memory as never),
      storylines,
    };
  } else {
    throw new StoryGuideError('BAD_REQUEST', 'Choose a story first.');
  }

  const leaning = await getLeaning(prisma, input.userId);
  const slots = styleSlots(input.styles, input.kind === 'IDEA' || input.kind === 'FINISH' ? 3 : MAX_SUGGESTIONS, leaning.order);
  const answer = await askHomer(input.kind, story, slots, deps);

  const batchId = randomUUID();
  await prisma.storyGuideSuggestion.createMany({
    data: answer.suggestions.map((one, position) => ({
      userId: input.userId,
      batchId,
      position,
      kind: input.kind,
      chapterId,
      episodeId,
      styles: one.styles,
      title: one.title,
      text: one.text,
      why: one.why,
      keep: one.keep,
      baseHash: hash(base),
      detail: { missing: answer.missing, nextAnswer: one.nextAnswer, storyline: one.storyline } as never,
    })),
  });
  return batchView(prisma, input.userId, batchId, base);
}

type Row = Awaited<ReturnType<PrismaClient['storyGuideSuggestion']['findMany']>>[number];

function view(row: Row, base: string) {
  const detail = (row.detail ?? {}) as Detail;
  return {
    id: row.id,
    kind: row.kind as GuideKind,
    styles: (row.styles as StoryStyle[]).map((style) => STYLE_GUIDES[style]?.label ?? style),
    title: row.title,
    text: row.text,
    why: row.why,
    /** The close this would take the place of; empty when it is added to the end. */
    replaces: row.kind === 'IDEA' ? '' : paragraphsOf(base).slice(row.keep).join('\n\n'),
    nextAnswer: detail.nextAnswer ?? null,
    storyline: detail.storyline ?? null,
  };
}

async function batchView(prisma: PrismaClient, userId: string, batchId: string, base: string) {
  const rows = await prisma.storyGuideSuggestion.findMany({ where: { userId, batchId, status: 'OFFERED' }, orderBy: { position: 'asc' } });
  return {
    kind: (rows[0]?.kind ?? null) as GuideKind | null,
    missing: ((rows[0]?.detail ?? {}) as Detail).missing ?? [],
    suggestions: rows.map((row) => view(row, base)),
  };
}

/** What to show when the page opens: suggestions that still fit the text, and the last used one if it can be undone. */
export async function guideState(prisma: PrismaClient, input: GuideUser & GuideTarget) {
  const empty = { kind: null as GuideKind | null, missing: [] as string[], suggestions: [] as ReturnType<typeof view>[] };
  let base = '';
  let target: { chapterId: string } | { episodeId: string } | null = null;
  let storylines: string[] = [];
  if (input.projectId) {
    const { chapter } = await latestChapter(prisma, input, input.projectId);
    base = chapter.body;
    target = { chapterId: chapter.id };
  } else if (input.seriesId) {
    const { series, episode } = await latestEpisode(prisma, input, input.seriesId);
    base = episode?.synopsis ?? '';
    target = episode ? { episodeId: episode.id } : null;
    storylines = openStorylines(series.memory);
  }
  if (!target) return { ...empty, used: null, storylines };

  const where = { userId: input.userId, ...target };
  const [offered, used] = await Promise.all([
    prisma.storyGuideSuggestion.findFirst({ where: { ...where, status: 'OFFERED', baseHash: hash(base) }, orderBy: { createdAt: 'desc' } }),
    prisma.storyGuideSuggestion.findFirst({ where: { ...where, status: 'ACCEPTED' }, orderBy: { decidedAt: 'desc' } }),
  ]);
  const applied = ((used?.detail ?? {}) as Detail).applied;
  return {
    ...(offered ? await batchView(prisma, input.userId, offered.batchId, base) : empty),
    used: used && applied?.hash === hash(base) ? { id: used.id, title: used.title } : null,
    storylines,
  };
}

async function offeredRow(prisma: PrismaClient, userId: string, id: string): Promise<Row> {
  const row = await prisma.storyGuideSuggestion.findFirst({ where: { id, userId } });
  if (!row) throw notFound();
  if (row.status !== 'OFFERED') throw new StoryGuideError('CONFLICT', 'You have already decided on this suggestion.');
  return row;
}

/** Marks a suggestion used, once, inside the same transaction as the change to the story. */
async function claim(tx: PrismaClient, row: Row, applied: Detail['applied']): Promise<void> {
  const { count } = await tx.storyGuideSuggestion.updateMany({
    where: { id: row.id, status: 'OFFERED' },
    data: { status: 'ACCEPTED', decidedAt: new Date(), detail: { ...((row.detail ?? {}) as Detail), applied } as never },
  });
  if (count !== 1) throw new StoryGuideError('CONFLICT', 'You have already decided on this suggestion.');
}

export async function acceptSuggestion(prisma: PrismaClient, input: GuideUser & { id: string; text?: string }, deps: GuideDeps = {}) {
  const row = await offeredRow(prisma, input.userId, input.id);
  const text = (input.text ?? row.text).trim();
  if (!text) throw new StoryGuideError('BAD_REQUEST', 'The suggestion is empty.');
  const edited = text !== row.text;

  if (row.kind === 'IDEA') {
    if (text.length > IDEA_MAX_CHARS) throw new StoryGuideError('BAD_REQUEST', `Keep the idea under ${IDEA_MAX_CHARS} characters.`);
    if (edited) await assertGuideTextAllowed(text, input.isR16, deps);
    await claim(prisma, row, { text, hash: '' });
    return { text };
  }

  if (row.chapterId) {
    const owner = await prisma.storyChapter.findFirst({ where: { id: row.chapterId, project: { userId: input.userId } }, select: { projectId: true } });
    if (!owner) throw notFound();
    const { chapter, kids } = await latestChapter(prisma, input, owner.projectId);
    if (chapter.id !== row.chapterId || hash(chapter.body) !== row.baseHash) throw new StoryGuideError('CONFLICT', CHANGED);
    if (edited) await assertGuideTextAllowed(text, kids, deps);
    const body = [...paragraphsOf(chapter.body).slice(0, row.keep), text].join('\n\n');
    if (body.length > MAX_STORY_BODY_CHARS) throw new StoryGuideError('BAD_REQUEST', 'This chapter is full. Start a new chapter instead.');

    await prisma.$transaction(async (transaction) => {
      const tx = transaction as unknown as PrismaClient;
      const version = await snapshotChapterVersion(tx, {
        chapterId: chapter.id,
        title: chapter.title,
        summary: chapter.summary,
        body: chapter.body,
        createdByUserId: input.userId,
        source: 'HOMER',
        sourceMetadata: { suggestionId: row.id, kind: row.kind },
      });
      // `storyContract` describes the old text; cleared, it is read again the next time the story opens.
      const { count } = await tx.storyChapter.updateMany({
        where: { id: chapter.id, body: chapter.body },
        data: { body, enhancedBody: null, storyContract: Prisma.DbNull },
      });
      if (count !== 1) throw new StoryGuideError('CONFLICT', CHANGED);
      await claim(tx, row, { text, hash: hash(body), versionId: version.id });
    });
    return { text };
  }

  if (!row.episodeId) throw notFound();
  const owner = await prisma.creativeEpisode.findFirst({ where: { id: row.episodeId, series: { userId: input.userId } }, select: { seriesId: true } });
  if (!owner) throw notFound();
  const { episode } = await latestEpisode(prisma, input, owner.seriesId);
  const synopsis = episode?.synopsis ?? '';
  if (!episode || episode.id !== row.episodeId || hash(synopsis) !== row.baseHash) throw new StoryGuideError('CONFLICT', CHANGED);
  if (edited) await assertGuideTextAllowed(text, false, deps);
  const next = [...paragraphsOf(synopsis).slice(0, row.keep), text].join('\n\n');
  const brief = episode.project.brief;

  await prisma.$transaction(async (transaction) => {
    const tx = transaction as unknown as PrismaClient;
    const { count } = await tx.creativeEpisode.updateMany({ where: { id: episode.id, synopsis: episode.synopsis }, data: { synopsis: next } });
    if (count !== 1) throw new StoryGuideError('CONFLICT', CHANGED);
    if (brief) {
      // Plans read the brief, so the episode being made has to end this way too.
      const ending = `The episode ends on this cliffhanger: ${text}`;
      await tx.creativeBrief.update({
        where: { id: brief.id },
        data: {
          originalIntent: `${brief.originalIntent}\n\n${ending}`,
          ...(brief.refinedIntent ? { refinedIntent: `${brief.refinedIntent}\n\n${ending}` } : {}),
        },
      });
    }
    await claim(tx, row, {
      text,
      hash: hash(next),
      previous: { synopsis: episode.synopsis, originalIntent: brief?.originalIntent ?? null, refinedIntent: brief?.refinedIntent ?? null },
    });
  });
  return { text };
}

export async function rejectSuggestion(prisma: PrismaClient, input: { userId: string; id: string }): Promise<void> {
  const row = await offeredRow(prisma, input.userId, input.id);
  await prisma.storyGuideSuggestion.updateMany({ where: { id: row.id, status: 'OFFERED' }, data: { status: 'REJECTED', decidedAt: new Date() } });
}

/** Puts the text back as it was. An undone choice no longer counts towards the leaning. */
export async function undoSuggestion(prisma: PrismaClient, input: GuideUser & { id: string }): Promise<void> {
  const row = await prisma.storyGuideSuggestion.findFirst({ where: { id: input.id, userId: input.userId, status: 'ACCEPTED' } });
  const applied = ((row?.detail ?? {}) as Detail).applied;
  if (!row || !applied || row.kind === 'IDEA') throw notFound();

  await prisma.$transaction(async (transaction) => {
    const tx = transaction as unknown as PrismaClient;
    if (row.chapterId) {
      const chapter = await tx.storyChapter.findFirst({ where: { id: row.chapterId, project: { userId: input.userId } } });
      if (!chapter) throw notFound();
      const before = applied.versionId ? await tx.storyChapterVersion.findFirst({ where: { id: applied.versionId, chapterId: chapter.id } }) : null;
      if (!before || hash(chapter.body) !== applied.hash) {
        throw new StoryGuideError('CONFLICT', 'The story has changed since then. Choose an earlier version from its history instead.');
      }
      await snapshotChapterVersion(tx, {
        chapterId: chapter.id,
        title: chapter.title,
        summary: chapter.summary,
        body: chapter.body,
        createdByUserId: input.userId,
        source: 'MANUAL',
        sourceMetadata: { undoneSuggestionId: row.id },
      });
      const { count } = await tx.storyChapter.updateMany({
        where: { id: chapter.id, body: chapter.body },
        data: { body: before.body, enhancedBody: null, storyContract: Prisma.DbNull },
      });
      if (count !== 1) throw new StoryGuideError('CONFLICT', CHANGED);
    } else {
      const owner = row.episodeId
        ? await tx.creativeEpisode.findFirst({ where: { id: row.episodeId, series: { userId: input.userId } }, select: { seriesId: true } })
        : null;
      if (!owner || !applied.previous) throw notFound();
      const { episode } = await latestEpisode(tx, input, owner.seriesId);
      if (episode?.id !== row.episodeId) throw new StoryGuideError('CONFLICT', 'The next episode already picks up this cliffhanger, so it cannot be undone.');
      const ending = `The episode ends on this cliffhanger: ${applied.text}`;
      const brief = episode!.project.brief;
      const briefMoved = Boolean(brief) && brief!.originalIntent !== `${applied.previous.originalIntent}\n\n${ending}`;
      if (hash(episode!.synopsis ?? '') !== applied.hash || briefMoved) throw new StoryGuideError('CONFLICT', 'The episode has changed since then, so this cannot be undone.');
      await tx.creativeEpisode.update({ where: { id: episode!.id }, data: { synopsis: applied.previous.synopsis } });
      if (brief) {
        const refinedUntouched = brief.refinedIntent === `${applied.previous.refinedIntent}\n\n${ending}`;
        await tx.creativeBrief.update({
          where: { id: brief.id },
          data: { originalIntent: applied.previous.originalIntent ?? '', ...(refinedUntouched ? { refinedIntent: applied.previous.refinedIntent } : {}) },
        });
      }
    }
    const { count } = await tx.storyGuideSuggestion.updateMany({ where: { id: row.id, status: 'ACCEPTED' }, data: { status: 'UNDONE' } });
    if (count !== 1) throw new StoryGuideError('CONFLICT', 'This has already been undone.');
  });
}

/** Adds an open storyline to a series the person owns. */
export async function addStoryline(prisma: PrismaClient, input: GuideUser & { seriesId: string; storyline: string }, deps: GuideDeps = {}): Promise<string[]> {
  const { series, episode } = await latestEpisode(prisma, input, input.seriesId);
  const storyline = input.storyline.trim();
  await assertGuideTextAllowed(storyline, false, deps);
  const memory: SeriesMemory = { learned: [], openThreads: [], preferences: [], ...((series.memory as object | null) ?? {}) };
  if (!memory.openThreads.some((entry) => entry.thread === storyline)) {
    memory.openThreads = [...memory.openThreads, { thread: storyline, ...(episode ? { openedInEpisode: episode.episodeNumber } : {}) }];
    await prisma.creativeSeries.update({ where: { id: series.id }, data: { memory: memory as never } });
  }
  return openStorylines(memory);
}

/**
 * What the next chapter or episode has to pick up: the cliffhanger the current text really ends on. Checking the text itself
 * means an undone, edited-out or replaced cliffhanger is never carried over. Nothing is carried while the guide is off.
 */
export async function carriedCliffhanger(
  prisma: PrismaClient,
  target: { chapterId: string } | { episodeId: string },
  currentText: string,
): Promise<string | null> {
  if (!isStoryGuideEnabled()) return null;
  const row = await prisma.storyGuideSuggestion.findFirst({ where: { ...target, kind: 'CLIFFHANGER', status: 'ACCEPTED' }, orderBy: { decidedAt: 'desc' } });
  const detail = (row?.detail ?? {}) as Detail;
  if (!detail.applied || !currentText.trim().endsWith(detail.applied.text)) return null;
  // An episode gets its characters from the series. A chapter is written from the earlier text alone, so it needs them here.
  const facts = 'chapterId' in target
    ? characterFacts(await prisma.storyCharacterMemory.findMany({ where: { project: { chapters: { some: { id: target.chapterId } } } }, orderBy: { createdAt: 'asc' } }))
    : [];
  return [
    `The last part ended on this cliffhanger: ${detail.applied.text}`,
    detail.nextAnswer ? `This part must answer: ${detail.nextAnswer}` : '',
    facts.length ? `Facts the writer has fixed, which this part must not contradict:\n${facts.map((fact) => `- ${fact}`).join('\n')}` : '',
  ].filter(Boolean).join('\n');
}

