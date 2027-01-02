/** Handing in a finished video, and what a teacher then sees (gap C1). */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Private videos open through a link that expires; this stands in for the real storage.
vi.mock('../../lib/privateMedia', async (original) => ({
  ...await original<object>(),
  openPrivateMedia: async (value: string) => value.replace('raiv-private:///', 'https://signed/'),
}));

import { academyRouter } from '../academy';

const day = (n: number) => new Date(Date.UTC(2027, 0, n));
let tables: Record<string, any[]>;
let submissions: any[];

/** Applies the few Prisma filters these queries use. */
function matches(row: any, where: any): boolean {
  return Object.entries(where).every(([key, want]: [string, any]) => {
    if (key === 'OR') return want.some((option: any) => matches(row, option));
    const value = row[key];
    if (want === null || typeof want !== 'object') return value === want;
    if ('in' in want) return want.in.includes(value);
    if ('not' in want) return value !== want.not;
    return value ? matches(value, want) : false;
  });
}
const table = (name: string) => ({
  findMany: async ({ where }: any) => tables[name]!.filter((row) => matches(row, where)),
  findFirst: async ({ where }: any) => tables[name]!.find((row) => matches(row, where)) ?? null,
});

const scene = { id: 's1', title: 'School gate', description: 'Max waits.', imageUrl: 'https://cdn/old.png', activeImageAssetId: 'i1', assets: [{ id: 'i1', status: 'READY', assetUrl: 'https://cdn/active.png' }] };

function as(userId: string, isR16 = false) {
  const klass = { id: 'c1', instructorId: 'teacher', course: { ownerId: 'teacher' } };
  const assignment = { id: 'a1', classId: 'c1', title: 'Advert', status: 'PUBLISHED', dueAt: null, allowResubmission: true, class: klass };
  const prisma = {
    ...Object.fromEntries(Object.keys(tables).map((name) => [name, table(name)])),
    analyticsEvent: { create: async () => ({}) },
    notification: { create: async () => ({}) },
    academyClass: { findUnique: async () => klass },
    academyClassMembership: { findFirst: async () => ({ role: 'STUDENT', status: 'ACTIVE' }) },
    academyAssignment: { findUnique: async () => assignment },
    academySubmission: {
      findFirst: async () => submissions.at(-1) ?? null,
      findUnique: async () => ({ ...submissions.at(-1), assignment, project: { id: 'p1', chapters: [], sceneSeeds: [scene] } }),
      create: async ({ data }: any) => { submissions.push({ id: 'sub1', ...data }); return submissions.at(-1); },
      update: async ({ data }: any) => Object.assign(submissions.at(-1), Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined))),
    },
  };
  return academyRouter.createCaller({ prisma, user: { id: userId, role: 'VIEWER' }, isR16 } as never);
}

beforeEach(() => {
  submissions = [];
  tables = {
    video: [
      { id: 'v1', creatorId: 'ada', title: 'My UGC', mp4Url: 'https://cdn/v1.mp4', thumbnailUrl: '', status: 'READY', moderationStatus: 'PENDING', isPublic: false, createdAt: day(1) },
      { id: 'v2', creatorId: 'ada', title: 'Rejected', mp4Url: 'https://cdn/v2.mp4', status: 'READY', moderationStatus: 'REJECTED', createdAt: day(2) },
      { id: 'v3', creatorId: 'bola', title: 'Not hers', mp4Url: 'https://cdn/v3.mp4', status: 'READY', moderationStatus: 'APPROVED', createdAt: day(3) },
    ],
    generationJob: [
      { id: 'g1', userId: 'ada', model: 'VEED_FABRIC', prompt: '', status: 'COMPLETED', outputUrl: 'https://cdn/g1.mp4', videoId: null, createdAt: day(5) },
      { id: 'g2', userId: 'ada', model: 'FLUX', prompt: 'a picture', status: 'COMPLETED', outputUrl: 'https://cdn/g2.png', videoId: null, createdAt: day(6) },
      { id: 'g3', userId: 'ada', model: 'H3_MAX', prompt: 'she waves', status: 'COMPLETED', outputUrl: 'https://cdn/g3.mp4', videoId: 'v1', video: { moderationStatus: 'PENDING' }, createdAt: day(1) },
      { id: 'g4', userId: 'ada', model: 'H3_MAX', prompt: 'still working', status: 'GENERATING', outputUrl: null, videoId: null, createdAt: day(7) },
    ],
    creativeOutput: [{ id: 'f1', format: 'PORTRAIT', status: 'READY', assetUrl: 'https://cdn/f1.mp4', project: { userId: 'ada', title: 'Shea butter' }, createdAt: day(4) }],
    storyVideoExport: [{ id: 'e1', userId: 'ada', status: 'READY', assetUrl: 'https://cdn/e1.mp4', project: { title: 'Max' }, createdAt: day(3) }],
    movieAsset: [{ id: 'm1', status: 'READY', publicUrl: 'https://cdn/m1.mp4', versionNumber: 2, project: { userId: 'ada', title: 'Max' }, createdAt: day(2) }],
    clipEditExport: [
      { id: 'c1', userId: 'ada', status: 'READY', fileRef: 'raiv-private:///c1.mp4', edit: { title: 'Market day' }, createdAt: day(8) },
      { id: 'c2', userId: 'ada', status: 'GENERATING', fileRef: null, edit: { title: 'Unfinished' }, createdAt: day(9) },
      { id: 'c3', userId: 'bola', status: 'READY', fileRef: 'raiv-private:///c3.mp4', edit: { title: 'Not hers' }, createdAt: day(9) },
    ],
  };
});

