/**
 * Raivstream 5.0 — ProductionPlanService.
 *
 * BRIEF + BIBLE → ProductionPlan → Preview. Persists the plan per project
 * (CreativeProductionPlan) so preview survives reload and production consumes a
 * stable plan. Gated by `RAIVSTREAM_5_PREVIEW_ENABLED` for the preview surface;
 * planning itself is deterministic and safe.
 */

import type { PrismaClient } from '@raivstream/database';
import { logStage } from '../stageLog';
import { assertCastApproved } from './identityBlock';
import { isCreativePreviewEnabled, isCreativeProductionEnabled } from '../featureFlags';
import { CreativeError } from '../shared/errors';
import type { CreativeBibleState, CreativeProjectType } from '../shared/types';
import { buildCreativePlan, type CreativeProductionPlanState, type CreativeSourceReference } from './plan';
import { buildLongFilmPlan, type LongFilmPlan } from './longFilm';
import { CREATIVE_NARRATION_FEATURE_KEY, STORY_AUDIO_GENERATION_FEATURE_KEY, deductCredits, refundCredits, resolveFeatureCreditRate } from '../../credits';
import { creditKeys } from '../../credits/idempotencyKeys';
import { generateMusic, geminiApiKey, isLyriaMusicEnabled } from '../../generators/lyriaMusic';
import { applyNarrationUrls, scenesNeedingNarration, synthesizeSpeech } from '../audio/tts';
import { uploadBufferToR2 } from '../../r2';
import { buildPreview, type PreviewState } from './preview';
import { adaptPlanToManifest, type AdapterManifest } from './adapter';
import { buildProductionContext } from './contextAdapter';
import { deriveProductionStages, type ProductionStage, type ProductionStageEntry } from './stages';
import { runCreativeProduction } from './runner';
import { enrichCreativePlan } from './treatmentAdapter';
import { intentService } from '../intent/service';
import { assessIntentReadiness } from '../intent/readiness';

type PlanRow = {
  version: number;
  plan: unknown;
  preview: unknown | null;
};

export interface ProductionSceneStatus {
  sceneId: string;
  title: string;
  status: 'PENDING' | 'GENERATING' | 'READY' | 'FAILED';
  assets: Array<{ id: string; shotId: string | null; kind: string; status: string; assetUrl: string | null; thumbnailUrl: string | null; errorMessage: string | null }>;
}

export interface ProductionStatus {
  status: string;
  expected: number;
  ready: number;
  failed: number;
  generating: number;
  progressPercent: number;
  /** Meaningful creative stage for the UI (never provider/job language). */
  stage: ProductionStage;
  /** Stage checklist the creator actually reads. */
  stages: ProductionStageEntry[];
  totalScenes: number;
  currentSceneIndex: number;
  /** Real progress dimensions — not a fake percentage. */
  images: { ready: number; expected: number };
  videos: { ready: number; expected: number };
  runId: string | null;
  runStatus: string | null;
  scenes: ProductionSceneStatus[];
}

function deriveSceneStatus(assets: Array<{ status: string }>): ProductionSceneStatus['status'] {
  if (assets.length === 0) return 'PENDING';
  if (assets.some((a) => a.status === 'GENERATING')) return 'GENERATING';
  if (assets.some((a) => a.status === 'FAILED')) return 'FAILED';
  if (assets.every((a) => a.status === 'READY')) return 'READY';
  return 'PENDING';
}

/** Canonical source references resolved from the Brief (the same identity
 *  readiness uses). Only refs with a `url` are utilizable by a capability. */
export function sourceReferencesFromBrief(brief: { attachments?: unknown } | null): CreativeSourceReference[] {
  const list = Array.isArray(brief?.attachments) ? (brief?.attachments as Array<Record<string, unknown>>) : [];
  return list.map((entry, index) => ({
    id: typeof entry.id === 'string' ? entry.id : `src-${index}`,
    kind: entry.kind === 'video' ? 'video' : 'image',
    origin: entry.origin === 'studio' || entry.origin === 'project' ? entry.origin : 'upload',
    label: typeof entry.label === 'string' ? entry.label : undefined,
    url: typeof entry.url === 'string' && entry.url ? entry.url : undefined,
  }));
}

/**
 * Discriminated union returned by plan(). The `ok: false` path returns a
 * structured readiness requirement instead of throwing, so the client can
 * surface it as a gate rather than an error.
 */
export type PlanResult =
  | { ok: true; plan: CreativeProductionPlanState; preview: PreviewState }
  | { ok: false; code: 'READINESS_REQUIRED'; need: string; contextType: string; question: string };

/** Scene ids (SCENE_01…) repeat in every film, so a narration charge is identified by film and scene. */
export function narrationChargeId(projectId: string, sceneId: string): string {
  return `${projectId}:${sceneId}`;
}

/** What the optional extras on a long film will charge. `credits` is null when the extra cannot be bought right now. */
export interface LongFilmExtras {
  planned: boolean;
  narration: { scenes: number; credits: number | null; done: boolean };
  music: { credits: number | null; done: boolean };
}

