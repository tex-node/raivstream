/**
 * Raivstream 5.0 — OutputService (Slice 5B).
 *
 * APPROVED VERSION → OUTPUT (16:9 / 9:16 / 1:1 / duration variants). Outputs
 * are derivatives of a version with provenance back to the source; the original
 * creative is never modified. Only versions with an APPROVED CREATIVE approval
 * can produce outputs. Rendering runs detached and marks READY/FAILED.
 */

import type { PrismaClient } from '@raivstream/database';
import { commercialPublishBlock } from '../../commerce/commercialContract';
import { commercialGraphicGateEnabled, commercialGraphicVerdict } from './graphicPlan';
import { logStage } from '../stageLog';
import { isCreativeOutputEnabled } from '../featureFlags';
import { CreativeError } from '../shared/errors';
import { approvalService } from '../approval/service';
import { ASSEMBLY_STALE_MS } from '../jobs/productionWorker';
import type { CreativeProductionPlanState } from '../production/plan';
import { deriveOutput, type OutputDerivation, type OutputFormat } from './derivation';
import { renderOutputDerivative, type OutputRenderDeps, type RenderScene } from './render';
import { renderChapteredDerivative, scoreMuxer, shouldChapterScenes, type ChapteredRenderDeps } from './chapteredRender';
import { groupIntoChapters, type LongFilmChapter } from '../production/longFilm';

export interface OutputState {
  id: string;
  projectId: string;
  versionId: string;
  versionNumber: number;
  format: OutputFormat;
  durationSeconds: number | null;
  status: string;
  assetUrl: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

export class OutputService {
  /** Derive a new output derivative (validated against an APPROVED version). */
  async derive(
    prisma: PrismaClient,
    input: { projectId: string; versionId: string; format: OutputFormat; durationSeconds?: number | null },
  ): Promise<{ output: OutputState; derivation: OutputDerivation }> {
    if (!isCreativeOutputEnabled()) throw new CreativeError('CREATIVE_DISABLED', 'Raivstream 5.0 outputs are not enabled.');
    const version = await prisma.creativeVersion.findFirst({ where: { id: input.versionId, projectId: input.projectId } });
    if (!version) throw new CreativeError('PROJECT_NOT_FOUND', 'Version not found.');
    if (!(await approvalService.isApproved(prisma, { projectId: input.projectId, versionId: input.versionId, kind: 'CREATIVE' }))) {
      throw new CreativeError('PLAN_NOT_APPROVED', 'Approve this version before creating outputs.');
    }
    const snapshot = version.snapshot as unknown as { plan?: CreativeProductionPlanState };
    // Provenance validation: a version without a plan cannot be derived from.
    if (!snapshot.plan) throw new CreativeError('PLAN_NOT_APPROVED', 'This version has no plan to derive from.');
    const totalRuntime = snapshot.plan.totalRuntimeSeconds ?? 30;
    const derivation = deriveOutput(input.format, input.durationSeconds ?? null, totalRuntime);

    const row = await prisma.creativeOutput.create({
      data: {
        projectId: input.projectId,
        versionId: input.versionId,
        format: input.format as never,
        durationSeconds: input.durationSeconds ?? null,
        status: 'PENDING',
      },
    });
    const output = await this.serialize(prisma, row.id);
    return { output, derivation };
  }

