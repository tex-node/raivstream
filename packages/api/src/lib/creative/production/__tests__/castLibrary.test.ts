import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as scanner from '../../../contentScanner';
import { privateRef } from '../../../privateMedia';
import { approveCastPicture, listCast, makeCastPicture, undoCastApproval } from '../cast';
import * as library from '../castLibrary';
import { resolveCreativeReferences } from '../identityBlock';
import { castDatabase, type Row } from './castDatabase';

const PHOTO = privateRef('generation-pictures/owner/me.jpg');
const ME = 'owner';
const moderate = async () => ({ allowed: true }) as never;
const painter = () => {
  let count = 0;
  return vi.fn(async () => ({ assetUrl: `https://cdn/${(count += 1)}.png` }));
};
const ada = (projectId: string) => ({ userId: ME, projectId, name: 'Ada' });
const faces = (db: ReturnType<typeof castDatabase>, projectId: string, userId = ME) =>
  resolveCreativeReferences(db.prisma, userId, [{ name: 'Ada' }], projectId);

async function withMe() {
  const db = castDatabase();
  db.avatars.push({ id: 'avatar', userId: ME, pictureRef: PHOTO });
  const { id } = await library.savePerson(db.prisma, {
    userId: ME, savedAvatarId: 'avatar', name: 'Me', description: 'short grey hair', consentText: library.CAST_CONSENT,
  });
  return { db, id };
}

