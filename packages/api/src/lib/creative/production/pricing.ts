/**
 * What each produced picture and clip is charged (2026-12-31).
 *
 * One function prices the work for the charge, the ceiling check and the price shown beforehand, so the
 * three cannot drift apart. Before this, every still was charged as a plain FLUX.2 picture and every clip
 * as a flat unit, whatever its length.
 */
import type { PrismaClient } from '@raivstream/database';
import {
  MODEL_FEATURE_KEY,
  h3MaxFeatureKey,
  isVideoPerSecondPricingEnabled,
  perSecondCredits,
  resolveFeatureCreditRate,
} from '../../credits';
import { referencePictureCredits } from '../../generationCost';
import { CreativeError } from '../shared/errors';
import type { CreativeBibleState } from '../shared/types';
import { routeProduction, type GenerationSpec } from './capabilityRouter';
import { resolveCreativeReferences, type CreativeCharacterRef } from './identityBlock';
import type { CreativeProductionPlanState } from './plan';
import { resumeKey } from './resumeIndex';

export const KONTEXT_FEATURE_KEY = 'generate:flux_kontext';
/** Room for a retry whose refund has not landed yet. */
const CEILING_PERCENT = 110;

export interface ProductionPrice {
  featureKey: string;
  credits: number;
}

export async function rateOrThrow(prisma: PrismaClient, featureKey: string): Promise<number> {
  const rate = await resolveFeatureCreditRate(prisma, featureKey);
  if (!rate.configured) throw new CreativeError('RATE_MISSING', `No active credit rate configured for feature: ${featureKey}`);
  return rate.cost;
}

/**
 * A still, priced by the route `generateStill` takes: character references first, then a source photo,
 * then text only. The edit rate buys one reference; fal bills every input picture, so more scale it.
 */
export async function priceStill(
  prisma: PrismaClient,
  still: { sourceImageUrl?: string; referenceCount: number },
): Promise<ProductionPrice> {
  const references = Math.min(4, still.referenceCount);
  if (references > 0) {
    const featureKey = MODEL_FEATURE_KEY.FLUX2_EDIT;
    return { featureKey, credits: referencePictureCredits(await rateOrThrow(prisma, featureKey), references) };
  }
  if (still.sourceImageUrl) {
    const kontext = await resolveFeatureCreditRate(prisma, KONTEXT_FEATURE_KEY);
    if (kontext.configured) return { featureKey: KONTEXT_FEATURE_KEY, credits: kontext.cost };
    // No rate exists for photo pictures yet. Until an admin adds one they keep the plain picture price.
    console.warn(`[creative.pricing] ${KONTEXT_FEATURE_KEY} has no active rate; charging the FLUX2 rate`);
  }
  return { featureKey: MODEL_FEATURE_KEY.FLUX2, credits: await rateOrThrow(prisma, MODEL_FEATURE_KEY.FLUX2) };
}

/** A clip: seconds x the resolution's rate, or the flat unit while per-second pricing is off. */
export async function priceClip(
  prisma: PrismaClient,
  clip: { durationSeconds: number; resolution: string },
): Promise<ProductionPrice> {
  if (!isVideoPerSecondPricingEnabled()) {
    return { featureKey: MODEL_FEATURE_KEY.H3_MAX, credits: await rateOrThrow(prisma, MODEL_FEATURE_KEY.H3_MAX) };
  }
  const featureKey = h3MaxFeatureKey(clip.resolution);
  return { featureKey, credits: perSecondCredits(clip.durationSeconds, await rateOrThrow(prisma, featureKey)) };
}

export function priceSpec(prisma: PrismaClient, spec: GenerationSpec, referenceCount: number): Promise<ProductionPrice> {
  return spec.kind === 'IMAGE'
    ? priceStill(prisma, { sourceImageUrl: spec.sourceImageUrl, referenceCount })
    : priceClip(prisma, spec);
}

export interface ProductionEstimate {
  /** The whole plan. */
  totalCredits: number;
  /** What is still to be made: scenes already produced are not charged again. */
  remainingCredits: number;
  /** The most one run may spend. */
  creditCeiling: number;
}

export async function estimateProduction(
  prisma: PrismaClient,
  /** Whose film it is: the number of character pictures is part of the price, and only the owner's count. */
  film: { userId: string; projectId: string },
  plan: CreativeProductionPlanState,
  bible?: CreativeBibleState | null,
  readyKeys: ReadonlySet<string> = new Set(),
): Promise<ProductionEstimate> {
  const referenceCounts = new Map<string, number>();
  let totalCredits = 0;
  let remainingCredits = 0;
  for (const spec of routeProduction(plan, bible, null)) {
    let references = 0;
    if (spec.kind === 'IMAGE' && spec.characterRefs?.length) {
      const cast = spec.characterRefs.map((character) => character.name).join('|');
      references = referenceCounts.get(cast)
        ?? (await resolveCreativeReferences(prisma, film.userId, spec.characterRefs as CreativeCharacterRef[], film.projectId)).length;
      referenceCounts.set(cast, references);
    }
    const { credits } = await priceSpec(prisma, spec, references);
    totalCredits += credits;
    const shotId = spec.kind === 'IMAGE' ? spec.shotId : null;
    if (!readyKeys.has(resumeKey({ sceneId: spec.sceneId, shotId, kind: spec.kind }))) remainingCredits += credits;
  }
  return { totalCredits, remainingCredits, creditCeiling: Math.ceil((totalCredits * CEILING_PERCENT) / 100) };
}
