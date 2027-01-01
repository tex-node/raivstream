/**
 * The Cast step in New film (CAST-3).
 *
 * Production refuses to start until every main character has an approved picture. This is where those
 * pictures are made, looked at and approved. A new picture never replaces the approved one until the
 * creator approves it, so trying again cannot change a character by accident.
 */
import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@raivstream/database';
import { creditKeys } from '../../credits/idempotencyKeys';
import { chargeOrThrow, getFeatureCreditCost, MODEL_FEATURE_KEY, refundCredits } from '../../credits';
import { moderatePrompt, moderationRejectMessage } from '../../promptModeration';
import { openPrivateMedia } from '../../privateMedia';
import { isCreativeProductionEnabled } from '../featureFlags';
import { CreativeError } from '../shared/errors';
import { generateStill } from './generationAdapter';
import { castOf, findReferences, type CreativeCharacterRef } from './identityBlock';

const FEATURE_KEY = MODEL_FEATURE_KEY.FLUX2;
/** Generation gives up after three minutes, so a row still "being made" after this was interrupted. */
const INTERRUPTED_AFTER_MS = 10 * 60_000;
const NEGATIVE_PROMPT = 'multiple people, crowd, text, watermark, extra limbs, deformed hands, scene background';
const NOT_MADE = 'This picture could not be made. You have not been charged.';
const MAX_HISTORY = 8;
export const PREVIEW_LINK_SECONDS = 10 * 60;

type BibleCharacter = Record<string, unknown> & { name?: string; visualDescription?: string };

export interface CastPicture {
  id: string;
  url: string;
  approved: boolean;
}

export interface CastMember {
  name: string;
  description: string;
  /**
   * The picture the film will use. `fromElsewhere` means it was approved in another of the creator's stories
   * or films; `fromLibrary` that it was chosen from their cast. `url` is null if a private photo cannot be opened.
   */
  approved: { id: string; url: string | null; fromElsewhere: boolean; fromLibrary: boolean } | null;
  making: boolean;
  error: string | null;
  pictures: CastPicture[];
}

export interface CastState {
  price: number | null;
  ready: boolean;
  /** Locked while the film is being made: swapping a face halfway would split the character in two. */
  locked: boolean;
  members: CastMember[];
  /** Production can follow four pictures at once; anyone after that is drawn from words alone. */
  wordsOnly: string[];
}

/** The planner's stand-in text carries a note to the creator that must not reach the picture model. */
function cleanDescription(value: unknown): string {
  return typeof value === 'string' ? value.replace(/;\s*appearance proposed and pending creator approval\.?/i, '.').trim() : '';
}

export function descriptionOf(properties: unknown): string | null {
  const entry = Array.isArray(properties)
    ? (properties as Array<{ key?: string; values?: unknown[] }>).find((item) => item?.key === 'description')
    : undefined;
  return typeof entry?.values?.[0] === 'string' ? entry.values[0] : null;
}

export async function loadProject(prisma: PrismaClient, projectId: string, userId: string) {
  if (!isCreativeProductionEnabled()) throw new CreativeError('CREATIVE_DISABLED', 'New film production is not available right now.');
  const project = await prisma.creativeProject.findFirst({
    where: { id: projectId, userId },
    select: { id: true, status: true, bible: { select: { id: true, characters: true, visualLanguage: true } } },
  });
  if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
  const characters = (Array.isArray(project.bible?.characters) ? project.bible.characters : []) as BibleCharacter[];
  const style = (project.bible?.visualLanguage as { style?: unknown } | null)?.style;
  return {
    id: project.id,
    status: String(project.status),
    bibleId: project.bible?.id ?? null,
    characters,
    style: typeof style === 'string' && style.trim() ? style.trim() : 'cinematic',
    cast: castOf(characters as CreativeCharacterRef[]),
  };
}

