import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { creativeProcedure, router } from '../../trpc';
import { productionPlanService } from '../../lib/creative/production/service';
import { recoverStuckProductions } from '../../lib/creative/production/runner';
import { buildLongFilmPlan, LONG_FILM_MAX_SECONDS, LONG_FILM_MIN_SECONDS } from '../../lib/creative/production/longFilm';
import { approveLongFilmScript, editLongFilmScene, getLongFilmScript, writeLongFilmScript } from '../../lib/creative/production/longFilmScriptService';
import { buildRunDiagnostics } from '../../lib/creative/production/diagnostics';
import { isCreativePreviewEnabled, isCreativeProductionEnabled } from '../../lib/creative/featureFlags';
import { CreativeError } from '../../lib/creative/shared/errors';
import { timedCreative } from '../../lib/creative/observability/metrics';

function toTrpcError(error: unknown, fallback: string): TRPCError {
  if (error instanceof CreativeError) {
    const code =
      error.code === 'PROJECT_NOT_FOUND' ? 'NOT_FOUND'
      : error.code === 'CREATIVE_DISABLED' ? 'FORBIDDEN'
      : error.code === 'RATE_MISSING' ? 'PRECONDITION_FAILED'
      : 'BAD_REQUEST';
    return new TRPCError({ code, message: error.message });
  }
  return new TRPCError({ code: 'INTERNAL_SERVER_ERROR', message: fallback });
}

