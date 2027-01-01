/**
 * The cast library (CAST-1): people and characters an account keeps, to cast in any film or story.
 *
 * Casting writes an approved CharacterReferenceAsset in the project that points back to the library.
 * Production and Story Playground already follow those rows, so a cast face needs no second path, and
 * "where used" and deletion follow the same link.
 *
 * A real person's photo stays a private reference throughout. It is opened only to show its owner a
 * preview, to check it, and at the moment it is handed to a generator.
 */
import type { Prisma, PrismaClient } from '@raivstream/database';
import { moderateImage } from '../../contentScanner';
import { getFeatureCreditCost, MODEL_FEATURE_KEY } from '../../credits';
import { checkPersonalUpload, openPrivateMedia, privateKeyOf } from '../../privateMedia';
import { moderatePrompt } from '../../promptModeration';
import { isCreativeProductionEnabled } from '../featureFlags';
import { CreativeError } from '../shared/errors';
import { descriptionOf, drawCastPicture, loadProject, memberOf, PREVIEW_LINK_SECONDS, refundInterrupted, removeCasting } from './cast';
import type { generateStill } from './generationAdapter';
import { libraryScope, ownedReferences } from './identityBlock';

/**
 * Agreed to separately from saving the photo: that consent covers talking videos, this one covers new
 * pictures of the person. Changing these words means people agree again; old records keep the old words.
 */
export const CAST_CONSENT =
  'This is my own photo and I am 18 or older. I agree to Raivstream keeping it privately and using it to make new pictures and videos of me, including changed versions (for example different hair, clothes or places), in the films and stories I cast myself in, including later episodes of the same series.';
export const MAX_CAST_MEMBERS = 50;
export const LIBRARY_STYLE = 'photorealistic';

const GONE = 'That person is no longer in your cast.';

export interface LibraryUse {
  projectId: string;
  title: string;
  kind: 'film' | 'story';
  role: string;
}

export interface LibraryMember {
  id: string;
  name: string;
  description: string;
  isRealPerson: boolean;
  /** Null when a private photo cannot be opened right now. */
  previewUrl: string | null;
  usedIn: LibraryUse[];
}

async function ownMember(prisma: PrismaClient, userId: string, id: string) {
  const member = await prisma.savedCastMember.findFirst({ where: { id, userId } });
  if (!member) throw new CreativeError('CAST_INVALID', GONE);
  return member;
}

async function assertAllowed(text: string): Promise<void> {
  const verdict = await moderatePrompt(text);
  if (!verdict.allowed) throw new CreativeError('CONTENT_REJECTED', verdict.reason ?? 'This description breaks our content guidelines.');
}

async function assertRoom(prisma: PrismaClient, userId: string): Promise<void> {
  if (await prisma.savedCastMember.count({ where: { userId } }) >= MAX_CAST_MEMBERS) {
    throw new CreativeError('CAST_INVALID', `Your cast can hold ${MAX_CAST_MEMBERS} people. Remove someone first.`);
  }
}

/** Saving the same picture twice, or two clicks at once, keeps one entry. */
async function keep(
  prisma: PrismaClient,
  data: { userId: string; name: string; description: string; pictureUrl: string; isRealPerson?: boolean; consentText?: string; consentAt?: Date },
): Promise<{ id: string }> {
  return prisma.savedCastMember.upsert({
    where: { userId_pictureUrl: { userId: data.userId, pictureUrl: data.pictureUrl } },
    create: data,
    update: {},
    select: { id: true },
  });
}

