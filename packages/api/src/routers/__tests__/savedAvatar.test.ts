import { DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appRouter } from '../../index';
import { privateRef } from '../../lib/privateMedia';
import { AVATAR_CONSENT, MAX_SAVED_AVATARS } from '../savedAvatar';

const MINE = privateRef('generation-pictures/u1/me.jpg');
type Row = { id: string; userId: string; pictureRef: string; consentText: string; consentAt: Date };

/** What is in storage, as "bucket/key". */
let files: Set<string>;
let deleteFails: boolean;
let rows: Row[];
let cast: Array<{ userId: string; pictureUrl: string; isRealPerson: boolean }>;
let filming: boolean;
let activeJobs: Array<{ seedImageUrl: string; updatedAt: Date }>;

const matches = (row: Row, where: Partial<Row>) => Object.entries(where).every(([key, value]) => row[key as keyof Row] === value);

function callerFor(userId = 'u1', isR16 = false) {
  const prisma = {
    savedAvatar: {
      findMany: async ({ where }: any) => rows.filter((row) => matches(row, where)),
      findUnique: async ({ where }: any) => rows.find((row) => matches(row, where)) ?? null,
      findFirst: async ({ where }: any) => rows.find((row) => matches(row, where)) ?? null,
      count: async ({ where }: any) => rows.filter((row) => matches(row, where)).length,
      create: async ({ data }: any) => { const row = { id: `a${rows.length + 1}`, consentAt: new Date(), ...data }; rows.push(row); return row; },
      deleteMany: async ({ where }: any) => { rows = rows.filter((row) => !matches(row, where)); return { count: 1 }; },
    },
    savedCastMember: { deleteMany: async ({ where }: any) => { cast = cast.filter((member) => !Object.entries(where).every(([key, value]) => (member as any)[key] === value)); } },
    characterReferenceAsset: {
      findMany: async ({ where }: any) => cast.filter((member) => Object.entries(where.castMember).every(([key, value]) => (member as any)[key] === value)).map(() => ({ id: 'casting', projectId: 'film' })),
      deleteMany: async () => ({ count: 0 }),
    },
    storyCharacterMemory: { updateMany: async () => ({ count: 0 }) },
    creativeProject: { findFirst: async () => (filming ? { title: 'My film' } : null) },
    $transaction: async (work: any) => Promise.all(work),
    generationJob: {
      count: async ({ where }: any) => activeJobs.filter((job) =>
        job.updatedAt > where.updatedAt.gt && (!where.seedImageUrl || job.seedImageUrl === where.seedImageUrl)).length,
    },
  };
  return appRouter.createCaller({ prisma, userId, user: { id: userId, role: 'CREATOR' }, isR16 } as never).savedAvatar;
}

