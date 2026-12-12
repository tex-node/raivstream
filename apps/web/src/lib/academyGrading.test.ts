import { describe, expect, it } from 'vitest';
import { entryFor, rubricTotals, toRubricScores, type RubricCriterion } from './academyGrading';

/**
 * The rubric grading rules (2026-12-12).
 *
 * The regression: the submission page sent `maximumPoints` as every criterion's score, so "Grade" recorded full marks for
 * every student. These assertions make that specific failure impossible to reintroduce unnoticed.
 */

const RUBRIC: RubricCriterion[] = [
  { id: 'story', title: 'Story clarity', maximumPoints: 40 },
  { id: 'visual', title: 'Visual continuity', maximumPoints: 40 },
  { id: 'craft', title: 'Craft', maximumPoints: 20 },
];

describe('entryFor', () => {
  it('prefers what the instructor typed over what was saved', () => {
    const entry = entryFor(RUBRIC[0], { story: { score: '31', notes: 'good' } }, [{ criterionId: 'story', score: 40 }]);
    expect(entry).toEqual({ score: '31', notes: 'good' });
  });

  it('falls back to the saved score and notes', () => {
    expect(entryFor(RUBRIC[0], {}, [{ criterionId: 'story', score: 34, notes: 'earlier' }])).toEqual({ score: '34', notes: 'earlier' });
  });

  it('treats an unsaved criterion as empty, not as full marks', () => {
    expect(entryFor(RUBRIC[2], {}, [])).toEqual({ score: '', notes: '' });
  });
});

describe('rubricTotals', () => {
  it('sums what was entered, not the maximum', () => {
    const totals = rubricTotals(RUBRIC, {
      story: { score: '30', notes: '' },
      visual: { score: '25', notes: '' },
      craft: { score: '15', notes: '' },
    });
    expect(totals.total).toBe(70);
    expect(totals.maximum).toBe(100);
    expect(totals.unscored).toEqual([]);
    expect(totals.overMaximum).toEqual([]);
  });

  it('reports every criterion left unscored rather than scoring it', () => {
    const totals = rubricTotals(RUBRIC, { story: { score: '30', notes: '' } });
    expect(totals.total).toBe(30);
    expect(totals.unscored.map((criterion) => criterion.id)).toEqual(['visual', 'craft']);
  });

  it('flags a score above its own maximum without dropping it from the total', () => {
    const totals = rubricTotals(RUBRIC, {
      story: { score: '55', notes: '' },
      visual: { score: '40', notes: '' },
      craft: { score: '20', notes: '' },
    });
    expect(totals.total).toBe(115);
    expect(totals.overMaximum.map((criterion) => criterion.id)).toEqual(['story']);
  });

  it('ignores non-numeric input instead of treating it as zero-scored', () => {
    const totals = rubricTotals(RUBRIC, { story: { score: 'abc', notes: '' } });
    expect(totals.unscored.map((criterion) => criterion.id)).toContain('story');
    expect(totals.total).toBe(0);
  });
});

describe('toRubricScores', () => {
  it('builds the rows the API expects, with notes only when written', () => {
    const rows = toRubricScores(
      RUBRIC,
      { story: { score: '30', notes: '  clear  ' }, visual: { score: '25', notes: '' }, craft: { score: '15', notes: 'tidy' } },
      [],
    );
    expect(rows).toEqual([
      { criterionId: 'story', title: 'Story clarity', maximumPoints: 40, score: 30, notes: 'clear', orderIndex: 1 },
      { criterionId: 'visual', title: 'Visual continuity', maximumPoints: 40, score: 25, orderIndex: 2 },
      { criterionId: 'craft', title: 'Craft', maximumPoints: 20, score: 15, notes: 'tidy', orderIndex: 3 },
    ]);
  });

  it('never substitutes the maximum for a missing score', () => {
    const rows = toRubricScores(RUBRIC, {}, []);
    expect(rows.map((row) => row.score)).toEqual([0, 0, 0]);
  });
});