function assertPriceStands(credits: number | null, maxCredits: number | undefined): void {
  if (maxCredits === undefined || credits === null || credits <= maxCredits) return;
  throw new CreativeError('PRICE_CHANGED', `The price is now ${credits} credits, not ${maxCredits}. Nothing was charged. Check the new price and try again.`);
}

export class ProductionPlanService {
  /**
   * Primary readiness gate for plan(). Returns a structured requirement instead
   * of throwing so the client receives a typed gate response, not an error.
   * assertSourceReady() below remains the safety net for edge cases.
   */
  private async checkPlanReadiness(
    prisma: PrismaClient,
    project: { userId: string; brief: { originalIntent?: string | null; refinedIntent?: string | null; attachments?: unknown } | null },
  ): Promise<{ ok: true } | { ok: false; code: 'READINESS_REQUIRED'; need: string; contextType: string; question: string }> {
    const originalIntent = project.brief?.originalIntent ?? '';
    const refinedIntent = project.brief?.refinedIntent ?? '';
    const intentText = [originalIntent, refinedIntent].filter(Boolean).join(' ');
    if (!intentText) return { ok: true };
    let interpretation;
    try {
      interpretation = intentService.interpret(intentText);
    } catch {
      return { ok: true };
    }
    const attachments = Array.isArray(project.brief?.attachments) ? (project.brief!.attachments as Array<{ url?: unknown }>) : [];
    const studioProduct = await prisma.creativeProduct
      .findFirst({ where: { studio: { userId: project.userId } }, select: { id: true } })
      .catch(() => null);
    // Only attachments with a real uploaded URL count as a source asset.
    // String chip labels ({ label, addedAt }) have no url and must not satisfy
    // the source gate — doing so would let the plan be built without a real file.
    const readiness = assessIntentReadiness(intentText, interpretation, {
      hasStudioProduct: Boolean(studioProduct),
      hasSourceAsset: attachments.some((a) => Boolean(a.url)),
    });
    if (readiness.ready) return { ok: true };
    const r = readiness as { ready: false; need: string; contextType: string; question: string };
    return { ok: false, code: 'READINESS_REQUIRED', need: r.need, contextType: r.contextType, question: r.question };
  }

  /**
   * Defensive production-boundary invariant: a source-dependent request (real
   * product/brand/person, or a transform) must never reach production without a
   * source that the generation capability can actually resolve. The renderer
   * must never discover a missing/unsupported/lost source. Readiness normally
   * blocks earlier; this is the safety net. Failures are creator-actionable.
   */
  private async assertSourceReady(
    prisma: PrismaClient,
    project: { userId: string; brief: { originalIntent?: string | null; refinedIntent?: string | null; attachments?: unknown } | null },
  ): Promise<void> {
    // Use the combined intent so a Director instruction that changed the brief's
    // refinedIntent (e.g. "Make this a product ad for my brand") is also checked.
    const originalIntent = project.brief?.originalIntent ?? '';
    const refinedIntent = project.brief?.refinedIntent ?? '';
    const intentText = [originalIntent, refinedIntent].filter(Boolean).join(' ');
    if (!intentText) return;
    let interpretation;
    try {
      interpretation = intentService.interpret(intentText);
    } catch {
      return; // cannot interpret → do not block
    }
    const attachments = Array.isArray(project.brief?.attachments) ? (project.brief?.attachments as Array<{ url?: unknown }>) : [];
    const studioProduct = await prisma.creativeProduct
      .findFirst({ where: { studio: { userId: project.userId } }, select: { id: true } })
      .catch(() => null);
    const signals = { hasStudioProduct: Boolean(studioProduct) };
    const withoutAsset = assessIntentReadiness(intentText, interpretation, { ...signals, hasSourceAsset: false });
    // Only count attachments that have a real uploaded URL — same rule as checkPlanReadiness.
    const withAsset = assessIntentReadiness(intentText, interpretation, { ...signals, hasSourceAsset: attachments.some((a) => Boolean(a.url)) });

    if (withAsset.ready) {
      // If the source is what satisfied readiness, it must be utilizable.
      const hasRealAttachment = attachments.some((a) => Boolean(a.url));
      if (!withoutAsset.ready && hasRealAttachment) {
        const usable = sourceReferencesFromBrief(project.brief).some((ref) => Boolean(ref.url));
        if (!usable) {
          throw new CreativeError('UNSUPPORTED_SOURCE_OPERATION', 'I have your image, but I can’t use this type of source yet. Your image is safe in the project.');
        }
      }
      return;
    }
    // Not ready even with the source → an identity (name) or other need.
    throw new CreativeError('MISSING_SOURCE', (withAsset as { question: string }).question);
  }

