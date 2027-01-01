import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { protectedProcedure, router } from '../trpc';
import { StoryGuideError, type GuideDeps } from '../lib/homer/storyGuide';
import * as guide from '../lib/homer/storyGuideService';
import { MAX_SUGGESTIONS, STORY_STYLES } from '../lib/homer/storyStyles';
import { assertKidsSafeIdea } from './story';

/** Homer as a story guide (HOMER-1). Open on the kids site, where suggestions stay gentle; series are not available there. */

const deps: GuideDeps = { assertKidsSafe: (text) => assertKidsSafeIdea(text, 'KIDS') };
const target = z.object({ projectId: z.string().optional(), seriesId: z.string().optional() });
const who = (ctx: { user: { id: string }; isR16?: boolean }) => ({ userId: ctx.user.id, isR16: Boolean(ctx.isR16) });

async function answer<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof StoryGuideError) {
      throw new TRPCError({ code: error.code === 'UNAVAILABLE' ? 'PRECONDITION_FAILED' : error.code, message: error.message });
    }
    throw error;
  }
}

export const storyGuideRouter = router({
  state: protectedProcedure.input(target).query(({ ctx, input }) => answer(() => guide.guideState(ctx.prisma, { ...who(ctx), ...input }))),

  suggest: protectedProcedure
    .input(target.extend({
      kind: z.enum(['IDEA', 'FINISH', 'ENDING', 'CLIFFHANGER']),
      styles: z.union([z.enum(['homer', 'none']), z.array(z.enum(STORY_STYLES)).min(1).max(MAX_SUGGESTIONS)]).default('homer'),
      idea: z.string().max(240).optional(),
    }))
    .mutation(({ ctx, input }) => answer(() => guide.suggest(ctx.prisma, { ...who(ctx), ...input }, deps))),

  accept: protectedProcedure
    .input(z.object({ id: z.string(), text: z.string().min(1).max(4000).optional() }))
    .mutation(({ ctx, input }) => answer(() => guide.acceptSuggestion(ctx.prisma, { ...who(ctx), ...input }, deps))),

  reject: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => answer(() => guide.rejectSuggestion(ctx.prisma, { userId: ctx.user.id, id: input.id }))),

  undo: protectedProcedure
    .input(z.object({ id: z.string() }))
    .mutation(({ ctx, input }) => answer(() => guide.undoSuggestion(ctx.prisma, { ...who(ctx), id: input.id }))),

  leaning: protectedProcedure.query(({ ctx }) => guide.getLeaning(ctx.prisma, ctx.user.id)),
  resetLeaning: protectedProcedure.mutation(({ ctx }) => guide.resetLeaning(ctx.prisma, ctx.user.id)),

  addStoryline: protectedProcedure
    .input(z.object({ seriesId: z.string(), storyline: z.string().trim().min(5).max(300) }))
    .mutation(({ ctx, input }) => answer(() => guide.addStoryline(ctx.prisma, { ...who(ctx), ...input }, deps))),
});