export function memberOf(project: Awaited<ReturnType<typeof loadProject>>, name: string): CreativeCharacterRef {
  const member = project.cast.pictured.find((character) => character.name === name.trim());
  if (!member) throw new CreativeError('CAST_INVALID', 'That character is not in this film\'s cast.');
  return member;
}

/** Give back whatever was charged, then mark the row failed. In that order, so a refund that fails is tried again. */
async function failPicture(prisma: PrismaClient, userId: string, assetId: string, message: string): Promise<void> {
  const charge = await prisma.creditTransaction.findUnique({
    where: { idempotencyKey: creditKeys.castPicture.charge(assetId) },
    select: { amount: true },
  });
  if (charge) {
    await refundCredits(
      prisma, userId, Math.abs(charge.amount), FEATURE_KEY, `cast-picture-${assetId}`,
      'Refund: cast picture not made', creditKeys.castPicture.refund(assetId),
    );
  }
  await prisma.characterReferenceAsset.updateMany({
    where: { id: assetId, status: 'GENERATING' },
    data: { status: 'FAILED', errorMessage: message.slice(0, 500) },
  });
}

/** A restart can interrupt a picture after it was charged. The next look at the cast refunds it. */
export async function refundInterrupted(prisma: PrismaClient, projectId: string, userId: string): Promise<void> {
  const rows = await prisma.characterReferenceAsset.findMany({
    where: { projectId, characterId: null, status: 'GENERATING', createdAt: { lt: new Date(Date.now() - INTERRUPTED_AFTER_MS) } },
    select: { id: true },
  });
  for (const row of rows) {
    await failPicture(prisma, userId, row.id, NOT_MADE).catch((error) => console.error(`[creative.cast] refund pending asset=${row.id}`, error));
  }
}

export async function listCast(prisma: PrismaClient, input: { projectId: string; userId: string }): Promise<CastState> {
  const project = await loadProject(prisma, input.projectId, input.userId);
  const names = project.cast.pictured.map((character) => character.name);
  const wordsOnly = project.cast.wordsOnly.map((character) => character.name);
  const locked = project.status === 'GENERATING';
  if (names.length === 0) return { price: null, ready: true, locked, members: [], wordsOnly };

  await refundInterrupted(prisma, project.id, input.userId);
  const [price, used, rows] = await Promise.all([
    getFeatureCreditCost(prisma, FEATURE_KEY),
    findReferences(prisma, { userId: input.userId, projectId: project.id, names }),
    prisma.characterReferenceAsset.findMany({
      where: { projectId: project.id, characterId: null, castMemberId: null, characterName: { in: names } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, characterName: true, status: true, assetUrl: true, errorMessage: true },
    }),
  ]);

  const members = await Promise.all(project.cast.pictured.map(async (character): Promise<CastMember> => {
    const own = rows.filter((row) => row.characterName === character.name);
    const reference = used.get(character.name);
    const approved = reference?.approved ? reference : null;
    return {
      name: character.name,
      description: cleanDescription(character.visualDescription),
      approved: approved
        ? {
            id: approved.id,
            url: await openPrivateMedia(approved.url, PREVIEW_LINK_SECONDS).catch(() => null),
            fromElsewhere: approved.projectId !== project.id,
            fromLibrary: approved.castMemberId !== null,
          }
        : null,
      making: own.some((row) => row.status === 'GENERATING'),
      error: own[0]?.status === 'FAILED' ? own[0].errorMessage ?? NOT_MADE : null,
      pictures: own
        .flatMap((row) => (row.status === 'READY' && row.assetUrl ? [{ id: row.id, url: row.assetUrl, approved: row.id === approved?.id }] : []))
        .filter((picture, index) => index < MAX_HISTORY || picture.approved),
    };
  }));
  return { price: price > 0 ? price : null, ready: members.every((member) => member.approved), locked, members, wordsOnly };
}