export async function listLibrary(prisma: PrismaClient, userId: string) {
  const scope = libraryScope(userId);
  await refundInterrupted(prisma, scope, userId);
  const [rows, price, making] = await Promise.all([
    prisma.savedCastMember.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: {
        castings: { select: { projectId: true, characterId: true, characterName: true, character: { select: { name: true } } } },
      },
    }),
    isCreativeProductionEnabled() ? getFeatureCreditCost(prisma, MODEL_FEATURE_KEY.FLUX2) : 0,
    prisma.characterReferenceAsset.count({ where: { projectId: scope, status: 'GENERATING' } }),
  ]);
  const castings = rows.flatMap((row) => row.castings);
  const idsOf = (story: boolean) => [...new Set(castings.filter((c) => Boolean(c.characterId) === story).map((c) => c.projectId))];
  const [films, stories] = await Promise.all([
    prisma.creativeProject.findMany({ where: { userId, id: { in: idsOf(false) } }, select: { id: true, title: true } }),
    prisma.storyProject.findMany({ where: { userId, id: { in: idsOf(true) } }, select: { id: true, title: true } }),
  ]);
  const titles = new Map([...films, ...stories].map((project) => [project.id, project.title]));

  const members = await Promise.all(rows.map(async (row): Promise<LibraryMember> => ({
    id: row.id,
    name: row.name,
    description: row.description,
    isRealPerson: row.isRealPerson,
    previewUrl: await openPrivateMedia(row.pictureUrl, PREVIEW_LINK_SECONDS).catch(() => null),
    // A casting can outlive its deleted project; that is no longer a use.
    usedIn: row.castings.flatMap((casting) => {
      const title = titles.get(casting.projectId);
      return title === undefined ? [] : [{
        projectId: casting.projectId,
        title,
        kind: casting.characterId ? 'story' as const : 'film' as const,
        role: casting.character?.name ?? casting.characterName ?? row.name,
      }];
    }),
  })));
  return { members, price: price > 0 ? price : null, making: making > 0, consentText: CAST_CONSENT, max: MAX_CAST_MEMBERS };
}

/** Keep a character picture from one of the person's own films or stories. */
export async function saveFromProject(prisma: PrismaClient, input: { userId: string; assetId: string }): Promise<{ id: string }> {
  const picture = await prisma.characterReferenceAsset.findFirst({
    where: {
      id: input.assetId,
      status: 'READY',
      category: 'CHARACTER',
      castMemberId: null,
      assetUrl: { not: null },
      AND: [await ownedReferences(prisma, input.userId)],
    },
    select: { assetUrl: true, characterName: true, properties: true, character: { select: { name: true, visualDescription: true } } },
  });
  const name = picture?.character?.name ?? picture?.characterName;
  // Personal photos come in only through `savePerson`, which records consent.
  if (!picture?.assetUrl || !name || privateKeyOf(picture.assetUrl) !== null) {
    throw new CreativeError('CAST_INVALID', 'That picture cannot be added to your cast.');
  }
  await assertRoom(prisma, input.userId);
  const description = descriptionOf(picture.properties) ?? picture.character?.visualDescription?.trim();
  return keep(prisma, { userId: input.userId, name, description: description || name, pictureUrl: picture.assetUrl });
}

/** Add the person themselves, from a photo they saved under My avatar. */
export async function savePerson(
  prisma: PrismaClient,
  input: { userId: string; savedAvatarId: string; name: string; description: string; consentText: string },
): Promise<{ id: string }> {
  if (input.consentText !== CAST_CONSENT) {
    throw new CreativeError('CAST_INVALID', 'The consent wording has changed. Refresh the page and read it again.');
  }
  const photo = await prisma.savedAvatar.findFirst({ where: { id: input.savedAvatarId, userId: input.userId }, select: { pictureRef: true } });
  if (!photo) throw new CreativeError('CAST_INVALID', 'That photo is no longer saved.');
  await assertRoom(prisma, input.userId);
  await assertAllowed(`${input.name}: ${input.description}`);
  if (await checkPersonalUpload(photo.pictureRef) !== 'ok') {
    throw new CreativeError('CAST_INVALID', 'That photo is not available. Please upload it again.');
  }
  // The check fetches the picture, so it needs a link that opens; a private reference would skip it silently.
  const verdict = await moderateImage({ url: await openPrivateMedia(photo.pictureRef) });
  if (verdict.verdict === 'flagged') throw new CreativeError('CONTENT_REJECTED', 'This photo breaks our content guidelines.');
  return keep(prisma, {
    userId: input.userId,
    name: input.name,
    description: input.description,
    pictureUrl: photo.pictureRef,
    isRealPerson: true,
    consentText: CAST_CONSENT,
    consentAt: new Date(),
  });
}