beforeEach(() => {
  for (const [name, value] of Object.entries({
    RAIVSTREAM_5_ENABLED: 'true', RAIVSTREAM_5_PRODUCTION_ENABLED: 'true', RAIVSTREAM_5_PREVIEW_ENABLED: 'true', OPENAI_API_KEY: '',
    R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test',
    R2_BUCKET_NAME: 'public', R2_PRIVATE_BUCKET_NAME: 'private',
  })) vi.stubEnv(name, value);
  vi.spyOn(S3Client.prototype, 'send').mockImplementation((async (command: unknown) => {
    if (command instanceof HeadObjectCommand) return { ContentLength: 1000 };
    throw new Error('unexpected storage call');
  }) as never);
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('casting from the library', () => {
  it('puts the same face in two films, and no other account can find or use it', async () => {
    const { db, id } = await withMe();
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    await library.castInFilm(db.prisma, { ...ada('sequel'), memberId: id });
    expect(await faces(db, 'film')).toEqual([PHOTO]);
    expect(await faces(db, 'sequel')).toEqual([PHOTO]);
    expect((await library.listLibrary(db.prisma, ME)).members[0]!.usedIn.map((use) => use.title).sort()).toEqual(['The film', 'The sequel']);

    db.projects.push({ ...db.projects[0]!, id: 'theirs', userId: 'stranger' });
    expect((await library.listLibrary(db.prisma, 'stranger')).members).toEqual([]);
    expect(await faces(db, 'theirs', 'stranger')).toEqual([]);
    await expect(library.castInFilm(db.prisma, { userId: 'stranger', projectId: 'theirs', name: 'Ada', memberId: id })).rejects.toThrow(/no longer in your cast/);
    await expect(library.castInFilm(db.prisma, { ...ada('film'), userId: 'stranger', memberId: id })).rejects.toThrow(/not found/);
    await expect(library.removeMember(db.prisma, { userId: 'stranger', id })).rejects.toThrow();
    await expect(library.updateMember(db.prisma, { userId: 'stranger', id, name: 'x', description: 'x' })).rejects.toThrow();
    expect(db.members[0]).toMatchObject({ name: 'Me' });
  });

  it('never carries a cast face into another film because the names match', async () => {
    const { db, id } = await withMe();
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    expect(await faces(db, 'sequel')).toEqual([]);
    expect(await resolveCreativeReferences(db.prisma, ME, [{ name: 'Ada' }])).toEqual([]);
  });

  it('approves the role for free, describes the face in the scenes and shows a link that expires', async () => {
    const { db, id } = await withMe();
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    expect(db.balance.value).toBe(1000);
    expect(db.projects[0]!.bible.characters[0]).toMatchObject({ name: 'Ada', visualDescription: 'short grey hair' });
    const [role] = (await listCast(db.prisma, { projectId: 'film', userId: ME })).members;
    expect(role).toMatchObject({ approved: { fromLibrary: true, fromElsewhere: false }, pictures: [] });
    expect(role!.approved!.url).toMatch(/^https:.*X-Amz-Expires=600/);
  });

  it('leaves no photo behind when the casting is undone or another picture is approved', async () => {
    const { db, id } = await withMe();
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    await undoCastApproval(db.prisma, ada('film'));
    expect(db.refs).toEqual([]);

    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    const made = await makeCastPicture(db.prisma, { ...ada('film'), maxCredits: 80 }, { generate: painter() as never, moderate });
    expect(await faces(db, 'film')).toEqual([PHOTO]);
    await approveCastPicture(db.prisma, { projectId: 'film', userId: ME, assetId: made.assetId });
    expect(await faces(db, 'film')).toEqual([made.url]);
    expect(db.refs).toHaveLength(1);
  });

  it('can still make pictures after casting and undoing', async () => {
    const { db, id } = await withMe();
    const deps = { generate: painter() as never, moderate };
    await makeCastPicture(db.prisma, { ...ada('film'), maxCredits: 80 }, deps);
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    await makeCastPicture(db.prisma, { ...ada('film'), maxCredits: 80 }, deps);
    await undoCastApproval(db.prisma, ada('film'));
    await makeCastPicture(db.prisma, { ...ada('film'), maxCredits: 80 }, deps);
    expect(db.balance.value).toBe(1000 - 3 * 80);
  });

  it('starts the next episode with the last one\'s cast', async () => {
    const { db, id } = await withMe();
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    await library.carryCasting(db.prisma, { userId: ME, seriesId: 'series', projectId: 'sequel', names: ['Ada'] });
    expect(await faces(db, 'sequel')).toEqual([PHOTO]);
  });
});

describe('adding someone', () => {
  it('needs this consent, the person\'s own saved photo, and a photo that passes the check', async () => {
    const db = castDatabase();
    db.avatars.push({ id: 'avatar', userId: ME, pictureRef: PHOTO });
    const add = (over: Row = {}) => library.savePerson(db.prisma, {
      userId: ME, savedAvatarId: 'avatar', name: 'Me', description: 'short grey hair', consentText: library.CAST_CONSENT, ...over,
    });
    await expect(add({ consentText: 'yes' })).rejects.toThrow(/wording has changed/);
    await expect(add({ userId: 'stranger' })).rejects.toThrow(/no longer saved/);
    const scan = vi.spyOn(scanner, 'moderateImage').mockResolvedValue({ verdict: 'flagged' });
    await expect(add()).rejects.toThrow(/guidelines/);
    expect(scan.mock.calls[0]![0].url).toMatch(/^https:/);
    expect(db.members).toEqual([]);

    scan.mockResolvedValue({ verdict: 'allowed' });
    await add();
    await add();
    expect(db.members).toHaveLength(1);
    expect(db.members[0]).toMatchObject({ isRealPerson: true, consentText: library.CAST_CONSENT, pictureUrl: PHOTO });
    expect(db.members[0]!.consentAt).toBeInstanceOf(Date);
  });

  it('keeps a picture from the person\'s own film only, and never a private photo without consent', async () => {
    const { db, id } = await withMe();
    const made = await makeCastPicture(db.prisma, { ...ada('film'), description: 'red coat', maxCredits: 80 }, { generate: painter() as never, moderate });
    await expect(library.saveFromProject(db.prisma, { userId: 'stranger', assetId: made.assetId })).rejects.toThrow();
    await library.saveFromProject(db.prisma, { userId: ME, assetId: made.assetId });
    expect(db.members[1]).toMatchObject({ name: 'Ada', description: 'red coat', pictureUrl: made.url, isRealPerson: false });

    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    const casting = db.refs.find((row) => row.castMemberId === id)!;
    await expect(library.saveFromProject(db.prisma, { userId: ME, assetId: casting.id })).rejects.toThrow();
  });

  it('draws and charges for a new person, who stays out of films until cast', async () => {
    const db = castDatabase();
    const made = await library.createPerson(db.prisma, { userId: ME, name: 'Ada', description: 'a tall baker', maxCredits: 80 }, { generate: painter() as never, moderate });
    expect(made.creditsUsed).toBe(80);
    expect(db.balance.value).toBe(920);
    expect(JSON.stringify(db.refs[0]!.projectId)).not.toContain(ME);
    expect(await faces(db, 'film')).toEqual([]);
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: made.id });
    expect(await faces(db, 'film')).toEqual(['https://cdn/1.png']);
  });

  it('gives the credits back when the new person cannot be drawn', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const db = castDatabase();
    const generate = vi.fn(async () => { throw new Error('down'); });
    await expect(library.createPerson(db.prisma, { userId: ME, name: 'Ada', description: 'x', maxCredits: 80 }, { generate: generate as never, moderate })).rejects.toThrow(/not been charged/);
    expect(db.balance.value).toBe(1000);
    expect(db.members).toEqual([]);
  });
});