const handIn = (submittedAssetId?: string | null, userId = 'ada', isR16 = false) => as(userId, isR16).submitAssignment({ assignmentId: 'a1', submittedAssetId, submissionText: 'notes' });

describe('handing in a video', () => {
  it('lists the student’s own finished videos from every tool, newest first', async () => {
    const videos = await as('ada').listStudentVideos();
    expect(videos.map((video) => [video.ref, video.title])).toEqual([
      ['edit:c1', 'Market day'], ['generated:g1', 'Talking avatar'], ['film:f1', 'Shea butter (upright)'], ['story:e1', 'Max'], ['movie:m1', 'Max (movie 2)'], ['upload:v1', 'My UGC'],
    ]);
    expect(await as('ada', true).listStudentVideos()).toEqual([]);
  });

  it('plays a video that is not public for the teacher', async () => {
    await handIn('upload:v1');
    const seen = await as('teacher').getSubmission({ submissionId: 'sub1' });
    expect(seen).toMatchObject({ reviewer: true, video: { title: 'My UGC', url: 'https://cdn/v1.mp4' } });
    await expect(as('bola').getSubmission({ submissionId: 'sub1' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('opens an edited video for the teacher without storing or showing its private reference', async () => {
    await handIn('edit:c1');
    expect(submissions[0].submittedAssetId).toBe('edit:c1');
    const seen = await as('teacher').getSubmission({ submissionId: 'sub1' });
    expect(seen).toMatchObject({ video: { title: 'Market day', url: 'https://signed/c1.mp4' } });
    expect(JSON.stringify(seen)).not.toContain('raiv-private');
  });

  it.each(['edit:c2', 'edit:c3', 'upload:v3', 'upload:v2', 'generated:g4', 'generated:g2', 'constructor:x', 'https://example.com/a.mp4'])('refuses %s', async (ref) => {
    await expect(handIn(ref)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(submissions).toEqual([]);
  });

  it('refuses a video in kids mode', async () => {
    await expect(handIn('upload:v1', 'ada', true)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('keeps playing an AI video published afterwards, and stops if it is rejected or deleted', async () => {
    await handIn('generated:g1');
    const watch = async () => (await as('teacher').getSubmission({ submissionId: 'sub1' })).video;
    const job = tables.generationJob![0];
    Object.assign(job, { videoId: 'v9', video: { moderationStatus: 'PENDING' } });
    expect((await watch())?.url).toBe('https://cdn/g1.mp4');
    job.video.moderationStatus = 'REJECTED';
    expect(await watch()).toBeNull();
    tables.generationJob = [];
    expect(await watch()).toBeNull();
  });

  it('keeps the video on a revision that does not mention it, and removes it when asked', async () => {
    await handIn('film:f1');
    submissions[0].status = 'REVISION_REQUESTED';
    await handIn(undefined);
    expect(submissions[0].submittedAssetId).toBe('film:f1');
    submissions[0].status = 'REVISION_REQUESTED';
    await handIn(null);
    expect(submissions[0].submittedAssetId).toBeNull();
  });

  it('shows the teacher the story with the pictures the student chose', async () => {
    await handIn();
    const { storyPages } = await as('teacher').getSubmission({ submissionId: 'sub1' });
    expect(storyPages).toEqual([{ id: 's1', title: 'School gate', description: 'Max waits.', imageUrl: 'https://cdn/active.png' }]);
  });
});