export async function makeCastPicture(
  prisma: PrismaClient,
  input: { projectId: string; userId: string; name: string; description?: string; maxCredits: number },
  deps: { generate?: typeof generateStill; moderate?: typeof moderatePrompt } = {},
): Promise<{ assetId: string; url: string; creditsUsed: number }> {
  const project = await loadProject(prisma, input.projectId, input.userId);
  const { name, visualDescription } = memberOf(project, input.name);
  const description = input.description?.trim() || cleanDescription(visualDescription);
  return drawCastPicture(prisma, { ...input, projectId: project.id, name, description, style: project.style }, deps);
}

/** Draw, charge for and keep one picture. Shared with the cast library, whose `projectId` is `libraryScope`. */
export async function drawCastPicture(
  prisma: PrismaClient,
  input: { projectId: string; userId: string; name: string; description: string; style: string; maxCredits: number },
  deps: { generate?: typeof generateStill; moderate?: typeof moderatePrompt } = {},
): Promise<{ assetId: string; url: string; creditsUsed: number }> {
  const { projectId, name, description } = input;
  const prompt =
    `Character reference portrait of ${name}${description ? `: ${description.replace(/\.$/, '')}` : ''}. ` +
    `One character only, facing the camera, head to waist, plain background, even light. Style: ${input.style}.`;

  // Before any charge: a refused description costs nothing.
  const verdict = await (deps.moderate ?? moderatePrompt)(prompt);
  if (!verdict.allowed) throw new CreativeError('CONTENT_REJECTED', moderationRejectMessage(verdict, 'This description breaks our content guidelines.'));

  const price = await getFeatureCreditCost(prisma, FEATURE_KEY);
  if (price <= 0) throw new CreativeError('RATE_MISSING', 'Cast pictures have no price set yet, so they cannot be made.');
  if (price > input.maxCredits) {
    throw new CreativeError('PRICE_CHANGED', `A cast picture now costs ${price.toLocaleString('en-US')} credits. Check the new price and try again.`);
  }

  await refundInterrupted(prisma, projectId, input.userId);
  const busy = new CreativeError('CAST_BUSY', `A picture of ${name} is already being made.`);
  // Library castings come and go, so counting them would hand out an id that was already used.
  const mine = { projectId, characterId: null, castMemberId: null, characterName: name } satisfies Prisma.CharacterReferenceAssetWhereInput;
  if (await prisma.characterReferenceAsset.findFirst({ where: { ...mine, status: 'GENERATING' }, select: { id: true } })) throw busy;

  // The id counts the attempts, so two clicks at the same moment ask for the same row and only one is made and charged.
  const attempt = (await prisma.characterReferenceAsset.count({ where: mine })) + 1;
  const assetId = `cast_${createHash('sha256').update(JSON.stringify([projectId, name, attempt])).digest('hex').slice(0, 24)}`;
  try {
    await prisma.characterReferenceAsset.create({
      data: {
        id: assetId,
        projectId,
        userId: input.userId,
        characterName: name,
        status: 'GENERATING',
        prompt,
        negativePrompt: NEGATIVE_PROMPT,
        providerModel: 'FLUX2',
        ...(description ? { properties: [{ key: 'description', type: 'text', values: [description] }] } : {}),
      },
    });
  } catch (error) {
    if ((error as { code?: string })?.code === 'P2002') throw busy;
    throw error;
  }

  let charged = false;
  try {
    const creditsUsed = await chargeOrThrow(
      prisma, input.userId, FEATURE_KEY, `cast-picture-${assetId}`, `Cast picture: ${name}`, creditKeys.castPicture.charge(assetId),
    );
    charged = true;
    const media = await (deps.generate ?? generateStill)(
      { kind: 'IMAGE', sceneId: 'cast', prompt, negativePrompt: NEGATIVE_PROMPT, aspectRatio: '3:4' },
      projectId,
      assetId,
    );
    const saved = await prisma.characterReferenceAsset.updateMany({
      where: { id: assetId, status: 'GENERATING' },
      data: { status: 'READY', assetUrl: media.assetUrl, isLatest: true },
    });
    if (saved.count === 0) throw new Error('CAST_PICTURE_ALREADY_SETTLED');
    await prisma.characterReferenceAsset
      .updateMany({ where: { ...mine, id: { not: assetId } }, data: { isLatest: false } })
      .catch(() => undefined);
    return { assetId, url: media.assetUrl, creditsUsed };
  } catch (error) {
    console.error(`[creative.cast] failed project=${projectId} asset=${assetId}`, error);
    const rejected = error instanceof CreativeError && error.code === 'CONTENT_REJECTED';
    const message = rejected ? error.message : NOT_MADE;
    await failPicture(prisma, input.userId, assetId, message).catch((failure) =>
      console.error(`[creative.cast] refund pending asset=${assetId}`, failure),
    );
    // "Not enough credits" and the like come from the charge itself and already read properly.
    if (!charged || rejected) throw error;
    throw new CreativeError('CAST_FAILED', NOT_MADE);
  }
}