  /** Render a pending output (detached) from the version's produced scene media. */
  async render(
    prisma: PrismaClient,
    input: { projectId: string; outputId: string },
    deps: OutputRenderDeps = {},
  ): Promise<OutputState> {
    const row = await prisma.creativeOutput.findFirst({ where: { id: input.outputId, projectId: input.projectId } });
    if (!row) throw new CreativeError('PROJECT_NOT_FOUND', 'Output not found.');
    // Provenance validation: an output may only render while its source version
    // is still approved (a material Direct invalidates it).
    if (!(await approvalService.isApproved(prisma, { projectId: input.projectId, versionId: row.versionId, kind: 'CREATIVE' }))) {
      await prisma.creativeOutput.update({ where: { id: row.id }, data: { status: 'FAILED' as never, errorMessage: 'The source version is no longer approved. Re-approve it before rendering.' } });
      return this.serialize(prisma, row.id);
    }
    await prisma.creativeOutput.update({ where: { id: row.id }, data: { status: 'GENERATING' as never } });

    try {
      const version = await prisma.creativeVersion.findUnique({ where: { id: row.versionId } });
      const snapshot = version?.snapshot as unknown as { plan?: CreativeProductionPlanState } | null;
      const plan = snapshot?.plan;
      const produced = await prisma.creativeProducedAsset.findMany({
        where: { projectId: input.projectId, status: 'READY' },
        orderBy: { createdAt: 'asc' },
      });
      const byScene = new Map<string, { videoUrl?: string | null; stillUrl?: string | null }>();
      for (const asset of produced) {
        const entry = byScene.get(asset.sceneId) ?? {};
        if (asset.kind === 'VIDEO' && asset.assetUrl) entry.videoUrl = asset.assetUrl;
        if (asset.kind === 'IMAGE' && asset.assetUrl) entry.stillUrl = asset.assetUrl;
        byScene.set(asset.sceneId, entry);
      }
      const sound = await this.filmSound(prisma, input.projectId, plan);
      const scenes: RenderScene[] = (plan?.scenes ?? [])
        .map((scene) => ({ sceneId: scene.sceneId, ...(byScene.get(scene.sceneId) ?? {}), audioUrl: sound.narration.get(scene.sceneId) ?? null }))
        .filter((scene) => scene.videoUrl || scene.stillUrl);

      const derivation = deriveOutput(row.format as OutputFormat, row.durationSeconds, plan?.totalRuntimeSeconds ?? 30);
      const creatorHandle = await this.ownerHandle(prisma, input.projectId);
      // A long narrated film is rendered in chapters, like the main film: one pass over all of it would hit the length limit.
      const kept = new Set(scenes.map((scene) => scene.sceneId));
      const chapters = plan && sound.narration.size > 0 && shouldChapterScenes(scenes.length)
        ? (plan.chapters ?? groupIntoChapters(plan.scenes))
          .map((chapter) => ({ ...chapter, sceneIds: chapter.sceneIds.filter((id) => kept.has(id)) }))
          .filter((chapter) => chapter.sceneIds.length > 0)
        : null;
      const rendered = await this.renderWithSound(
        { scenes, chapters, musicUrl: sound.musicUrl, derivation, r2Prefix: `creative/${input.projectId}/outputs/${row.id}`, projectId: input.projectId, creatorHandle },
        {},
        deps,
      );
      await prisma.creativeOutput.update({
        where: { id: row.id },
        data: {
          status: 'READY' as never,
          assetUrl: rendered.assetUrl,
          thumbnailUrl: null,
          errorMessage: null,
          // MEASURED, not declared. The renderer probes the file it produced; writing
          // that value is what stops the row and the artefact disagreeing (the
          // declaredDurationSeconds lesson, now in the creative layer).
          durationSeconds: rendered.durationSeconds ?? null,
        },
      });
      console.info(
        `[creative.stage] project=${input.projectId} stage=output status=ok format=${row.format} output=${row.id} measured=${rendered.durationSeconds ?? 'null'}`,
      );
    } catch (error) {
      await prisma.creativeOutput.update({
        where: { id: row.id },
        data: { status: 'FAILED' as never, errorMessage: (error as Error).message.slice(0, 500) },
      });
      // The failure path logs too. A gate that only fires on success cannot tell
      // "the output never ran" from "the output failed" - which is how the previous
      // run produced no stage=output line at all.
      logStage(input.projectId, 'output', 'fail', {
        format: row.format,
        reason: (error as Error).message.slice(0, 120),
      });
    }
    return this.serialize(prisma, row.id);
  }

