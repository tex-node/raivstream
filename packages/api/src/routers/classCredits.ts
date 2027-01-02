import { z } from 'zod';
import { creativeProcedure, router } from '../trpc';
import {
  closePool,
  instructorOverview,
  poolHistory,
  resetUsage,
  setLimits,
  studentView,
  topUpPool,
} from '../lib/classCredits/pool';

/** Far above any real class, and low enough that a slipped finger cannot overflow the column. */
const MAX_CREDITS = 10_000_000;
const classId = z.string().min(1);

/**
 * Class credits (ACAD-1). `creativeProcedure` throughout: signed in, and never from the kids (R16) site.
 * Every instructor action checks, in `pool.ts`, that the caller is the class's own instructor.
 */
export const classCreditsRouter = router({
  overview: creativeProcedure
    .input(z.object({ classId }))
    .query(({ ctx, input }) => instructorOverview(ctx.prisma, { ...input, userId: ctx.user.id })),

  history: creativeProcedure
    .input(z.object({ classId, cursor: z.string().optional(), limit: z.number().int().min(1).max(100).default(20) }))
    .query(({ ctx, input }) => poolHistory(ctx.prisma, { ...input, userId: ctx.user.id })),

  topUp: creativeProcedure
    .input(z.object({
      classId,
      amount: z.number().int().min(1).max(MAX_CREDITS),
      /** Made once per press, so a repeated request cannot move the credits twice. */
      requestId: z.string().min(8).max(100),
    }))
    .mutation(({ ctx, input }) => topUpPool(ctx.prisma, { ...input, userId: ctx.user.id })),

  setLimit: creativeProcedure
    .input(z.object({
      classId,
      students: z.union([z.literal('ALL'), z.array(z.string().min(1)).min(1).max(500)]),
      limit: z.number().int().min(0).max(MAX_CREDITS),
    }))
    .mutation(({ ctx, input }) =>
      setLimits(ctx.prisma, { classId: input.classId, userId: ctx.user.id, studentIds: input.students, limit: input.limit })),

  resetUsage: creativeProcedure
    .input(z.object({ classId, studentId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await resetUsage(ctx.prisma, { ...input, userId: ctx.user.id });
      return { ok: true };
    }),

  close: creativeProcedure
    .input(z.object({ classId }))
    .mutation(({ ctx, input }) => closePool(ctx.prisma, { ...input, userId: ctx.user.id })),

  /** The student's own limit and use in one class. */
  mine: creativeProcedure
    .input(z.object({ classId }))
    .query(({ ctx, input }) => studentView(ctx.prisma, { ...input, userId: ctx.user.id })),
});
