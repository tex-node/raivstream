/**
 * Rubric grading arithmetic, kept out of the page so it can be tested (2026-12-12).
 *
 * The bug this replaces was not arithmetic: the page sent `maximumPoints` as every criterion's score, so a perfect rubric
 * was recorded for every submission. The rules that make a grade honest live here, where they can be asserted:
 * an unscored criterion is not a zero and not a full mark, it is **unscored**, and grading refuses while any exist.
 */
export interface RubricCriterion {
  id: string;
  title: string;
  maximumPoints?: number | string;
  description?: string;
  orderIndex?: number;
}

export interface RubricEntry {
  score: string;
  notes: string;
}

export interface SavedRubricScore {
  criterionId: string;
  score?: number | string | null;
  notes?: string | null;
}

export interface RubricTotals {
  total: number;
  maximum: number;
  /** Criteria with no number entered — grading is refused while this is non-empty. */
  unscored: RubricCriterion[];
  /** Criteria whose recorded score exceeds their own maximum. */
  overMaximum: RubricCriterion[];
}

export function entryFor(
  criterion: RubricCriterion,
  entries: Record<string, RubricEntry>,
  saved: SavedRubricScore[] = [],
): RubricEntry {
  const explicit = entries[criterion.id];
  if (explicit) return explicit;
  const stored = saved.find((row) => row.criterionId === criterion.id);
  return {
    score: stored?.score === undefined || stored?.score === null ? '' : String(stored.score),
    notes: stored?.notes ?? '',
  };
}

function numeric(value: string): number | null {
  if (value.trim() === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function rubricTotals(
  criteria: RubricCriterion[],
  entries: Record<string, RubricEntry>,
  saved: SavedRubricScore[] = [],
): RubricTotals {
  let total = 0;
  let maximum = 0;
  const unscored: RubricCriterion[] = [];
  const overMaximum: RubricCriterion[] = [];

  for (const criterion of criteria) {
    const max = Number(criterion.maximumPoints ?? 0);
    maximum += Number.isFinite(max) ? max : 0;
    const value = numeric(entryFor(criterion, entries, saved).score);
    if (value === null) {
      unscored.push(criterion);
      continue;
    }
    total += value;
    if (Number.isFinite(max) && value > max) overMaximum.push(criterion);
  }

  return { total, maximum, unscored, overMaximum };
}

/** The rows `academy.reviewSubmission` expects, built from what the instructor actually entered. */
export function toRubricScores(
  criteria: RubricCriterion[],
  entries: Record<string, RubricEntry>,
  saved: SavedRubricScore[] = [],
): Array<{ criterionId: string; title: string; maximumPoints: number; score: number; notes?: string; orderIndex: number }> {
  return criteria.map((criterion, index) => {
    const value = entryFor(criterion, entries, saved);
    const notes = value.notes.trim();
    return {
      criterionId: criterion.id,
      title: criterion.title,
      maximumPoints: Number(criterion.maximumPoints ?? 0),
      score: numeric(value.score) ?? 0,
      ...(notes ? { notes } : {}),
      orderIndex: criterion.orderIndex ?? index + 1,
    };
  });
}