  /**
   * Auto-assemble the final film after production completes.
   *
   * Authorization: production completion (all scene VIDEOs READY) — NOT a
   * creator CREATIVE approval. This path deliberately bypasses derive() and
   * render(), which both require a CREATIVE approval. Auto-assembly does not
   * create a CREATIVE approval because that record semantically means "creator
   * explicitly approved this creative version," which did not happen here.
   *
   * A CreativeVersion is still created (or reused) to satisfy the non-nullable
   * versionId FK on creativeOutput, and to carry the plan snapshot as provenance.
   * No creativeApproval row is written. The output row is created directly in
   * GENERATING state and transitions to READY/FAILED inline.
   *
   * Returns blocked=true if any required scene VIDEO is not READY — assembly
   * cannot produce a complete film from partial inputs.
   *
   * No-op if RAIVSTREAM_5_OUTPUT_ENABLED is not set.
   */
  /**
   * Assemble a project's output from its stored plan (2026-11-18).
   *
   * The assembly queue's handler calls this; the runner no longer awaits assembly, so the production slot is released
   * when the run row is terminal rather than when FFmpeg finishes. The plan is loaded here instead of being carried in
   * the job payload: the payload stays identity, the same rule the production sender follows.
   */
  async assembleProject(
    prisma: PrismaClient,
    projectId: string,
  ): Promise<{ assembled: boolean; blocked: boolean; blockedScenes: string[]; outputId?: string }> {
    // One assembly per project at a time (2026-11-18). `singletonKey` on the send was not enough: pg-boss accepts a second
    // job while the first is ACTIVE, and the live test produced two concurrent renders of one project (two GENERATING
    // output rows). The database is the only truth two workers share, so the guard lives here.
    // Bounded by the same constant the worker's sweep uses: past it the row is stale, not in flight.
    const inFlight = await prisma.creativeOutput.findFirst({
      where: {
        projectId,
        status: 'GENERATING' as never,
        createdAt: { gt: new Date(Date.now() - ASSEMBLY_STALE_MS) },
      },
      select: { id: true },
    });
    if (inFlight) {
      console.info(`[creative.assemble] skipped project=${projectId}: assembly ${inFlight.id} is already in flight`);
      return { assembled: false, blocked: true, blockedScenes: [] };
    }

    const project = await prisma.creativeProject.findUnique({
      where: { id: projectId },
      include: { productionPlan: true },
    });
    const plan = project?.productionPlan?.plan as unknown as CreativeProductionPlanState | undefined;
    if (!project || !plan) return { assembled: false, blocked: true, blockedScenes: [] };
    return this.autoAssemble(prisma, { projectId, plan });
  }