export const creativeProductionRouter = router({
  /** Build (and persist) the production plan + preview from Brief + Bible. */
  plan: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      if (!isCreativePreviewEnabled()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Raivstream 5.0 preview is not enabled.' });
      try {
        // ProductionPlanService.plan persists the plan AND moves the project to
        // PREVIEW (the state transition is owned by the service).
        const result = await timedCreative('plan.build', () => productionPlanService.plan(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id }));
        // { ok: false } must surface as a real error so the client cannot
        // silently ignore a readiness gate failure (e.g. in a try/catch {}).
        if (!result.ok) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: result.question });
        }
        return result;
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw toTrpcError(error, 'Plan building failed.');
      }
    }),

  /**
   * Long-film pre-flight (10.1, 2026-12-13). Plans a film of the requested length in chapters and returns the money before
   * anything is generated: scene count, chapter boundaries, credits and naira, and the per-plan ceiling a run would be
   * held to. Reads the same `buildLongFilmPlan` a charge would read, so the preview cannot drift from the charge.
   */
  longFilmPlan: creativeProcedure
    .input(z.object({ projectId: z.string(), targetSeconds: z.number().int().min(LONG_FILM_MIN_SECONDS - 60).max(LONG_FILM_MAX_SECONDS + 600) }))
    .query(async ({ ctx, input }) => {
      if (!isCreativePreviewEnabled()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Raivstream 5.0 preview is not enabled.' });
      const project = await ctx.prisma.creativeProject.findFirst({
        where: { id: input.projectId, userId: ctx.user.id },
        select: { projectType: true, brief: true, bible: true },
      });
      if (!project) throw new TRPCError({ code: 'NOT_FOUND', message: 'Creative project not found.' });

      const result = buildLongFilmPlan({
        projectType: project.projectType,
        targetSeconds: input.targetSeconds,
        brief: project.brief as never,
        bible: project.bible as never,
      });
      if (result.blocked) throw new TRPCError({ code: 'BAD_REQUEST', message: result.blocked });

      return {
        targetSeconds: result.targetSeconds,
        sceneCount: result.sceneCount,
        totalRuntimeSeconds: result.totalRuntimeSeconds,
        chapters: result.chapters,
        estimatedCredits: result.estimatedCredits,
        estimatedNaira: result.estimatedNaira,
        creditCeiling: result.creditCeiling,
        notes: result.notes,
      };
    }),

  /** The film's script, with the price of making exactly that script. Null until one is written. */
  longFilmScript: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      try {
        return await getLongFilmScript(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'The script could not be opened.');
      }
    }),

  /** Write a script, or replace it with a new one. Free, and it never changes a film that is already being made. */
  writeLongFilmScript: creativeProcedure
    .input(z.object({
      projectId: z.string(),
      targetSeconds: z.number().int().min(LONG_FILM_MIN_SECONDS).max(LONG_FILM_MAX_SECONDS),
      note: z.string().trim().max(500).optional(),
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await writeLongFilmScript(ctx.prisma, { ...input, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'The script could not be written. Nothing was charged.');
      }
    }),

  editLongFilmScene: creativeProcedure
    .input(z.object({
      projectId: z.string(),
      version: z.number().int().positive(),
      sceneIndex: z.number().int().min(0),
      title: z.string().max(90),
      happens: z.string().max(600),
      narration: z.string().max(260),
    }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await editLongFilmScene(ctx.prisma, { ...input, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'The scene could not be saved.');
      }
    }),

  approveLongFilmScript: creativeProcedure
    .input(z.object({ projectId: z.string(), version: z.number().int().positive(), credits: z.number().int().min(0) }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await approveLongFilmScript(ctx.prisma, { ...input, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'The script could not be approved.');
      }
    }),

  /** Start making the approved script. Refused unless this exact version was approved at this price or higher. */
  startLongFilm: creativeProcedure
    .input(z.object({ projectId: z.string(), scriptVersion: z.number().int().positive() }))
    .mutation(async ({ ctx, input }) => {
      try {
        const result = await productionPlanService.startLongFilm(ctx.prisma, {
          projectId: input.projectId,
          userId: ctx.user.id,
          scriptVersion: input.scriptVersion,
        });
        return {
          started: result.started,
          runId: result.runId,
          reason: result.reason ?? null,
          sceneCount: result.film.sceneCount,
          chapters: result.film.chapters,
          estimatedCredits: result.film.estimatedCredits,
          estimatedNaira: result.film.estimatedNaira,
          creditCeiling: result.film.creditCeiling,
        };
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw toTrpcError(error, 'The long film could not start.');
      }
    }),

  /**
   * Narrate a long film (10.1). Synthesizes each scene's narration paragraph once, stores the audio and records the URL in
   * the plan so the assembler muxes it. Idempotent: scenes that already have narration are skipped.
   */
  narrateLongFilm: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await productionPlanService.narrateLongFilm(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw toTrpcError(error, 'Narration could not be generated.');
      }
    }),

  /**
   * Score a long film (2026-12-14): one instrumental track, charged once, muxed under the film at assembly.
   */
  scoreLongFilm: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await productionPlanService.scoreLongFilm(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id });
      } catch (error) {
        if (error instanceof TRPCError) throw error;
        throw toTrpcError(error, 'The score could not be generated.');
      }
    }),

  /** Read the stored plan + preview. */
  getPlan: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      if (!isCreativePreviewEnabled()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Raivstream 5.0 preview is not enabled.' });
      try {
        return await productionPlanService.getPlan(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'Plan not found.');
      }
    }),

  /** Adapter output (internal seam for Slice 3 — not shown to creators). */
  adapt: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      if (!isCreativePreviewEnabled()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Raivstream 5.0 preview is not enabled.' });
      try {
        return await productionPlanService.adapt(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'Plan adaptation failed.');
      }
    }),

  /** Slice 3 — start production of an approved plan ("Produce"). */
  produce: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      try {
        return await timedCreative('production.produce', () => productionPlanService.produce(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id }));
      } catch (error) {
        throw toTrpcError(error, 'Production could not start.');
      }
    }),

  /** Scene-level production progress (polled by the UI). */
  productionStatus: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      if (!isCreativeProductionEnabled()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Raivstream 5.0 production is not enabled.' });
      try {
        return await timedCreative('production.status', () => productionPlanService.productionStatus(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id }));
      } catch (error) {
        throw toTrpcError(error, 'Production status unavailable.');
      }
    }),

  /** Produced assets for a project. */
  getAssets: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      if (!isCreativeProductionEnabled()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Raivstream 5.0 production is not enabled.' });
      try {
        return await productionPlanService.getAssets(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'Assets unavailable.');
      }
    }),

  /** Reliability hardening: resume any stuck production run for this user's projects. */
  recover: creativeProcedure
    .mutation(async ({ ctx }) => {
      if (!isCreativeProductionEnabled()) throw new TRPCError({ code: 'FORBIDDEN', message: 'Raivstream 5.0 production is not enabled.' });
      try {
        const result = await recoverStuckProductions(ctx.prisma, undefined, { userId: ctx.user.id });
        return { recovered: result.recovered, alreadyActive: result.alreadyActive, stale: result.stale };
      } catch (error) {
        throw toTrpcError(error, 'Recovery failed.');
      }
    }),

  /** Diagnose a production run + provenance chain without raw provider internals. */
  diagnostics: creativeProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ ctx, input }) => {
      try {
        return await buildRunDiagnostics(ctx.prisma, { projectId: input.projectId, userId: ctx.user.id });
      } catch (error) {
        throw toTrpcError(error, 'Diagnostics unavailable.');
      }
    }),
});