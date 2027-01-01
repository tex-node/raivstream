import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { creativeProcedure, router } from '../../trpc';
import { approveCastPicture, listCast, makeCastPicture, undoCastApproval } from '../../lib/creative/production/cast';
import * as library from '../../lib/creative/production/castLibrary';
import { CreativeError } from '../../lib/creative/shared/errors';

async function run<T>(work: Promise<T>, fallback: string): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    if (error instanceof CreativeError) {
      const code =
        error.code === 'PROJECT_NOT_FOUND' ? 'NOT_FOUND'
        : error.code === 'CREATIVE_DISABLED' ? 'FORBIDDEN'
        : error.code === 'CAST_BUSY' ? 'CONFLICT'
        : error.code === 'RATE_MISSING' || error.code === 'PRICE_CHANGED' ? 'PRECONDITION_FAILED'
        : 'BAD_REQUEST';
      throw new TRPCError({ code, message: error.message });
    }
    console.error('[creative.cast]', error);
    throw new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: fallback });
  }
}

const ok = async (work: Promise<unknown>, fallback: string) => {
  await run(work, fallback);
  return { ok: true };
};

const project = z.object({ projectId: z.string().min(1) });

const person = {
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().min(1).max(1000),
};

/** One account's own people and characters, kept to cast in any film or story. Never offered on the kids site. */
const castLibraryRouter = router({
  list: creativeProcedure.query(({ ctx }) => run(library.listLibrary(ctx.prisma, ctx.user.id), 'Your cast could not be loaded.')),

  saveFromProject: creativeProcedure
    .input(z.object({ assetId: z.string().min(1) }))
    .mutation(({ ctx, input }) => run(library.saveFromProject(ctx.prisma, { ...input, userId: ctx.user.id }), 'That picture could not be saved.')),

  /** `consentText` is the sentence the person ticked, so a page with old wording is refused, not misrecorded. */
  savePerson: creativeProcedure
    .input(z.object({ ...person, savedAvatarId: z.string().min(1), consentText: z.string().max(1000) }))
    .mutation(({ ctx, input }) => run(library.savePerson(ctx.prisma, { ...input, userId: ctx.user.id }), 'You could not be added to your cast.')),

  /** Charges one picture. */
  createPerson: creativeProcedure
    .input(z.object({ ...person, maxCredits: z.number().int().positive() }))
    .mutation(({ ctx, input }) => run(library.createPerson(ctx.prisma, { ...input, userId: ctx.user.id }), 'The picture could not be made.')),

  update: creativeProcedure
    .input(z.object({ ...person, id: z.string().min(1) }))
    .mutation(({ ctx, input }) => ok(library.updateMember(ctx.prisma, { ...input, userId: ctx.user.id }), 'The change could not be saved.')),

  remove: creativeProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(({ ctx, input }) => ok(library.removeMember(ctx.prisma, { ...input, userId: ctx.user.id }), 'That person could not be removed.')),

  castInFilm: creativeProcedure
    .input(project.extend({ name: z.string().trim().min(1).max(200), memberId: z.string().min(1) }))
    .mutation(({ ctx, input }) => ok(library.castInFilm(ctx.prisma, { ...input, userId: ctx.user.id }), 'The role could not be cast.')),

  castInStory: creativeProcedure
    .input(z.object({ characterId: z.string().min(1), memberId: z.string().min(1) }))
    .mutation(({ ctx, input }) => ok(library.castInStory(ctx.prisma, { ...input, userId: ctx.user.id }), 'The role could not be cast.')),
});

/** The Cast step in New film: see, make and approve the pictures production will follow. */
export const creativeCastRouter = router({
  library: castLibraryRouter,

  list: creativeProcedure
    .input(project)
    .query(({ ctx, input }) => run(listCast(ctx.prisma, { ...input, userId: ctx.user.id }), 'The cast could not be loaded.')),

  /** Charges one picture. `maxCredits` is the price the creator was shown; a dearer one is refused. */
  makePicture: creativeProcedure
    .input(project.extend({
      name: z.string().trim().min(1).max(200),
      description: z.string().trim().max(1000).optional(),
      maxCredits: z.number().int().positive(),
    }))
    .mutation(({ ctx, input }) => run(makeCastPicture(ctx.prisma, { ...input, userId: ctx.user.id }), 'The picture could not be made.')),

  approve: creativeProcedure
    .input(project.extend({ assetId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await run(approveCastPicture(ctx.prisma, { ...input, userId: ctx.user.id }), 'The picture could not be approved.');
      return { ok: true };
    }),

  undoApproval: creativeProcedure
    .input(project.extend({ name: z.string().trim().min(1).max(200) }))
    .mutation(async ({ ctx, input }) => {
      await run(undoCastApproval(ctx.prisma, { ...input, userId: ctx.user.id }), 'The approval could not be undone.');
      return { ok: true };
    }),
});