describe('removing someone', () => {
  it('empties their roles, and waits for a film being made with them', async () => {
    const { db, id } = await withMe();
    await library.castInFilm(db.prisma, { ...ada('film'), memberId: id });
    db.projects[0]!.status = 'GENERATING';
    await expect(library.removeMember(db.prisma, { userId: ME, id })).rejects.toThrow(/being made/);
    await expect(library.castInFilm(db.prisma, { ...ada('film'), memberId: id })).rejects.toThrow(/cannot change/);
    expect(await faces(db, 'film')).toEqual([PHOTO]);

    db.projects[0]!.status = 'READY';
    await library.removeMember(db.prisma, { userId: ME, id });
    expect(db.members).toEqual([]);
    expect(await faces(db, 'film')).toEqual([]);
  });
});

describe('Story Playground', () => {
  const character = (over: Row = {}) => ({
    id: 'c1', name: 'Ada', projectId: 'story', lockedIdentityBlock: null, approvedReferenceAssetId: null,
    project: { id: 'story', title: 'The story', userId: ME, audienceMode: 'GENERAL' }, ...over,
  });

  it('gives a character the look, and takes it back when the person is removed', async () => {
    const { db, id } = await withMe();
    db.characters.push(character());
    await library.castInStory(db.prisma, { userId: ME, characterId: 'c1', memberId: id });
    await library.castInStory(db.prisma, { userId: ME, characterId: 'c1', memberId: id });
    expect(db.refs).toHaveLength(1);
    expect(db.characters[0]).toMatchObject({ approvedReferenceAssetId: db.refs[0]!.id, visualDescription: 'short grey hair' });
    expect((await library.listLibrary(db.prisma, ME)).members[0]!.usedIn).toEqual([{ projectId: 'story', title: 'The story', kind: 'story', role: 'Ada' }]);

    await library.removeMember(db.prisma, { userId: ME, id });
    expect(db.characters[0]!.approvedReferenceAssetId).toBeNull();
  });

  it('refuses a real person in a kids story, a locked look and another account', async () => {
    const { db, id } = await withMe();
    db.characters.push(
      character({ project: { id: 'kids', title: 'k', userId: ME, audienceMode: 'KIDS' } }),
      character({ id: 'c2', lockedIdentityBlock: 'tall' }),
    );
    const cast = (characterId: string, userId = ME) => library.castInStory(db.prisma, { userId, characterId, memberId: id });
    await expect(cast('c1')).rejects.toThrow(/kids story/);
    await expect(cast('c2')).rejects.toThrow(/locked/);
    await expect(cast('c2', 'stranger')).rejects.toThrow(/not found/);
    expect(db.refs).toEqual([]);
  });
});

it('keeps the approved consent sentence word for word', () => {
  expect(library.CAST_CONSENT).toBe(
    'This is my own photo and I am 18 or older. I agree to Raivstream keeping it privately and using it to make new pictures and videos of me, including changed versions (for example different hair, clothes or places), in the films and stories I cast myself in, including later episodes of the same series.',
  );
});