/** Draw someone who does not exist and keep them. Charges one cast picture. */
export async function createPerson(
  prisma: PrismaClient,
  input: { userId: string; name: string; description: string; maxCredits: number },
  deps: { generate?: typeof generateStill; moderate?: typeof moderatePrompt } = {},
): Promise<{ id: string; creditsUsed: number }> {
  if (!isCreativeProductionEnabled()) throw new CreativeError('CREATIVE_DISABLED', 'New cast pictures are not available right now.');
  await assertRoom(prisma, input.userId);
  const made = await drawCastPicture(prisma, { ...input, projectId: libraryScope(input.userId), style: LIBRARY_STYLE }, deps);
  const { id } = await keep(prisma, { userId: input.userId, name: input.name, description: input.description, pictureUrl: made.url });
  return { id, creditsUsed: made.creditsUsed };
}

export async function updateMember(
  prisma: PrismaClient,
  input: { userId: string; id: string; name: string; description: string },
): Promise<void> {
  await ownMember(prisma, input.userId, input.id);
  await assertAllowed(`${input.name}: ${input.description}`);
  await prisma.savedCastMember.updateMany({
    where: { id: input.id, userId: input.userId },
    data: { name: input.name, description: input.description },
  });
}

/** Changing a face while its film is being made would split the character in two. */
export async function assertNotFilming(prisma: PrismaClient, userId: string, members: Prisma.SavedCastMemberWhereInput): Promise<void> {
  const castings = await prisma.characterReferenceAsset.findMany({
    where: { castMember: { ...members, userId } },
    select: { projectId: true },
  });
  if (castings.length === 0) return;
  const filming = await prisma.creativeProject.findFirst({
    where: { userId, id: { in: castings.map((casting) => casting.projectId) }, status: 'GENERATING' },
    select: { title: true },
  });
  if (filming) throw new CreativeError('CAST_BUSY', `"${filming.title}" is being made with this person. Nothing was removed. Try again when it finishes.`);
}

/** Take people out of the library and out of every role. Finished pictures and films are not touched. */
export async function removeMembers(prisma: PrismaClient, userId: string, members: Prisma.SavedCastMemberWhereInput): Promise<void> {
  const owned = { ...members, userId };
  const castings = await prisma.characterReferenceAsset.findMany({ where: { castMember: owned }, select: { id: true } });
  const ids = castings.map((casting) => casting.id);
  await prisma.$transaction([
    prisma.storyCharacterMemory.updateMany({
      where: { approvedReferenceAssetId: { in: ids } },
      data: { approvedReferenceAssetId: null, approvedAt: null },
    }),
    prisma.characterReferenceAsset.deleteMany({ where: { id: { in: ids } } }),
    // The database also removes any casting made since the list was read.
    prisma.savedCastMember.deleteMany({ where: owned }),
  ]);
}

export async function removeMember(prisma: PrismaClient, input: { userId: string; id: string }): Promise<void> {
  await ownMember(prisma, input.userId, input.id);
  await assertNotFilming(prisma, input.userId, { id: input.id });
  await removeMembers(prisma, input.userId, { id: input.id });
}

const castingData = (member: { id: string; userId: string; pictureUrl: string; description: string }) => ({
  userId: member.userId,
  castMemberId: member.id,
  assetUrl: member.pictureUrl,
  status: 'READY' as const,
  approvedAt: new Date(),
  prompt: member.description,
  providerModel: 'LIBRARY',
});