/** Approve one picture. The words it was drawn from become the character's description, so scenes match the picture. */
export async function approveCastPicture(
  prisma: PrismaClient,
  input: { projectId: string; userId: string; assetId: string },
): Promise<void> {
  const project = await loadProject(prisma, input.projectId, input.userId);
  if (project.status === 'GENERATING') throw new CreativeError('CAST_BUSY', 'The cast cannot change while the film is being made.');
  const picture = await prisma.characterReferenceAsset.findFirst({
    where: { id: input.assetId, projectId: project.id, characterId: null, castMemberId: null, status: 'READY', assetUrl: { not: null } },
    select: { id: true, characterName: true, properties: true },
  });
  if (!picture?.characterName) throw new CreativeError('CAST_INVALID', 'That picture is not ready to approve.');
  const { name } = memberOf(project, picture.characterName);

  const description = descriptionOf(picture.properties);
  const current = project.characters.find((character) => character.name?.trim() === name);
  const writes: Prisma.PrismaPromise<unknown>[] = [
    removeCasting(prisma, project.id, name),
    prisma.characterReferenceAsset.updateMany({
      where: { projectId: project.id, characterId: null, characterName: name, id: { not: picture.id } },
      data: { approvedAt: null },
    }),
    prisma.characterReferenceAsset.update({ where: { id: picture.id }, data: { approvedAt: new Date() } }),
  ];
  if (project.bibleId && description && description !== current?.visualDescription) {
    writes.push(
      prisma.creativeBible.update({
        where: { id: project.bibleId },
        data: {
          characters: project.characters.map((character) =>
            character === current ? { ...character, visualDescription: description } : character,
          ) as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
      }),
    );
  }
  await prisma.$transaction(writes);
}

/** Take back an approval given in this film. Pictures approved in another story or film are left alone. */
export async function undoCastApproval(
  prisma: PrismaClient,
  input: { projectId: string; userId: string; name: string },
): Promise<void> {
  const project = await loadProject(prisma, input.projectId, input.userId);
  if (project.status === 'GENERATING') throw new CreativeError('CAST_BUSY', 'The cast cannot change while the film is being made.');
  const { name } = memberOf(project, input.name);
  await prisma.$transaction([
    removeCasting(prisma, project.id, name),
    prisma.characterReferenceAsset.updateMany({
      where: { projectId: project.id, characterId: null, characterName: name },
      data: { approvedAt: null },
    }),
  ]);
}

/** Someone cast from the library is either in the role or gone from the project, never left as a spare picture. */
export function removeCasting(prisma: PrismaClient, projectId: string, name: string) {
  return prisma.characterReferenceAsset.deleteMany({
    where: { projectId, characterId: null, castMemberId: { not: null }, characterName: name },
  });
}