  async autoAssemble(
    prisma: PrismaClient,
    input: { projectId: string; plan: CreativeProductionPlanState },
    deps: OutputRenderDeps = {},
  ): Promise<{ assembled: boolean; blocked: boolean; blockedScenes: string[]; outputId?: string }> {
    if (!isCreativeOutputEnabled()) return { assembled: false, blocked: false, blockedScenes: [] };

    // All scene VIDEO assets must be READY — block assembly if any are missing or failed.
    const sceneIds = input.plan.scenes.map((s) => s.sceneId);
    const videoAssets = await prisma.creativeProducedAsset.findMany({
      where: { projectId: input.projectId, kind: 'VIDEO' },
    });
    const bySceneId = new Map(videoAssets.map((a) => [a.sceneId, a]));
    const blockedScenes = sceneIds.filter((id) => {
      const asset = bySceneId.get(id);
      return !asset || asset.status !== 'READY';
    });
    if (blockedScenes.length > 0) {
      return { assembled: false, blocked: true, blockedScenes };
    }

    // Find or create a CreativeVersion to satisfy the non-nullable versionId FK.
    // The version carries the plan snapshot as assembly provenance.
    // No CREATIVE approval is created — assembly authorization is production
    // completion, not a creator version approval.
    let version = await prisma.creativeVersion.findFirst({
      where: { projectId: input.projectId },
      orderBy: { versionNumber: 'desc' },
    });
    if (!version) {
      version = await prisma.creativeVersion.create({
        data: {
          projectId: input.projectId,
          versionNumber: 1,
          snapshot: { plan: input.plan } as never,
        },
      });
    }

    // Create the output row directly in GENERATING state — bypasses derive()'s
    // CREATIVE approval check.
    const row = await prisma.creativeOutput.create({
      data: {
        projectId: input.projectId,
        versionId: version.id,
        format: 'PORTRAIT' as never,
        status: 'GENERATING' as never,
      },
    });

    try {
      // Build scene manifest in plan order — plan.scenes is the canonical ordering.
      const produced = await prisma.creativeProducedAsset.findMany({
        where: { projectId: input.projectId, status: 'READY' },
        orderBy: { createdAt: 'asc' },
      });
      const byScene = new Map<string, { videoUrl?: string | null; stillUrl?: string | null }>();
      for (const asset of produced) {
        const entry = byScene.get(asset.sceneId) ?? {};
        if (asset.kind === 'VIDEO' && asset.assetUrl) entry.videoUrl = asset.assetUrl;
        if (asset.kind === 'IMAGE' && asset.assetUrl) entry.stillUrl = asset.assetUrl;
        byScene.set(asset.sceneId, entry);
      }
      const scenes: RenderScene[] = input.plan.scenes
        // The plan's narration becomes the scene's audio (10.1): the renderer's audio path muxes it per scene, so the voice
        // and the picture stay in sync whichever provider produced them.
        .map((scene) => ({ sceneId: scene.sceneId, ...(byScene.get(scene.sceneId) ?? {}), ...(scene.narrationUrl ? { audioUrl: scene.narrationUrl } : {}) }))
        .filter((scene) => scene.videoUrl || scene.stillUrl);

      const derivation = deriveOutput('PORTRAIT', null, input.plan.totalRuntimeSeconds ?? 30);
      const creatorHandle = await this.ownerHandle(prisma, input.projectId);
      // Long plans render in chapters (10.1): each chapter is a checkpoint of at most 90 s of footage, and the film is one
      // stream-copy concatenation of them. Short plans keep the single-pass path unchanged.
      const rendered = await this.renderWithSound(
          {
            scenes,
            // The plan's persisted chapters are the ones the creator was priced against; recompute only for older plans.
            chapters: shouldChapterScenes(scenes.length) ? input.plan.chapters ?? groupIntoChapters(input.plan.scenes) : null,
            derivation,
            r2Prefix: `creative/${input.projectId}/outputs/${row.id}`,
            projectId: input.projectId,
            creatorHandle,
            // Resume: chapters rendered by an earlier attempt are reused, so a 30-minute film that failed at chapter 14
            // starts at chapter 14 instead of re-rendering (and re-buying) thirteen chapters.
            existingChapterUrls: input.plan.chapterFilmUrls ?? {},
            musicUrl: input.plan.scoreUrl,
          },
          {
            // Persist each finished chapter into the plan as it lands. The plan row is the only durable place the assembler
            // can write before the output row exists, and it is what the next attempt reads.
            onChapterRendered: async (index, assetUrl) => {
              const chapterFilmUrls = { ...(input.plan.chapterFilmUrls ?? {}), [String(index)]: assetUrl };
              input.plan.chapterFilmUrls = chapterFilmUrls;
              await prisma.creativeProductionPlan
                .updateMany({ where: { projectId: input.projectId }, data: { plan: { ...input.plan, chapterFilmUrls } as never } })
                .catch((error: unknown) => {
                  console.warn(`[assembly] could not persist chapter ${index}: ${String((error as Error)?.message ?? error).slice(0, 120)}`);
                });
            },
          },
          deps,
        );
      await prisma.creativeOutput.update({
        where: { id: row.id },
        data: {
          status: 'READY' as never,
          assetUrl: rendered.assetUrl,
          thumbnailUrl: null,
          errorMessage: null,
          // MEASURED, not declared. The renderer probes the file it produced; writing
          // that value is what stops the row and the artefact disagreeing (the
          // declaredDurationSeconds lesson, now in the creative layer).
          durationSeconds: rendered.durationSeconds ?? null,
        },
      });
      console.info(
        `[creative.stage] project=${input.projectId} stage=output status=ok format=${row.format} output=${row.id} measured=${rendered.durationSeconds ?? 'null'}`,
      );
    } catch (error) {
      await prisma.creativeOutput.update({
        where: { id: row.id },
        data: { status: 'FAILED' as never, errorMessage: (error as Error).message.slice(0, 500) },
      });
      // The failure path logs too. A gate that only fires on success cannot tell
      // "the output never ran" from "the output failed" - which is how the previous
      // run produced no stage=output line at all.
      logStage(input.projectId, 'output', 'fail', {
        format: row.format,
        reason: (error as Error).message.slice(0, 120),
      });
    }

    const outputId = row.id;
    return { assembled: true, blocked: false, blockedScenes: [], outputId };
  }

