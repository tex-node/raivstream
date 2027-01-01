/**
 * Phase 1 — deterministic idempotency keys for credit operations.
 *
 * A key identifies ONE logical credit operation so a replay is a no-op
 * (`CreditTransaction.idempotencyKey` is UNIQUE). Rules:
 *  - deterministic for the same logical request across retries;
 *  - collision-free across features (narration and music can share a cue id, so
 *    the feature key is embedded in those keys);
 *  - built from stable domain ids, never a timestamp;
 *  - CHARGE and REFUND are DISTINCT operations -> distinct keys, so a refund can
 *    never collide with the charge it reverses (the unique index is global).
 *
 * Format: `<domain>:<op>:<stable ids…>`.
 */
export type CreditOp = 'charge' | 'refund';

const build = (domain: string, op: CreditOp, ids: Array<string | number>): string =>
  [domain, op, ...ids.map(String)].join(':');

export const creditKeys = {
  /** One provider submission per GenerationJob attempt; `jobId` is stable across retries. */
  generation: {
    charge: (jobId: string, attempt = 0) => build('gen', 'charge', [jobId, attempt]),
    refund: (jobId: string, attempt = 0) => build('gen', 'refund', [jobId, attempt]),
  },
  /**
   * One transformation per derived take (2026-11-14). Same `<domain>:<op>:<ids>` shape as every other
   * domain, because `nextChargeAttempt` finds a row's prior charges by PREFIX - a hand-rolled key like
   * `transform-<id>-a1` would be invisible to it, so a retried transform would replay attempt 0 and be
   * re-billed while the ledger wrote nothing. That is the exact defect nextChargeAttempt exists for.
   */
  transform: {
    charge: (assetId: string, attempt = 0) => build('transform', 'charge', [assetId, attempt]),
    refund: (assetId: string, attempt = 0) => build('transform', 'refund', [assetId, attempt]),
  },
  /** One still per StorySceneAsset; the asset id is the logical request. */
  sceneImage: {
    charge: (assetId: string) => build('scene_img', 'charge', [assetId]),
    refund: (assetId: string) => build('scene_img', 'refund', [assetId]),
  },
  /** One New film cast picture per CharacterReferenceAsset. */
  castPicture: {
    charge: (assetId: string) => build('cast_pic', 'charge', [assetId]),
    refund: (assetId: string) => build('cast_pic', 'refund', [assetId]),
  },
  /** One clip per scene VIDEO StorySceneAsset. */
  sceneVideo: {
    charge: (assetId: string) => build('scene_vid', 'charge', [assetId]),
    refund: (assetId: string) => build('scene_vid', 'refund', [assetId]),
  },
  /** One clip per shot-grid clip StorySceneAsset. */
  sceneShotClip: {
    charge: (assetId: string) => build('scene_shot', 'charge', [assetId]),
    refund: (assetId: string) => build('scene_shot', 'refund', [assetId]),
  },
  /** One narration TTS per (feature, cue/scene id); the feature disambiguates from music. */
  narration: {
    charge: (featureKey: string, id: string) => build('narr', 'charge', [featureKey, id]),
    refund: (featureKey: string, id: string) => build('narr', 'refund', [featureKey, id]),
  },
  /** One music track per (feature, cue/version id). */
  music: {
    charge: (featureKey: string, id: string) => build('music', 'charge', [featureKey, id]),
    refund: (featureKey: string, id: string) => build('music', 'refund', [featureKey, id]),
  },
  /** One MovieRenderJob charge/refund; `jobId` is stable (attempt for renders). */
  movieRender: {
    charge: (jobId: string, attempt = 0) => build('render', 'charge', [jobId, attempt]),
    refund: (jobId: string, attempt = 0) => build('render', 'refund', [jobId, attempt]),
  },
  /** One CreativeProducedAsset attempt; asset id + attempt identify the request. */
  prodAsset: {
    charge: (assetId: string, attempt: number) => build('prod', 'charge', [assetId, attempt]),
    refund: (assetId: string, attempt: number) => build('prod', 'refund', [assetId, attempt]),
  },
  /**
   * One Director scene-brief job, identified by the client-supplied idempotency id
   * (regenerated whenever the form inputs change; see web `useIdempotencyKey`).
   * Charge and refund share the same id so they bind to one logical request.
   */
  director: {
    charge: (idempotencyId: string) => build('director', 'charge', [idempotencyId]),
    refund: (idempotencyId: string) => build('director', 'refund', [idempotencyId]),
  },
  /**
   * One admin manual adjustment (gift / coupon / refund / deduct), identified by
   * the client-supplied idempotency id. A one-off action — not a charge/refund
   * pair — so the key carries no op token: `admin:adjust:<id>`.
   */
  adminAdjust: {
    charge: (idempotencyId: string) => `admin:adjust:${idempotencyId}`,
    refund: (idempotencyId: string) => `admin:adjust:refund:${idempotencyId}`,
  },
  /** One credit purchase per provider payment reference (Paystack). */
  purchase: {
    charge: (reference: string) => build('purchase', 'charge', [reference]),
    refund: (reference: string) => build('purchase', 'refund', [reference]),
  },
} as const;
