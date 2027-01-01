import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { creativeProcedure, router } from '../../trpc';
import { approveCastPicture, listCast, makeCastPicture, undoCastApproval } from '../../lib/creative/production/cast';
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

const project = z.object({ projectId: z.string().min(1) });

/** The Cast step in New film: see, make and approve the pictures production will follow. */
export const creativeCastRouter = router({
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