beforeEach(() => {
  for (const [name, value] of Object.entries({
    R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test',
    R2_BUCKET_NAME: 'public', R2_PRIVATE_BUCKET_NAME: 'private',
  })) vi.stubEnv(name, value);
  files = new Set(['private/generation-pictures/u1/me.jpg']);
  rows = [];
  activeJobs = [];
  cast = [];
  filming = false;
  deleteFails = false;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(S3Client.prototype, 'send').mockImplementation((async (command: any) => {
    const { Bucket, Key, Prefix, ContinuationToken } = command.input;
    if (command instanceof HeadObjectCommand) {
      if (!files.has(`${Bucket}/${Key}`)) throw Object.assign(new Error('gone'), { $metadata: { httpStatusCode: 404 } });
      return { ContentLength: 1000 };
    }
    if (command instanceof DeleteObjectCommand) {
      if (deleteFails) throw new Error('storage down');
      files.delete(`${Bucket}/${Key}`);
      return {};
    }
    if (command instanceof ListObjectsV2Command) {
      // One file a page, so a listing that stops at the first page is caught.
      const found = [...files].filter((file) => file.startsWith(`${Bucket}/${Prefix}`) && file > (ContinuationToken ?? '')).sort();
      return { Contents: found.slice(0, 1).map((file) => ({ Key: file.slice(Bucket.length + 1) })), IsTruncated: found.length > 1, NextContinuationToken: found[0] };
    }
    throw new Error('unexpected storage call');
  }) as never);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

const save = (pictureRef = MINE, consentText = AVATAR_CONSENT) => callerFor().save({ pictureRef, consentText });

describe('My avatar', () => {
  it('takes a deleted photo out of the cast, but not while a film is using it', async () => {
    await save();
    const other = { userId: 'u1', pictureUrl: 'https://cdn/drawn.png', isRealPerson: false };
    cast = [{ userId: 'u1', pictureUrl: MINE, isRealPerson: true }, other];
    filming = true;
    await expect(callerFor().delete({ id: 'a1' })).rejects.toThrow(/being made/);
    await expect(callerFor().deleteAllUploads()).rejects.toThrow(/being made/);
    expect(files.size).toBe(1);

    filming = false;
    await callerFor().delete({ id: 'a1' });
    expect(files.size).toBe(0);
    expect(cast).toEqual([other]);
  });

  it('keeps the photo with the words agreed to, and previews it through a 10-minute link', async () => {
    await save();
    expect(rows[0]).toMatchObject({ userId: 'u1', pictureRef: MINE, consentText: AVATAR_CONSENT });
    const { avatars } = await callerFor().list();
    expect(avatars[0]!.previewUrl).toMatch(/me\.jpg\?.*X-Amz-Expires=600/);
    expect((await callerFor('u2').list()).avatars).toEqual([]);
  });

  it('saves nothing without the current consent sentence', async () => {
    await expect(save(MINE, 'yes')).rejects.toThrow(/wording has changed/);
    expect(rows).toEqual([]);
  });

  it.each([
    ['another person', privateRef('generation-pictures/u2/me.jpg')],
    ['a recording', privateRef('avatar-audio/u1/a.mp3')],
    ['a web address', 'https://example.com/me.jpg'],
  ])('refuses %s', async (_what, ref) => {
    await expect(save(ref)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses a photo that never arrived, keeps one copy, and stops at the limit', async () => {
    await expect(save(privateRef('generation-pictures/u1/missing.jpg'))).rejects.toThrow(/upload it again/);
    await save();
    await save();
    expect(rows).toHaveLength(1);
    for (let n = 2; n <= MAX_SAVED_AVATARS; n++) rows.push({ ...rows[0]!, id: `a${n}`, pictureRef: `${MINE}${n}` });
    files.add('private/generation-pictures/u1/new.jpg');
    await expect(save(privateRef('generation-pictures/u1/new.jpg'))).rejects.toThrow(/Delete one first/);
  });

  it('deletes the photo and the record, and only for its owner', async () => {
    await save();
    await expect(callerFor('u2').delete({ id: 'a1' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(files.size).toBe(1);
    await callerFor().delete({ id: 'a1' });
    expect([files.size, rows.length]).toEqual([0, 0]);
  });

  it('keeps the record when storage fails, so the person can try again', async () => {
    await save();
    deleteFails = true;
    await expect(callerFor().delete({ id: 'a1' })).rejects.toThrow(/could not be deleted/);
    expect(rows).toHaveLength(1);
  });

  it('waits for a video in progress, but not for a stuck one', async () => {
    await save();
    activeJobs = [{ seedImageUrl: MINE, updatedAt: new Date() }];
    await expect(callerFor().delete({ id: 'a1' })).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(callerFor().deleteAllUploads()).rejects.toMatchObject({ code: 'CONFLICT' });
    expect(files.size).toBe(1);
    activeJobs = [{ seedImageUrl: MINE, updatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) }];
    await callerFor().delete({ id: 'a1' });
    expect(files.size).toBe(0);
  });

  it('deletes every photo and recording of this person, in both buckets, and nobody else’s', async () => {
    await save();
    for (const file of [
      'private/generation-pictures/u1/two.jpg', 'private/avatar-audio/u1/voice.mp3', 'public/avatar-audio/u1/old.mp3',
      'private/generation-pictures/u12/me.jpg', 'private/creative-projects/p1/sources/x.png', 'public/videos/u1/film.mp4',
    ]) files.add(file);
    expect(await callerFor().deleteAllUploads()).toEqual({ deleted: 4 });
    expect([...files].sort()).toEqual(['private/creative-projects/p1/sources/x.png', 'private/generation-pictures/u12/me.jpg', 'public/videos/u1/film.mp4']);
    expect(rows).toEqual([]);
  });

  it('is not available in kids mode', async () => {
    await expect(callerFor('u1', true).list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