/** Give a role in a New film to someone from the library. Free: the picture already exists. */
export async function castInFilm(
  prisma: PrismaClient,
  input: { userId: string; projectId: string; name: string; memberId: string },
): Promise<void> {
  const project = await loadProject(prisma, input.projectId, input.userId);
  if (project.status === 'GENERATING') throw new CreativeError('CAST_BUSY', 'The cast cannot change while the film is being made.');
  const { name } = memberOf(project, input.name);
  const member = await ownMember(prisma, input.userId, input.memberId);

  const writes: Prisma.PrismaPromise<unknown>[] = [
    removeCasting(prisma, project.id, name),
    prisma.characterReferenceAsset.updateMany({
      where: { projectId: project.id, characterId: null, characterName: name },
      data: { approvedAt: null },
    }),
    prisma.characterReferenceAsset.create({ data: { ...castingData(member), projectId: project.id, characterName: name } }),
  ];
  if (project.bibleId) {
    // Scenes are drawn from the words and the picture together, so the words must describe the same face.
    writes.push(prisma.creativeBible.update({
      where: { id: project.bibleId },
      data: {
        characters: project.characters.map((character) =>
          character.name?.trim() === name ? { ...character, visualDescription: member.description } : character,
        ) as Prisma.InputJsonValue,
        version: { increment: 1 },
      },
    }));
  }
  await prisma.$transaction(writes);
}

/** Give a Story Playground character the look of someone from the library. */
export async function castInStory(
  prisma: PrismaClient,
  input: { userId: string; characterId: string; memberId: string },
): Promise<void> {
  const character = await prisma.storyCharacterMemory.findFirst({
    where: { id: input.characterId, project: { userId: input.userId } },
    select: { id: true, name: true, projectId: true, lockedIdentityBlock: true, project: { select: { audienceMode: true } } },
  });
  if (!character) throw new CreativeError('PROJECT_NOT_FOUND', 'Character not found.');
  const member = await ownMember(prisma, input.userId, input.memberId);
  if (member.isRealPerson && character.project.audienceMode === 'KIDS') {
    throw new CreativeError('CAST_INVALID', 'Real people cannot be cast in a kids story.');
  }
  if (character.lockedIdentityBlock) {
    throw new CreativeError('CAST_INVALID', `${character.name}'s look is locked. Unlock it first, then choose someone from your cast.`);
  }
  // Made before the transaction's other writes need its id.
  const casting = await prisma.characterReferenceAsset.create({
    data: { ...castingData(member), projectId: character.projectId, characterId: character.id, characterName: character.name },
    select: { id: true },
  });
  await prisma.$transaction([
    prisma.storyCharacterMemory.update({
      where: { id: character.id },
      data: { approvedReferenceAssetId: casting.id, approvedAt: new Date(), visualDescription: member.description },
    }),
    removeStoryCasting(prisma, character.id, casting.id),
  ]);
}

/** Drop a story character's library castings, except the one being kept. */
export function removeStoryCasting(prisma: PrismaClient, characterId: string, keepId?: string) {
  return prisma.characterReferenceAsset.deleteMany({
    where: { characterId, castMemberId: { not: null }, ...(keepId ? { id: { not: keepId } } : {}) },
  });
}

/** A new episode starts with the previous episode's cast. The creator can change it before filming. */
export async function carryCasting(
  prisma: PrismaClient,
  input: { userId: string; seriesId: string; projectId: string; names: string[] },
): Promise<void> {
  const previous = await prisma.creativeProject.findFirst({
    where: { userId: input.userId, seriesId: input.seriesId, id: { not: input.projectId } },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (!previous) return;
  const castings = await prisma.characterReferenceAsset.findMany({
    where: { projectId: previous.id, characterId: null, characterName: { in: input.names }, castMember: { userId: input.userId } },
    select: { characterName: true, castMember: true },
  });
  for (const { characterName, castMember } of castings) {
    if (!characterName || !castMember) continue;
    await castInFilm(prisma, { userId: input.userId, projectId: input.projectId, name: characterName, memberId: castMember.id });
  }
}