  async plan(prisma: PrismaClient, input: { projectId: string; userId: string }): Promise<PlanResult> {
    logStage(input.projectId, 'plan', 'start');
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { brief: true, bible: true, productionPlan: true },
    });
    if (!project) {
      logStage(input.projectId, 'plan', 'fail', { reason: 'project_not_found' });
      throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    }

    // Primary gate: return structured readiness requirement before creating any plan.
    const planReadiness = await this.checkPlanReadiness(prisma, project as never);
    if (!planReadiness.ok) return planReadiness;

    await this.assertSourceReady(prisma, project as never); // safety net

    const bible = project.bible as unknown as CreativeBibleState | null;
    const brief = {
      originalIntent: project.brief?.originalIntent ?? '',
      refinedIntent: project.brief?.refinedIntent ?? undefined,
      objective: project.brief?.objective ?? undefined,
      audience: project.brief?.audience ?? undefined,
      format: project.brief?.format ?? undefined,
      durationSeconds: project.brief?.durationSeconds ?? undefined,
      genre: project.brief?.genre ?? undefined,
      tone: project.brief?.tone ?? undefined,
      theme: project.brief?.theme ?? undefined,
      setting: project.brief?.setting ?? undefined,
    };

    const sourceRefs = sourceReferencesFromBrief(project.brief);
    const sourceImageUrl = sourceRefs.find((r) => Boolean(r.url))?.url;

    // Phase 4: if this project has an approved animatic, seed shot anchor frames.
    const approvedAnimaticId = (project as unknown as { approvedAnimaticId?: string | null }).approvedAnimaticId;
    let animaticSeeds: Array<{ sceneIndex: number; imageUrl: string | null }> | undefined;
    if (approvedAnimaticId) {
      const frames = await prisma.homerAnimaticFrame.findMany({
        where: { animaticId: approvedAnimaticId },
        orderBy: { sceneIndex: 'asc' },
        select: { sceneIndex: true, imageUrl: true },
      });
      if (frames.length > 0) animaticSeeds = frames;
    }

    let basePlan = buildCreativePlan({
      projectType: project.projectType as CreativeProjectType,
      brief,
      bible,
      version: (project.productionPlan?.version ?? 0) + 1,
      context: buildProductionContext({ brief, bible }),
      sourceReferences: sourceRefs,
      animaticSeeds,
    });

    // Re-plan persistence: Director-applied creativeDirection values must survive
    // re-planning. Query CreativeMemory for DIRECTION records to find locked sceneIds,
    // copy those directions from the persisted plan into the basePlan, and tell
    // enrichCreativePlan not to overwrite them (Director > AI treatment).
    let lockedSceneIds: ReadonlySet<string> = new Set();
    if (project.productionPlan) {
      try {
        const directionMemories = await (prisma as unknown as { creativeMemory?: { findMany: (args: unknown) => Promise<Array<{ content: unknown }>> } })
          .creativeMemory?.findMany({ where: { projectId: project.id, kind: 'DIRECTION' }, select: { content: true } }) ?? [];
        const lockedIds = new Set<string>();
        for (const memory of directionMemories) {
          const content = memory.content as { affectedSceneIds?: string[] } | null;
          if (Array.isArray(content?.affectedSceneIds)) {
            for (const sceneId of content.affectedSceneIds) lockedIds.add(sceneId);
          }
        }
        if (lockedIds.size > 0) {
          lockedSceneIds = lockedIds;
          // Copy Director-set directions from the persisted plan into basePlan so they
          // survive the fresh buildCreativePlan() call and reach generation prompts.
          const persistedScenes = (project.productionPlan.plan as unknown as { scenes?: Array<{ sceneId: string; creativeDirection?: string; motionDirection?: string }> })?.scenes ?? [];
          const directorDirections = new Map(
            persistedScenes
              .filter((s) => lockedIds.has(s.sceneId) && s.creativeDirection)
              .map((s) => [s.sceneId, { creativeDirection: s.creativeDirection!, motionDirection: s.motionDirection }]),
          );
          if (directorDirections.size > 0) {
            basePlan = { ...basePlan, scenes: basePlan.scenes.map((scene) => {
              const locked = directorDirections.get(scene.sceneId);
              return locked ? { ...scene, ...locked } : scene;
            }) };
          }
        }
      } catch {
        // Non-fatal: if memory query fails, enrich normally without locked scenes.
      }
    }

    const plan = await enrichCreativePlan(basePlan, brief, bible, sourceImageUrl, undefined, lockedSceneIds);
    const preview = buildPreview(plan, bible);

    if (project.productionPlan) {
      await prisma.creativeProductionPlan.update({
        where: { id: project.productionPlan.id },
        data: { version: plan.version, plan: plan as never, preview: preview as never },
      });
    } else {
      await prisma.creativeProductionPlan.create({
        data: { projectId: project.id, version: plan.version, plan: plan as never, preview: preview as never },
      });
    }

    // Planning owns the transition into PREVIEW so the creator can approve it.
    // (The router previously did this separately; centralizing it keeps the
    // state machine consistent for every caller, including tooling.)
    await prisma.creativeProject.update({ where: { id: project.id }, data: { status: 'PREVIEW' as never } });

    return { ok: true, plan, preview };
  }

  async getPlan(prisma: PrismaClient, input: { projectId: string; userId: string }): Promise<{ plan: CreativeProductionPlanState; preview: PreviewState } | null> {
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { productionPlan: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    const row = project.productionPlan as unknown as PlanRow | null;
    if (!row) return null;
    const plan = row.plan as CreativeProductionPlanState;
    const preview = (row.preview as PreviewState | null) ?? buildPreview(plan, undefined);
    return { plan, preview };
  }

  /** Adapter output for Slice 3 — never exposes providers/prompts to the creator. */
  async adapt(prisma: PrismaClient, input: { projectId: string; userId: string }): Promise<AdapterManifest | null> {
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { productionPlan: true, brief: true, bible: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    if (!project.productionPlan) return null;
    const plan = (project.productionPlan.plan as unknown) as CreativeProductionPlanState;
    return adaptPlanToManifest(plan, { title: project.title, logline: project.brief?.refinedIntent ?? project.brief?.originalIntent });
  }

  isPreviewEnabled(): boolean {
    return isCreativePreviewEnabled();
  }

  isProductionEnabled(): boolean {
    return isCreativeProductionEnabled();
  }

  /**
   * Slice 3 — start production of an APPROVED plan. The only production entry
   * point for the 5.0 semantic layer. Validates approval, moves the project to
   * GENERATING, and runs the (detached, resumable) production runner.
   */
  async produce(
    prisma: PrismaClient,
    input: { projectId: string; userId: string; creditCeiling?: number },
    // The sender is injectable so unit tests need no live pg-boss. The DEFAULT is the real queue: there is no test-only execution
    // path, and no in-process fallback - a missing worker leaves the row queued and health says so (2026-11-17).
    deps: { enqueue?: (job: { projectId: string; runId: string }) => Promise<void> } = {},
  ): Promise<{ started: boolean; reason?: 'already_running'; runId?: string | null }> {
    logStage(input.projectId, 'produce', 'start');
    if (!isCreativeProductionEnabled()) throw new CreativeError('CREATIVE_DISABLED', 'Raivstream 5.0 production is not enabled.');
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      // `bible` is NOT optional here: the cast gate reads the characters from it, and
      // without the include `project.bible` is undefined, the gate sees an empty cast and
      // takes its `no_cast` pass. That was the real cause of NO_REFUSAL - the gate ran,
      // logged `castCharacters=0`, and passed a project with two unapproved characters.
      include: { productionPlan: true, brief: true, bible: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    // The blocking cast gate. POSITION IS THE FIX: it sits immediately after the project
    // fetch and ABOVE every early return below it (assertSourceReady, the plan check, the
    // status / already_running branch). Placed lower, a project stuck in GENERATING took
    // `already_running` and skipped the gate entirely - which is why production did not
    // refuse while the unit test passed. A gate an earlier return can skip is not blocking.
    //
    // The bible comes from the project row - no second query, which is what broke four
    // production stubs the first time this was attempted.
    const castCharacters = (((project as { bible?: { characters?: unknown } | null }).bible?.characters ?? []) as Array<{
      name?: string;
      visualDescription?: string;
    }>)
      .filter((character) => Boolean(character?.name))
      .map((character) => ({ name: character.name as string, visualDescription: character.visualDescription ?? null }));
    try {
      await assertCastApproved(prisma, { projectId: input.projectId, characters: castCharacters });
    } catch (error) {
      logStage(input.projectId, 'produce', 'fail', { reason: (error as Error).message.slice(0, 120) });
      throw new CreativeError('PLAN_NOT_APPROVED', (error as Error).message);
    }

    // Debug stop: reach the gate, then stop BEFORE any generation. Used to prove the
    // refusal on a deployed build without spending credits.
    if (process.env.CREATIVE_PRODUCE_DRY_RUN === '1') {
      logStage(input.projectId, 'produce', 'ok', { dryRun: true, gate: 'passed' });
      return { started: false, reason: 'already_running' };
    }

    await this.assertSourceReady(prisma, project as never);
    if (!project.productionPlan) throw new CreativeError('PLAN_NOT_APPROVED', 'Build and approve a production plan before producing.');
    // The first production requires an approved preview; a refinement after a
    // directive (REVIEW / REFINING / DIRECTING) may regenerate affected scenes.
    const producible = project.status === 'APPROVED' || project.status === 'REVIEW' || project.status === 'REFINING' || project.status === 'DIRECTING';
    if (!producible) {
      if (project.status === 'GENERATING') return { started: false, reason: 'already_running' };
      throw new CreativeError('PLAN_NOT_APPROVED', 'Approve the preview before producing.');
    }

    // Idempotent production operations (Phase 9): never start a second run while
    // one is genuinely active. A stale RUNNING row (dead process) is recovered
    // by `recoverStuckProductions`, not started twice here.
    const runModel = (prisma as unknown as { creativeProductionRun?: { findFirst?: (args: unknown) => Promise<{ id: string; status: string; heartbeatAt: Date } | null>; create?: (args: unknown) => Promise<{ id: string }> } }).creativeProductionRun;
    const activeRun = runModel?.findFirst
      ? await runModel.findFirst({ where: { projectId: project.id, status: 'RUNNING' }, orderBy: { startedAt: 'desc' } }).catch(() => null)
      : null;
    if (activeRun) return { started: false, reason: 'already_running', runId: activeRun.id };

    const plan = project.productionPlan.plan as unknown as CreativeProductionPlanState;
    let runId: string | null = null;
    if (runModel?.create) {
      try {
        const run = await runModel.create({ data: { projectId: project.id, status: 'RUNNING', totalScenes: plan.scenes.length, stage: 'creating_scenes', contextSnapshot: plan.contextSnapshot ?? undefined } });
        runId = run.id;
      } catch {
        runId = null;
      }
    }

    await prisma.creativeProject.update({ where: { id: project.id }, data: { status: 'GENERATING' as never } });
    // The sender: create-then-send, no in-process fallback (2026-11-17).
    //
    // The row above is created RUNNING with stage 'creating_scenes'; this marks it queued and stamps the ceiling on the ROW, because
    // `assertWithinCeiling` reads `creditCeiling` from the row rather than from the job payload, so the job carries identity only.
    // No fallback: with no worker running the row stays stage 'queued' and health reports missing-worker - the honest failure the
    // restart test exercises. A fallback here would run the batch in the web tier again, which is the thing the worker removes.
    if (!runId) throw new CreativeError('RUN_CREATE_FAILED', 'The run could not be recorded, so it was not queued.');
    // The ceiling is per plan (10.1): a long film's plan carries its own cap; everything else keeps the historic 1,000.
    await prisma.creativeProductionRun.update({ where: { id: runId }, data: { creditCeiling: input.creditCeiling ?? 1000, stage: 'queued' } });

    if (deps.enqueue) {
      await deps.enqueue({ projectId: project.id, runId });
    } else {
      const { getBoss } = await import('../../jobs');
      const { CREATIVE_PRODUCTION_QUEUE } = await import('../../creative/jobs/productionWorker');
      const boss = await getBoss();
      await boss.createQueue(CREATIVE_PRODUCTION_QUEUE); // idempotent; never rely on send to create it
      await boss.send(
        CREATIVE_PRODUCTION_QUEUE,
        { projectId: project.id, runId },
        // No job expiry: pg-boss v12's SendOptions has none, and it is not needed - the run row's heartbeat and the worker's sweep
        // are the recovery path, so a dead worker is swept rather than silently expired (the lease clause, applied at the queue).
        { retryLimit: 0, singletonKey: runId }, // a retry is a resume decision, not an automatic repeat
      );
    }

    return { started: true, runId };
  }

  /**
   * Start a long film (10.1 launch, 2026-12-13).
   *
   * The price page is the review: the creator has seen running time, chapters, credits and naira, and pressing Start is their
   * approval — so this persists the long-film plan (chapters included) and moves the project straight to APPROVED instead of
   * the usual PREVIEW step. That is a deliberate exception, not an oversight: preview/approval exists to gate spend on a plan
   * the creator has not seen, and here they have seen exactly what they are buying.
   *
   * Charging stays where it already is: each scene's image and video are deducted atomically as they are generated, and the
   * plan's ceiling becomes the run's ceiling, so a chapter cannot spend beyond the price that was shown.
   */
  async startLongFilm(
    prisma: PrismaClient,
    input: { projectId: string; userId: string; targetSeconds: number },
    deps: { enqueue?: (job: { projectId: string; runId: string }) => Promise<void> } = {},
  ): Promise<{ started: boolean; runId: string | null; reason?: string; film: LongFilmPlan }> {
    if (!isCreativePreviewEnabled()) throw new CreativeError('CREATIVE_DISABLED', 'Raivstream 5.0 preview is not enabled.');
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { brief: true, bible: true, productionPlan: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');

    const brief = {
      originalIntent: project.brief?.originalIntent ?? '',
      refinedIntent: project.brief?.refinedIntent ?? undefined,
      objective: project.brief?.objective ?? undefined,
      audience: project.brief?.audience ?? undefined,
      format: project.brief?.format ?? undefined,
      durationSeconds: project.brief?.durationSeconds ?? undefined,
      genre: project.brief?.genre ?? undefined,
      tone: project.brief?.tone ?? undefined,
      theme: project.brief?.theme ?? undefined,
      setting: project.brief?.setting ?? undefined,
    };
    const bible = project.bible as unknown as CreativeBibleState | null;

    const film = buildLongFilmPlan({
      projectType: project.projectType,
      targetSeconds: input.targetSeconds,
      brief,
      bible,
    });
    if (!film.plan) throw new CreativeError('PLAN_NOT_APPROVED', film.blocked ?? 'The long film could not be planned.');

    const preview = buildPreview(film.plan, bible);
    if (project.productionPlan) {
      await prisma.creativeProductionPlan.update({
        where: { id: project.productionPlan.id },
        data: { version: film.plan.version, plan: film.plan as never, preview: preview as never },
      });
    } else {
      await prisma.creativeProductionPlan.create({
        data: { projectId: project.id, version: film.plan.version, plan: film.plan as never, preview: preview as never },
      });
    }
    await prisma.creativeProject.update({ where: { id: project.id }, data: { status: 'APPROVED' as never } });

    const produced = await this.produce(
      prisma,
      { projectId: input.projectId, userId: input.userId, creditCeiling: film.creditCeiling },
      deps,
    );
    return { started: produced.started, runId: produced.runId ?? null, reason: produced.reason, film };
  }

  /**
   * The price of narration and music for the stored plan, shown before either is bought. Charges are replay-safe, so a scene
   * or track that was already paid for costs nothing again and is left out of the price.
   */
  async longFilmExtras(prisma: PrismaClient, input: { projectId: string; userId: string }): Promise<LongFilmExtras> {
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { productionPlan: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    const plan = project.productionPlan?.plan as unknown as CreativeProductionPlanState | undefined;
    if (!plan) return { planned: false, narration: { scenes: 0, credits: null, done: false }, music: { credits: null, done: false } };

    const pending = scenesNeedingNarration(plan);
    const sceneKeys = pending.map((sceneId) => creditKeys.narration.charge(CREATIVE_NARRATION_FEATURE_KEY, narrationChargeId(input.projectId, sceneId)));
    const musicKey = creditKeys.music.charge(STORY_AUDIO_GENERATION_FEATURE_KEY, input.projectId);
    const [narrationRate, musicRate, paidRows] = await Promise.all([
      resolveFeatureCreditRate(prisma, CREATIVE_NARRATION_FEATURE_KEY),
      resolveFeatureCreditRate(prisma, STORY_AUDIO_GENERATION_FEATURE_KEY),
      prisma.creditTransaction.findMany({
        where: { userId: input.userId, idempotencyKey: { in: [...sceneKeys, musicKey] } },
        select: { idempotencyKey: true },
      }),
    ]);
    const paid = new Set(paidRows.map((row) => row.idempotencyKey));
    const musicAvailable = musicRate.configured && isLyriaMusicEnabled() && Boolean(geminiApiKey());

    return {
      planned: true,
      narration: {
        scenes: pending.length,
        credits: narrationRate.configured ? sceneKeys.filter((key) => !paid.has(key)).length * narrationRate.cost : null,
        done: pending.length === 0 && plan.scenes.some((scene) => Boolean(scene.narrationUrl)),
      },
      music: {
        credits: musicAvailable ? (paid.has(musicKey) ? 0 : musicRate.cost) : null,
        done: Boolean(plan.scoreUrl),
      },
    };
  }

  /**
   * Narrate a long film (10.1 narration, 2026-12-13).
   *
   * The planner writes a `narration` paragraph per scene and the assembler already muxes a per-scene `audioUrl`; this fills
   * the gap between them. Idempotent by design: a scene that already has a `narrationUrl` is skipped, so a second call costs
   * nothing and a retry after a partial failure only voices the scenes that are missing.
   *
   * Scene by scene, not one long track: the assembler fits each clip to its own narration, so a single film-length track
   * would drift away from the picture.
   */
  async narrateLongFilm(
    prisma: PrismaClient,
    /** `maxCredits` is the price the creator was shown; a higher one is refused before anything is charged. */
    input: { projectId: string; userId: string; maxCredits?: number },
    deps: {
      synthesize?: typeof synthesizeSpeech;
      upload?: (buffer: Buffer, key: string, contentType: string) => Promise<string | null>;
      rate?: { configured: boolean; cost: number };
      charge?: (sceneId: string) => Promise<number>;
      refund?: (sceneId: string, amount: number) => Promise<void>;
    } = {},
  ): Promise<{ narrated: number; skipped: number; urls: Record<string, string>; chargedCredits: number }> {
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { productionPlan: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    const row = project.productionPlan as unknown as { id: string; version: number; plan: CreativeProductionPlanState; preview: unknown } | null;
    if (!row) throw new CreativeError('PLAN_NOT_APPROVED', 'Plan the film before narrating it.');

    const plan = row.plan;
    const pending = scenesNeedingNarration(plan);
    const skipped = plan.scenes.length - pending.length;
    if (pending.length === 0) return { narrated: 0, skipped, urls: {}, chargedCredits: 0 };

    // Narration is charged per scene, like every other creative asset, and refunded when a scene cannot be voiced. A missing
    // rate fails closed: free narration was a launch giveaway, not a price, and silently continuing would make the guard
    // invisible to whoever sets the rates.
    const rate = deps.rate ?? (await resolveFeatureCreditRate(prisma, CREATIVE_NARRATION_FEATURE_KEY));
    if (!rate.configured) {
      throw new CreativeError('RATE_MISSING', 'Narration has no active credit rate (creative:narration). Configure it before narrating.');
    }
    if (input.maxCredits !== undefined) {
      assertPriceStands((await this.longFilmExtras(prisma, input)).narration.credits, input.maxCredits);
    }
    const charge =
      deps.charge ??
      ((sceneId: string) =>
        deductCredits(
          prisma,
          input.userId,
          CREATIVE_NARRATION_FEATURE_KEY,
          sceneId,
          `Long-film narration — ${sceneId}`,
          creditKeys.narration.charge(CREATIVE_NARRATION_FEATURE_KEY, narrationChargeId(input.projectId, sceneId)),
          { amountCredits: rate.cost },
        ));
    const refund =
      deps.refund ??
      ((sceneId: string, amount: number) =>
        refundCredits(
          prisma,
          input.userId,
          amount,
          CREATIVE_NARRATION_FEATURE_KEY,
          sceneId,
          `Long-film narration refund — ${sceneId}`,
          creditKeys.narration.refund(CREATIVE_NARRATION_FEATURE_KEY, narrationChargeId(input.projectId, sceneId)),
        ));

    const doSynthesize = deps.synthesize ?? synthesizeSpeech;
    const doUpload = deps.upload ?? uploadBufferToR2;
    const urls: Record<string, string> = {};
    let chargedCredits = 0;
    for (const sceneId of pending) {
      const scene = plan.scenes.find((entry) => entry.sceneId === sceneId);
      const amount = await charge(sceneId);
      chargedCredits += amount;
      try {
        const speech = await doSynthesize({ text: scene?.narration ?? '' });
        const uploaded = await doUpload(speech.audio, `creative/${input.projectId}/narration/${sceneId}.mp3`, speech.contentType);
        if (!uploaded) throw new Error(`Narration for ${sceneId} could not be stored.`);
        urls[sceneId] = uploaded;
      } catch (error) {
        await refund(sceneId, amount).catch((refundError: unknown) => {
          console.warn(`[narration] refund failed for ${sceneId}: ${String((refundError as Error)?.message ?? refundError).slice(0, 120)}`);
        });
        throw error;
      }
      // Persist per scene: a failure at scene 6 must not lose scenes 1–5 (already paid for), and a retry then voices only
      // what is missing instead of buying the film twice.
      await prisma.creativeProductionPlan.update({
        where: { id: row.id },
        data: { plan: applyNarrationUrls(plan, urls) as never },
      });
    }

    return { narrated: pending.length, skipped, urls, chargedCredits };
  }

  /**
   * Score a long film (2026-12-14).
   *
   * One instrumental track for the whole film, generated once, stored once and muxed once by the assembler. Not per scene:
   * a score is a single piece of music, and restarting it every ninety seconds is the sound of a bug.
   *
   * Gated like every other paid provider action — enabled flag, key, and a configured rate — and refunded if generation or
   * storage fails. Idempotent: a film that already has a score returns it without charging again.
   */
  async scoreLongFilm(
    prisma: PrismaClient,
    /** `maxCredits` is the price the creator was shown; a higher one is refused before anything is charged. */
    input: { projectId: string; userId: string; maxCredits?: number },
    deps: {
      generate?: (input: { prompt: string }) => Promise<{ audio: Buffer; mimeType: string }>;
      upload?: (buffer: Buffer, key: string, contentType: string) => Promise<string | null>;
      rate?: { configured: boolean; cost: number };
      charge?: () => Promise<number>;
      refund?: (amount: number) => Promise<void>;
    } = {},
  ): Promise<{ scoreUrl: string | null; chargedCredits: number; skipped: boolean }> {
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { productionPlan: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    const row = project.productionPlan as unknown as { id: string; plan: CreativeProductionPlanState } | null;
    if (!row) throw new CreativeError('PLAN_NOT_APPROVED', 'Plan the film before scoring it.');
    if (row.plan.scoreUrl) return { scoreUrl: row.plan.scoreUrl, chargedCredits: 0, skipped: true };

    if (!isLyriaMusicEnabled() || !geminiApiKey()) {
      throw new CreativeError('CREATIVE_DISABLED', 'Music generation is not enabled on this server (LYRIA_MUSIC_ENABLED + GEMINI_API_KEY).');
    }

    const rate = deps.rate ?? (await resolveFeatureCreditRate(prisma, STORY_AUDIO_GENERATION_FEATURE_KEY));
    if (!rate.configured) {
      throw new CreativeError('RATE_MISSING', 'Music has no active credit rate (story:audio_generation). Configure it before scoring.');
    }
    if (input.maxCredits !== undefined) {
      assertPriceStands((await this.longFilmExtras(prisma, input)).music.credits, input.maxCredits);
    }
    const charge = deps.charge ?? (() => deductCredits(
      prisma,
      input.userId,
      STORY_AUDIO_GENERATION_FEATURE_KEY,
      input.projectId,
      `Long-film score — ${input.projectId}`,
      creditKeys.music.charge(STORY_AUDIO_GENERATION_FEATURE_KEY, input.projectId),
      { amountCredits: rate.cost },
    ));
    const refund = deps.refund ?? ((amount: number) => refundCredits(
      prisma,
      input.userId,
      amount,
      STORY_AUDIO_GENERATION_FEATURE_KEY,
      input.projectId,
      `Long-film score refund — ${input.projectId}`,
      creditKeys.music.refund(STORY_AUDIO_GENERATION_FEATURE_KEY, input.projectId),
    ));

    const chargedCredits = await charge();
    try {
      const generate = deps.generate ?? ((request: { prompt: string }) => generateMusic({ prompt: request.prompt }));
      const upload = deps.upload ?? uploadBufferToR2;
      const generated = await generate({
        prompt: 'Warm cinematic instrumental film score, gentle strings and piano, emotional, no vocals, no drums',
      });
      const scoreUrl = await upload(generated.audio, `creative/${input.projectId}/score.mp3`, generated.mimeType || 'audio/mpeg');
      if (!scoreUrl) throw new Error('The score could not be stored.');
      await prisma.creativeProductionPlan.updateMany({
        where: { projectId: input.projectId },
        data: { plan: { ...row.plan, scoreUrl } as never },
      });
      return { scoreUrl, chargedCredits, skipped: false };
    } catch (error) {
      await refund(chargedCredits).catch((refundError: unknown) => {
        console.warn(`[score] refund failed: ${String((refundError as Error)?.message ?? refundError).slice(0, 120)}`);
      });
      throw error;
    }
  }

  /** Scene-level production progress suitable for the UI (no generation-job detail). */
  async productionStatus(prisma: PrismaClient, input: { projectId: string; userId: string }): Promise<ProductionStatus> {
    const project = await prisma.creativeProject.findFirst({
      where: { id: input.projectId, userId: input.userId },
      include: { productionPlan: true, bible: true },
    });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    const plan = project.productionPlan?.plan as unknown as CreativeProductionPlanState | undefined;
    const bible = project.bible as unknown as CreativeBibleState | null;
    const assets = (await prisma.creativeProducedAsset.findMany({ where: { projectId: project.id }, orderBy: { createdAt: 'asc' } })) as unknown as Array<{ id: string; sceneId: string; shotId: string | null; kind: string; status: string; assetUrl: string | null; thumbnailUrl: string | null; errorMessage: string | null }>;
    const ready = assets.filter((a) => a.status === 'READY').length;
    const failed = assets.filter((a) => a.status === 'FAILED').length;
    const generating = assets.filter((a) => a.status === 'GENERATING' || a.status === 'QUEUED').length;
    const expected = plan ? plan.scenes.length * 2 : 0; // one still + one video per scene
    const scenes: ProductionSceneStatus[] = (plan?.scenes ?? []).map((scene) => {
      const sceneAssets = assets.filter((a) => a.sceneId === scene.sceneId);
      return { sceneId: scene.sceneId, title: scene.title, status: deriveSceneStatus(sceneAssets), assets: sceneAssets };
    });

    const totalScenes = scenes.length;
    const currentSceneIndexRaw = scenes.findIndex((scene) => scene.status !== 'READY');
    const currentSceneIndex = currentSceneIndexRaw < 0 ? Math.max(0, totalScenes - 1) : currentSceneIndexRaw;

    const imagesReady = assets.filter((a) => a.kind === 'IMAGE' && a.status === 'READY').length;
    const videosReady = assets.filter((a) => a.kind === 'VIDEO' && a.status === 'READY').length;
    const hasCharacters = ((bible?.characters ?? []) as unknown[]).length > 0;
    const { stage, stages } = deriveProductionStages({
      projectStatus: project.status,
      hasPlan: Boolean(plan),
      hasBible: Boolean(bible),
      hasCharacters,
      ready,
      failed,
      generating,
      expected,
      currentSceneIndex,
    });

    const runModel = (prisma as unknown as { creativeProductionRun?: { findFirst?: (args: unknown) => Promise<{ id: string; status: string } | null> } }).creativeProductionRun;
    const latestRun = runModel?.findFirst
      ? await runModel.findFirst({ where: { projectId: project.id }, orderBy: { startedAt: 'desc' } }).catch(() => null)
      : null;

    return {
      status: project.status,
      expected,
      ready,
      failed,
      generating,
      progressPercent: expected > 0 ? Math.min(100, Math.round(((ready + failed) / expected) * 100)) : 0,
      stage,
      stages,
      totalScenes,
      currentSceneIndex,
      images: { ready: imagesReady, expected: totalScenes },
      videos: { ready: videosReady, expected: totalScenes },
      runId: latestRun?.id ?? null,
      runStatus: latestRun?.status ?? null,
      scenes,
    };
  }

  async getAssets(prisma: PrismaClient, input: { projectId: string; userId: string }) {
    const project = await prisma.creativeProject.findFirst({ where: { id: input.projectId, userId: input.userId } });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    return prisma.creativeProducedAsset.findMany({ where: { projectId: input.projectId }, orderBy: { createdAt: 'asc' } });
  }
}

export const productionPlanService = new ProductionPlanService();