  /**
   * The film's narration and music. Both are often added after the version was saved, so the current plan is read too. A
   * voice is used only if its words still match the version being rendered.
   */
  private async filmSound(
    prisma: PrismaClient,
    projectId: string,
    plan: CreativeProductionPlanState | undefined,
  ): Promise<{ narration: Map<string, string>; musicUrl: string | null }> {
    const row = await prisma.creativeProductionPlan.findUnique({ where: { projectId }, select: { plan: true } });
    const current = row?.plan as unknown as CreativeProductionPlanState | undefined;
    const narration = new Map<string, string>();
    for (const scene of plan?.scenes ?? []) {
      const voiced = current?.scenes?.find((entry) => entry.sceneId === scene.sceneId && entry.narration === scene.narration);
      const url = scene.narrationUrl ?? voiced?.narrationUrl;
      if (url) narration.set(scene.sceneId, url);
    }
    return { narration, musicUrl: plan?.scoreUrl ?? current?.scoreUrl ?? null };
  }

  /** Render a whole film with its narration and, underneath, its music: in chapters when given, otherwise in one pass. */
  private async renderWithSound(
    input: {
      scenes: RenderScene[];
      chapters: LongFilmChapter[] | null;
      musicUrl?: string | null;
      derivation: OutputDerivation;
      r2Prefix: string;
      projectId: string;
      creatorHandle: string | null;
      existingChapterUrls?: Record<string, string>;
    },
    chapterDeps: ChapteredRenderDeps,
    deps: OutputRenderDeps,
  ): Promise<{ assetUrl: string; durationSeconds?: number | null }> {
    const { chapters, musicUrl, projectId, existingChapterUrls, ...film } = input;
    const allowUnnarratedScenes = film.scenes.some((scene) => scene.audioUrl);
    if (chapters) {
      return renderChapteredDerivative({ ...film, chapters, projectId, existingChapterUrls, backgroundMusicUrl: musicUrl, allowUnnarratedScenes }, chapterDeps, deps);
    }
    const rendered = await renderOutputDerivative({ ...film, allowUnnarratedScenes }, deps);
    if (!musicUrl) return rendered;
    // The same mixer a long film uses, so the music sits at the same level whatever the film's length.
    const scored = await scoreMuxer(deps)({ filmUrl: rendered.assetUrl, scoreUrl: musicUrl, r2Prefix: film.r2Prefix });
    return { ...rendered, assetUrl: scored.assetUrl };
  }

