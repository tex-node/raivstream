import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPersonalUploadKey, openPrivateMedia, ownsPersonalUpload, privateKeyOf, privateRef } from '../privateMedia';
import { copyPersonalUploads, rewritePersonalUrls, type UploadStore } from '../personalUploadMigration';
import { creativeProjectRouter } from '../../routers/creative/project';

beforeEach(() => {
  for (const [name, value] of Object.entries({
    R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test',
    R2_BUCKET_NAME: 'bucket', R2_PRIVATE_BUCKET_NAME: 'private-bucket', R2_PUBLIC_URL: 'https://cdn.test',
  })) vi.stubEnv(name, value);
});
afterEach(() => vi.unstubAllEnvs());

describe('private references', () => {
  it('open as links that expire, while ordinary addresses are left alone', async () => {
    expect(await openPrivateMedia(privateRef('avatar-audio/u1/a.mp3'))).toMatch(/^https:\/\/.*avatar-audio\/u1\/a\.mp3\?.*X-Amz-Expires=7200/);
    expect(await openPrivateMedia('https://example.com/a.mp3')).toBe('https://example.com/a.mp3');
    expect(await openPrivateMedia(undefined)).toBeUndefined();
  });

  it('fail loudly when private storage is missing, so a safety check is never handed a dead link', async () => {
    vi.stubEnv('R2_PRIVATE_BUCKET_NAME', '');
    await expect(openPrivateMedia(privateRef('avatar-audio/u1/a.mp3'))).rejects.toThrow(/not set up/);
  });

  it('belong only to the person whose folder they are in', () => {
    expect(ownsPersonalUpload(privateRef('avatar-audio/u1/a.mp3'), 'u1')).toBe(true);
    expect(ownsPersonalUpload(privateRef('avatar-audio/u12/a.mp3'), 'u1')).toBe(false);
    expect(ownsPersonalUpload(privateRef('avatar-audio/u1/../u2/a.mp3'), 'u1')).toBe(false);
    expect(ownsPersonalUpload('RAIV-PRIVATE:///avatar-audio/u2/a.mp3', 'u1')).toBe(false);
    expect(ownsPersonalUpload('https://example.com/a.mp3', 'u1')).toBe(true);
  });
});

describe('New film pictures', () => {
  const setup = () => {
    const prisma = {
      creativeProject: { findFirst: vi.fn(async () => ({ id: 'p1', userId: 'u1', brief: { attachments: [] } })) },
      creativeBrief: { updateMany: vi.fn(async (_: unknown) => ({ count: 1 })) },
    };
    vi.stubEnv('RAIVSTREAM_5_ENABLED', 'true');
    const caller = creativeProjectRouter.createCaller({ prisma, user: { id: 'u1', role: 'CREATOR' }, isR16: false } as never);
    return { prisma, caller };
  };

  it('go to private storage and are saved as a reference', async () => {
    const { prisma, caller } = setup();
    const { uploadUrl, key } = await caller.requestAttachmentUpload({ projectId: 'p1', fileName: 'me.PNG', contentType: 'image/png' });
    expect(uploadUrl).toContain('private-bucket');
    expect(key).toMatch(/^creative-projects\/p1\/sources\/[\w-]+\.png$/);
    await caller.confirmAttachment({ projectId: 'p1', key, label: 'Me', kind: 'image' });
    expect(JSON.stringify(prisma.creativeBrief.updateMany.mock.calls)).toContain(privateRef(key));
  });

  it("cannot attach a file from somebody else's project or folder", async () => {
    const { prisma, caller } = setup();
    for (const key of ['creative-projects/p2/sources/a.png', 'avatar-audio/u2/a.mp3', 'creative-projects/p1/sources/../../p2/sources/a.png']) {
      await expect(caller.confirmAttachment({ projectId: 'p1', key, label: 'x', kind: 'image' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    }
    expect(prisma.creativeBrief.updateMany).not.toHaveBeenCalled();
  });
});

describe('moving older uploads', () => {
  const personal = 'creative-projects/p1/sources/a.png';
  const makeStore = (copyWorks = true) => {
    const copies = new Map<string, number>();
    const store: UploadStore = {
      listPublic: async () => [{ key: personal, size: 5 }, { key: 'avatar-audio/u1/b.mp3', size: 7 }, { key: 'creative-projects/p1/film.mp4', size: 9 }],
      privateSize: async (key) => copies.get(key) ?? null,
      copyToPrivate: vi.fn(async (key: string) => { if (copyWorks) copies.set(key, key === personal ? 5 : 7); }),
      deletePublic: vi.fn(async () => undefined),
    };
    return store;
  };

  it('changes nothing on a dry run, then copies only personal files', async () => {
    const store = makeStore();
    expect(await copyPersonalUploads(store, false)).toMatchObject({ found: 2, moved: new Set(), failed: [] });
    expect(store.copyToPrivate).not.toHaveBeenCalled();
    expect((await copyPersonalUploads(store, true)).moved).toEqual(new Set([personal, 'avatar-audio/u1/b.mp3']));
    expect(isPersonalUploadKey('creative/p1/scenes/s1/still.png')).toBe(false);
  });

  it('reports a copy that did not arrive instead of counting it as moved', async () => {
    const result = await copyPersonalUploads(makeStore(false), true);
    expect(result.moved.size).toBe(0);
    expect(result.failed).toHaveLength(2);
  });

  it('rewrites only the addresses of files that moved', () => {
    const plan = { refs: [{ url: `https://cdn.test/${personal}` }], still: 'https://cdn.test/creative/p1/still.png', n: 1 };
    expect(rewritePersonalUrls(plan, 'https://cdn.test/', new Set([personal]))).toEqual({ ...plan, refs: [{ url: privateRef(personal) }] });
    expect(privateKeyOf(rewritePersonalUrls(`https://cdn.test/${personal}`, 'https://cdn.test', new Set()))).toBeNull();
  });
});
