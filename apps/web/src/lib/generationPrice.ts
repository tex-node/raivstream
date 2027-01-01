interface PricedModel {
  creditCost: number | null;
  creditsPerSecond?: number | null;
  minDuration: number;
  maxDuration: number;
}

/** The length this model can really make. */
export function clampDuration(model: Pick<PricedModel, 'minDuration' | 'maxDuration'> | undefined, seconds: number): number {
  return Math.max(model?.minDuration ?? 1, Math.min(model?.maxDuration || 10, seconds));
}

/** Credits for one generation at the chosen length. `creditCost` alone assumes 5 seconds. */
export function generationCredits(model: PricedModel | undefined, seconds: number): number | null {
  if (!model) return null;
  return model.creditsPerSecond != null
    ? Math.ceil(model.creditsPerSecond * clampDuration(model, seconds))
    : model.creditCost;
}