  /** The project owner's public handle for end-card attribution (fail-soft). */
  private async ownerHandle(prisma: PrismaClient, projectId: string): Promise<string | null> {
    try {
      const project = await prisma.creativeProject.findUnique({ where: { id: projectId }, select: { userId: true } });
      if (!project?.userId) return null;
      const user = await prisma.user.findUnique({ where: { id: project.userId }, select: { username: true } });
      return user?.username ?? null;
    } catch {
      return null;
    }
  }

  async list(prisma: PrismaClient, input: { projectId: string; userId: string }): Promise<OutputState[]> {
    const project = await prisma.creativeProject.findFirst({ where: { id: input.projectId, userId: input.userId } });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');
    const rows = await prisma.creativeOutput.findMany({ where: { projectId: input.projectId }, orderBy: { createdAt: 'desc' }, take: 50 });
    const versionIds = [...new Set(rows.map((row) => row.versionId))];
    const versions = versionIds.length ? await prisma.creativeVersion.findMany({ where: { id: { in: versionIds } } }) : [];
    const numberById = new Map(versions.map((version) => [version.id, version.versionNumber]));
    return rows.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      versionId: row.versionId,
      versionNumber: numberById.get(row.versionId) ?? 0,
      format: row.format as OutputFormat,
      durationSeconds: row.durationSeconds,
      status: row.status,
      assetUrl: row.assetUrl,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt,
    }));
  }

  private async serialize(prisma: PrismaClient, outputId: string): Promise<OutputState> {
    const row = await prisma.creativeOutput.findUnique({ where: { id: outputId }, include: { version: { select: { versionNumber: true } } } });
    if (!row) throw new CreativeError('PROJECT_NOT_FOUND', 'Output not found.');
    return {
      id: row.id,
      projectId: row.projectId,
      versionId: row.versionId,
      versionNumber: row.version.versionNumber,
      format: row.format as OutputFormat,
      durationSeconds: row.durationSeconds,
      status: row.status,
      assetUrl: row.assetUrl,
      errorMessage: row.errorMessage,
      createdAt: row.createdAt,
    };
  }
  /**
   * Publish a rendered output to the feed (operator decision 2026-11-02: approved
   * outputs only, the publishExport model applied to the creative pipeline).
   *
   * Preconditions are the same rule story films already follow: the version must be
   * APPROVED, the output READY, and it must have media. Anything else is refused with
   * a typed error rather than published and corrected later.
   *
   * The provenance is written HERE, at publish time — never derived at read time. A
   * read-time join is an inference that can go stale (the Phase 3.5 attribution rule).
   */
  async publish(
    prisma: PrismaClient,
    input: { projectId: string; userId: string; outputId: string; title: string; isKidsSafe?: boolean },
  ): Promise<{ videoId: string; created: boolean }> {
    if (!isCreativeOutputEnabled()) throw new CreativeError('CREATIVE_DISABLED', 'Raivstream 5.0 output is not enabled.');
    const project = await prisma.creativeProject.findFirst({ where: { id: input.projectId, userId: input.userId } });
    if (!project) throw new CreativeError('PROJECT_NOT_FOUND', 'Creative project not found.');

    const output = await prisma.creativeOutput.findFirst({ where: { id: input.outputId, projectId: project.id } });
    if (!output) throw new CreativeError('PROJECT_NOT_FOUND', 'Output not found.');
    if (output.status !== 'READY' || !output.assetUrl) {
      throw new CreativeError('PLAN_NOT_APPROVED', 'Render the output before publishing it.');
    }

    const version = await prisma.creativeVersion.findFirst({
      where: { id: output.versionId, projectId: project.id },
      select: { id: true },
    });
    // Approval is read from the approval table's mirrored field; a version with no
    // approval row is not approved, and the refusal is typed rather than silent.
    const approved = await prisma.creativeApproval.findFirst({
      where: { projectId: project.id, versionId: output.versionId, kind: 'CREATIVE' },
      select: { id: true, status: true },
    });
    if (!version || approved?.status !== 'APPROVED') {
      throw new CreativeError('PLAN_NOT_APPROVED', 'Approve the version before publishing its output.');
    }

    // A commercial is gated on ITS contract, never the story contract (operator decision 2026-11-17: replace and gate). Three states - a pass publishes, a missing
    // beat blocks naming the first failing field in funnel order, and no copy at all is UNSCORED rather than a bad ad.
    if (project.projectType === 'COMMERCIAL') {
      const brief = await prisma.creativeBrief.findUnique({
        where: { projectId: project.id },
        select: { refinedIntent: true, originalIntent: true, objective: true, commercialHook: true, commercialBenefit: true, commercialCta: true },
      });
      // The authored beats win when they exist: the surface collects them separately, so the gate scores exactly what the creator wrote rather than a
      // summarised intent. Falling back to the brief keeps projects authored before the form working.
      const authoredBeats = [brief?.commercialHook, brief?.commercialBenefit, brief?.commercialCta].filter(Boolean).join(' ').trim();
      const verdict = commercialPublishBlock({
        text: authoredBeats || brief?.refinedIntent || brief?.originalIntent || null,
        productName: project.title,
      });
      if (verdict.state === 'blocked') {
        throw new CreativeError(verdict.reason, `This ad is not ready to publish: ${verdict.reasons.join(', ')}.`);
      }
      if (verdict.state === 'unscored') {
        throw new CreativeError('COMMERCIAL_UNSCORED', 'This ad has no copy to check, so it cannot be published yet.');
      }
      // The copy is good; the ON-SCREEN text still has to be readable at phone size. Same shape as the contract gate - it blocks with the creator's
      // own sentences - and it is opt-in (`CREATIVE_GRAPHIC_GATE=1`) until a creator has seen it in the surface, so publishing behaviour does not
      // change for anyone who has not asked for it.
      if (commercialGraphicGateEnabled()) {
        const graphic = commercialGraphicVerdict({
          hook: brief?.commercialHook ?? null,
          benefit: brief?.commercialBenefit ?? null,
          cta: brief?.commercialCta ?? null,
          durationSeconds: Math.max(1, Math.round(output.durationSeconds ?? 5)),
        });
        if (graphic.issues.length > 0) {
          throw new CreativeError('COMMERCIAL_GRAPHIC_BLOCKED', `This ad's on-screen text is not readable yet: ${graphic.issues.map((issue) => issue.message).join(' ')}`);
        }
      }
    }

    // Idempotent by media URL - the publishExport precedent: the same output can only
    // become one video, and a retry returns what already exists.
    const existing = await prisma.video.findFirst({ where: { creatorId: input.userId, mp4Url: output.assetUrl }, select: { id: true } });
    if (existing) return { videoId: existing.id, created: false };

    // A film derives from a version spanning many assets, so the single-asset column is
    // only knowable when the version happens to have exactly one.
    const assets = await prisma.creativeProducedAsset.findMany({
      where: { projectId: project.id, status: 'READY' },
      select: { id: true },
      take: 2,
    });

    const video = await prisma.video.create({
      data: {
        creatorId: input.userId,
        title: input.title.trim().slice(0, 100),
        thumbnailUrl: output.thumbnailUrl ?? output.assetUrl,
        mp4Url: output.assetUrl,
        duration: Math.max(1, Math.round(output.durationSeconds ?? 5)),
        status: 'READY',
        isPublic: true,
        isKidsSafe: input.isKidsSafe ?? false,
        moderationStatus: 'PENDING',
        publishedAt: new Date(),
        sourceProjectId: project.id,
        sourceVersionId: version.id,
        ...(assets.length === 1 ? { sourceProducedAssetId: assets[0]!.id } : {}),
      },
      select: { id: true },
    });

    logStage(project.id, 'output', 'ok', { format: output.format, output: output.id, published: video.id });
    return { videoId: video.id, created: true };
  }

}

export const outputService = new OutputService();