/**
 * "My avatar": a person's own photo, kept to reuse, with a record of what they agreed to.
 *
 * The photo stays in private storage. Deleting an avatar deletes the photo first and the record
 * second, so a storage failure leaves something to try again instead of a hidden file.
 */

import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { creativeProcedure, router } from '../trpc';
import { assertNotFilming, removeMembers } from '../lib/creative/production/castLibrary';
import { CreativeError } from '../lib/creative/shared/errors';
import {
  checkPersonalUpload,
  deleteAllPersonalUploads,
  deletePersonalUpload,
  openPrivateMedia,
  ownsPersonalUpload,
  privateKeyOf,
  PrivateStorageNotConfiguredError,
} from '../lib/privateMedia';

/** Stored with each avatar. Changing these words means people agree again; old records keep the old words. */
export const AVATAR_CONSENT =
  'This is my own photo and I am 18 or older. I agree to Raivstream keeping it privately and using it to make the videos I ask for.';
export const MAX_SAVED_AVATARS = 5;

const PREVIEW_LINK_SECONDS = 10 * 60;
/** A video is made well within this. Older unfinished jobs are stuck and must not block a deletion. */
const IN_USE_MS = 60 * 60 * 1000;

/** The cast members made from one photo, or from any of them. */
const castFrom = (pictureRef?: string) => ({ isRealPerson: true, ...(pictureRef ? { pictureUrl: pictureRef } : {}) });

async function assertNotInUse(ctx: { prisma: any; user: { id: string } }, pictureRef?: string): Promise<void> {
  const active = await ctx.prisma.generationJob.count({
    where: {
      userId: ctx.user.id,
      status: { in: ['QUEUED', 'GENERATING'] },
      updatedAt: { gt: new Date(Date.now() - IN_USE_MS) },
      ...(pictureRef ? { seedImageUrl: pictureRef } : {}),
    },
  });
  if (active > 0) {
    throw new TRPCError({ code: 'CONFLICT', message: 'A video is still being made. Nothing was deleted. Try again when it finishes.' });
  }
  await assertNotFilming(ctx.prisma, ctx.user.id, castFrom(pictureRef)).catch((error) => {
    throw error instanceof CreativeError ? new TRPCError({ code: 'CONFLICT', message: error.message }) : error;
  });
}

function storageError(error: unknown, message: string): TRPCError {
  if (error instanceof PrivateStorageNotConfiguredError) return new TRPCError({ code: 'PRECONDITION_FAILED', message: error.message });
  console.warn('[saved-avatar] storage failed:', error instanceof Error ? error.name : 'unknown');
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message });
}

export const savedAvatarRouter = router({
  list: creativeProcedure.query(async ({ ctx }) => {
    const rows = await ctx.prisma.savedAvatar.findMany({
      where: { userId: ctx.user.id },
      orderBy: { createdAt: 'desc' },
      select: { id: true, pictureRef: true, consentAt: true },
    });
    const avatars = await Promise.all(rows.map(async (row) => ({
      ...row,
      // Without a preview the avatar can still be deleted.
      previewUrl: await openPrivateMedia(row.pictureRef, PREVIEW_LINK_SECONDS).catch(() => null),
    })));
    return { avatars, consentText: AVATAR_CONSENT, max: MAX_SAVED_AVATARS };
  }),

  /** `consentText` is the sentence the person ticked, so a page with old wording is refused, not misrecorded. */
  save: creativeProcedure
    .input(z.object({ pictureRef: z.string().max(500), consentText: z.string().max(1000) }))
    .mutation(async ({ ctx, input }) => {
      if (input.consentText !== AVATAR_CONSENT) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'The consent wording has changed. Refresh the page and read it again.' });
      }
      const isPicture = privateKeyOf(input.pictureRef)?.startsWith('generation-pictures/');
      if (!isPicture || !ownsPersonalUpload(input.pictureRef, ctx.user.id)) {
        throw new TRPCError({ code: 'FORBIDDEN', message: 'Only a photo you uploaded yourself can be saved.' });
      }
      const existing = await ctx.prisma.savedAvatar.findUnique({ where: { pictureRef: input.pictureRef }, select: { id: true } });
      if (existing) return existing;
      if (await ctx.prisma.savedAvatar.count({ where: { userId: ctx.user.id } }) >= MAX_SAVED_AVATARS) {
        throw new TRPCError({ code: 'BAD_REQUEST', message: `You can keep ${MAX_SAVED_AVATARS} photos. Delete one first.` });
      }
      const state = await checkPersonalUpload(input.pictureRef).catch((error) => {
        throw storageError(error, 'The photo could not be checked. Please try again.');
      });
      if (state !== 'ok') {
        throw new TRPCError({ code: 'BAD_REQUEST', message: 'That photo is not available. Please upload it again.' });
      }
      return ctx.prisma.savedAvatar.create({
        data: { userId: ctx.user.id, pictureRef: input.pictureRef, consentText: AVATAR_CONSENT },
        select: { id: true },
      });
    }),

  delete: creativeProcedure
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const avatar = await ctx.prisma.savedAvatar.findFirst({ where: { id: input.id, userId: ctx.user.id }, select: { id: true, pictureRef: true } });
      if (!avatar) throw new TRPCError({ code: 'NOT_FOUND', message: 'That photo is no longer saved.' });
      await assertNotInUse(ctx, avatar.pictureRef);
      await deletePersonalUpload(avatar.pictureRef).catch((error) => {
        throw storageError(error, 'The photo could not be deleted. Please try again.');
      });
      await removeMembers(ctx.prisma, ctx.user.id, castFrom(avatar.pictureRef));
      await ctx.prisma.savedAvatar.deleteMany({ where: { id: avatar.id, userId: ctx.user.id } });
      return { deleted: true };
    }),

  /** Every photo and recording uploaded for Avatar and AI Studio, saved or not. */
  deleteAllUploads: creativeProcedure.mutation(async ({ ctx }) => {
    await assertNotInUse(ctx);
    const deleted = await deleteAllPersonalUploads(ctx.user.id).catch((error) => {
      throw storageError(error, 'Some files may not have been deleted. Please try again.');
    });
    await removeMembers(ctx.prisma, ctx.user.id, castFrom());
    await ctx.prisma.savedAvatar.deleteMany({ where: { userId: ctx.user.id } });
    return { deleted };
  }),
});
