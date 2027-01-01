/**
 * Raivstream 5.0 — Intent Readiness Gate.
 *
 * Product principle:
 *   Raivstream may invent creative TREATMENT (lighting, camera, pacing, style,
 *   music, environment, composition) but must NOT invent essential user-owned
 *   SOURCE entities (the creator's real product, brand, logo, likeness, or a
 *   supplied reference asset) unless the creator explicitly authorizes a
 *   fictional replacement.
 *
 * This extends the existing Intent Engine (it consumes a CreativeInterpretation)
 * rather than replacing or duplicating it. It is a pure function so the rules
 * are unit-testable; the service adapter supplies the available context.
 */

import type { PrismaClient } from '@raivstream/database';
import type { CreativeInterpretation, CreativeProjectType } from '../shared/types';
import { MARKETING } from './interpreter';
import { intentService } from './service';

export type ReadinessContextType = 'PRODUCT' | 'BRAND' | 'LOGO' | 'PERSON' | 'SOURCE';

/** What the creator must supply: a NAME (brand identity) or an ASSET (source). */
export type ReadinessNeed = 'NAME' | 'ASSET';

export type IntentReadiness =
  | { ready: true }
  | {
      ready: false;
      reason: 'MISSING_ESSENTIAL_CONTEXT';
      need: ReadinessNeed;
      question: string;
      contextType: ReadinessContextType;
    };

export interface ReadinessSignals {
  /** The creator attached the source (product photo, logo, image/video, reference). */
  hasSourceAsset?: boolean;
  /** The creator already has a product in their Studio context. */
  hasStudioProduct?: boolean;
  /** The creator already has a usable source asset in this project. */
  hasProjectSource?: boolean;
  /** The brand identity is already known (from text or context). */
  hasBrandIdentity?: boolean;
  /** An explicit brand name supplied by context. */
  brandName?: string;
}

/** Extract an explicit brand name from the creator's words (never invented). */
export function extractBrandName(text: string): string | null {
  const clean = (value: string) => value.trim().replace(/[.,;:!?]+$/, '').trim();
  const called = text.match(/\b(?:called|named)\s+([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,2})/);
  if (called) return clean(called[1]) || null;
  const brandIs = text.match(/\bbrand(?:\s+name)?\s+is\s+([A-Z][\w&'.-]*(?:\s+[A-Z][\w&'.-]*){0,2})/);
  if (brandIs) return clean(brandIs[1]) || null;
  const brand = text.match(/\bbrand\s+([A-Z][\w&'.-]+)/);
  if (brand) return clean(brand[1]) || null;
  const quoted = text.match(/[“"']([A-Z][^”"']{1,40})[”"']/);
  if (quoted) return clean(quoted[1]) || null;
  return null;
}

// Explicit authorization to invent the source entity.
const FICTIONAL = /\b(fictional|fictitious|imaginary|invent(ed|ing)?|make[- ]?up|made[- ]?up|concept|mock|pretend|not real|hypothetical|prototype)\b/i;

const OWNED_LOGO = /\b(my|our)\b[^.?!]{0,16}\blogo\b/i;
const OWNED_PERSON = /\b(my|our)\b[^.?!]{0,16}\b(face|likeness|selfie|resemblance|portrait|photo|picture|image)\b|\b(photo|picture|image|headshot|video) of (me|us)\b|\bbased on (a |the )?real person\b/i;

// Semantic commercial-ownership: a first-person possessor ("my/our") plus a
// commercial purpose (from the interpretation, or a promotion verb). This is
// NOT a product-noun list — it asks "does the creator own a real commercial
// entity here?" so it generalizes to any product/brand/business. Only used to
// pick the creator-facing context TYPE (BRAND vs PRODUCT).
const OWNERSHIP = /\b(my|our)\b/i;
const COMMERCIAL_PURPOSE = /\b(promot(e|ion(al)?)|adverti[sz](e|ing|ement)?|ads?\b|campaign|commercial|launch(ing)?|sell(ing)?|sale)\b/i;
const hasCommercialPurpose = (text: string) => COMMERCIAL_PURPOSE.test(text) || MARKETING.test(text);
const BRAND_LIKE = /\b(brand|company|business|label|store|shop|restaurant|salon|clinic|agency|startup|firm|enterprise|studio)\b/i;

const SOURCE_ASSET = /\b(turn|transform|convert|animate|restyle|upgrade|remix)\b[^.?!]{0,30}\b(this|my|our|the)\b[^.?!]{0,20}\b(image|photo|picture|video|clip|recording|footage|song|track|audio|design|logo|artwork)\b|\busing (this|my|our|the) (image|photo|video|clip|recording|footage)\b|\bfrom (this|my|our|the) (image|photo|video|clip)\b/i;

// Transform intent regardless of how the project type is classified (a
// "transform this into an ad" reads as COMMERCIAL but is still source-bound).
const TRANSFORM_INTENT = /\b(transform|turn\b[^.?!]{0,20}\binto|convert\b[^.?!]{0,20}\binto|animate|restyle|remix)\b/i;

// A commercial brief with no subject at all ("Promote something").
const COMMERCIAL_SUBJECT = /\b(product|brand|company|business|label|perfume|serum|skincare|cosmetic|cream|drink|bottle|whiskey|wine|beer|sneaker|shoe|bag|watch|jewel|fashion|apparel|device|gadget|app|software|service|food|snack|coffee|beverage|candle|soap|makeup|offer|sale|launch|campaign|collection|menu)\b/i;

/**
 * The gate. Returns ready when Raivstream has enough to build WITHOUT inventing
 * an essential user-owned source entity.
 */
export function assessIntentReadiness(
  text: string,
  interpretation: CreativeInterpretation,
  signals: ReadinessSignals = {},
): IntentReadiness {
  const hasAsset = Boolean(signals.hasSourceAsset || signals.hasProjectSource);
  const hasStudioProduct = Boolean(signals.hasStudioProduct);
  const isTransform = interpretation.projectType === 'TRANSFORMATION' || TRANSFORM_INTENT.test(text);

  const notReady = (contextType: ReadinessContextType, need: ReadinessNeed, question: string): IntentReadiness =>
    ({ ready: false, reason: 'MISSING_ESSENTIAL_CONTEXT', contextType, need, question });

  // Explicit permission to invent the source entity → Raivstream may proceed.
  if (FICTIONAL.test(text)) return { ready: true };

  if (OWNED_LOGO.test(text) && !hasAsset) {
    return notReady('LOGO', 'ASSET', 'Can you upload your logo so I use the real one?');
  }

  // Any commercial request that involves a promotable subject must establish
  // whether the product/brand is real (needs source) or fictional (may invent).
  // The original "owned &&" condition was wrong: "Promote a skin care product"
  // is just as source-dependent as "Promote MY skin care product" — the absence
  // of "my/our" does not grant permission to silently invent the product.
  const owned = OWNERSHIP.test(text);
  const isCommercial = interpretation.projectType === 'COMMERCIAL' || hasCommercialPurpose(text);
  // Exclude transform intents — they are handled by the transform block below
  // and should never be captured by the commercial gate (transform contextType = SOURCE).
  if (isCommercial && !isTransform && !hasStudioProduct) {
    const brandLike = BRAND_LIKE.test(text);
    const hasBrand = Boolean(signals.hasBrandIdentity || signals.brandName || extractBrandName(text));
    // NAME gate only fires for explicitly owned brand references (user said "my brand"
    // and no brand name is known yet). Non-owned brand references skip to the ASSET
    // gate so the user can choose fictional without having to supply a name first.
    if (owned && brandLike && !hasBrand && !hasAsset) {
      return notReady('BRAND', 'NAME', "What's the brand name?");
    }
    // ASSET gate: any commercial intent with a promotable subject requires the creator
    // to decide real vs fictional. hasSubject is true when there is explicit ownership,
    // a brand-like noun, a named product category, or a promotion-purpose verb — all of
    // which indicate "something specific is being promoted" rather than pure concept work.
    const hasSubject = owned || brandLike || COMMERCIAL_SUBJECT.test(text) || hasCommercialPurpose(text);
    if (hasSubject && !hasAsset) {
      const contextType: ReadinessContextType = brandLike ? 'BRAND' : 'PRODUCT';
      const question = owned
        ? (contextType === 'BRAND'
          ? 'Add the brand or product image so I can create the promotion.'
          : 'Can you upload a photo of the product so I use the real one?')
        : 'Is this a real product you want to promote, or should I create a fictional one?';
      return notReady(contextType, 'ASSET', question);
    }
  }

  if (SOURCE_ASSET.test(text) && !hasAsset) {
    return notReady('SOURCE', 'ASSET', 'Can you attach the image or video you want me to transform?');
  }
  if (OWNED_PERSON.test(text) && !hasAsset) {
    return notReady('PERSON', 'ASSET', 'Can you attach a reference photo so I keep the right likeness?');
  }

  // Transform is inherently source-dependent: it needs a real source (an image
  // the production capabilities can animate) unless invention was authorized.
  if (isTransform && !hasAsset) {
    return notReady('SOURCE', 'ASSET', 'What would you like to transform? Add an image I can use as the source.');
  }

  // A bare "Promote something" with no subject: ask what it is, exactly once.
  // Only fires when no source is supplied (source implies the product is identified)
  // and the commercial block above did not already gate it.
  if (
    !isTransform &&
    !hasAsset &&
    interpretation.projectType === 'COMMERCIAL' &&
    !COMMERCIAL_SUBJECT.test(text) &&
    text.trim().split(/\s+/).filter(Boolean).length <= 6
  ) {
    return notReady('PRODUCT', 'NAME', 'What are you promoting?');
  }

  return { ready: true };
}

export class IntentReadinessService {
  async assess(
    prisma: PrismaClient,
    input: { userId: string; text: string; projectType?: CreativeProjectType; hasSourceAsset?: boolean },
  ): Promise<{ interpretation: CreativeInterpretation; readiness: IntentReadiness }> {
    const interpretation = intentService.interpret(input.text, input.projectType);
    // Existing Studio product context satisfies a product requirement.
    const studioProduct = await prisma.creativeProduct
      .findFirst({ where: { studio: { userId: input.userId } }, select: { id: true } })
      .catch(() => null);
    const readiness = assessIntentReadiness(input.text, interpretation, {
      hasSourceAsset: Boolean(input.hasSourceAsset),
      hasStudioProduct: Boolean(studioProduct),
    });
    return { interpretation, readiness };
  }
}

export const intentReadinessService = new IntentReadinessService();
