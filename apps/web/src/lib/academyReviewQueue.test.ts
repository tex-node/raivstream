import { describe, expect, it } from 'vitest';
import { daysWaiting, filterQueue, isLate, queueSummary, sortQueue, type QueueSubmission } from './academyReviewQueue';

/**
 * Review queue shaping (2026-12-13). A late badge computed from the wrong date, or a class filter that drops rows, is a
 * queue that hides grading work — so the arithmetic is asserted rather than eyeballed.
 */

const NOW = new Date('2026-12-13T12:00:00.000Z').getTime();

function submission(overrides: Partial<QueueSubmission> = {}): QueueSubmission {
  return {
    id: 's1',
    status: 'SUBMITTED',
    submittedAt: '2026-12-12T12:00:00.000Z',
    attemptNumber: 1,
    student: { displayName: 'Ama' },
    assignment: { id: 'a1', title: 'Film', dueAt: '2026-12-20T23:59:59.000Z', classId: 'class_1', class: { id: 'class_1', title: 'Period 3' } },
    ...overrides,
  };
}

describe('isLate', () => {
  it('is true when submitted after the deadline', () => {
    expect(isLate(submission({ submittedAt: '2026-12-21T09:00:00.000Z' }))).toBe(true);
  });

  it('is false when submitted before it', () => {
    expect(isLate(submission())).toBe(false);
  });

  it('is false when the assignment has no deadline', () => {
    expect(isLate(submission({ submittedAt: '2030-01-01T00:00:00.000Z', assignment: { dueAt: null } }))).toBe(false);
  });

  it('is false when the submission has no timestamp', () => {
    expect(isLate(submission({ submittedAt: null }))).toBe(false);
  });
});

describe('daysWaiting', () => {
  it('counts whole days since submission', () => {
    expect(daysWaiting(submission(), NOW)).toBe(1);
    expect(daysWaiting(submission({ submittedAt: '2026-12-13T11:00:00.000Z' }), NOW)).toBe(0);
  });
});

describe('filterQueue', () => {
  const items = [
    submission({ id: 'a', assignment: { classId: 'class_1' } }),
    submission({ id: 'b', assignment: { classId: 'class_2' } }),
    submission({ id: 'c', submittedAt: '2026-12-25T00:00:00.000Z', assignment: { classId: 'class_2', dueAt: '2026-12-20T23:59:59.000Z' } }),
  ];

  it('returns everything for ALL', () => {
    expect(filterQueue(items, 'ALL')).toHaveLength(3);
  });

  it('filters by class id', () => {
    expect(filterQueue(items, 'class_2').map((item) => item.id)).toEqual(['b', 'c']);
  });

  it('keeps only late work for LATE', () => {
    expect(filterQueue(items, 'LATE').map((item) => item.id)).toEqual(['c']);
  });

  it('never hides rows for an unknown class filter', () => {
    expect(filterQueue(items, 'class_unknown')).toEqual([]);
  });
});

describe('sortQueue', () => {
  it('puts late submissions first, then oldest first', () => {
    const items = [
      submission({ id: 'newer', submittedAt: '2026-12-12T00:00:00.000Z' }),
      submission({ id: 'late', submittedAt: '2026-12-25T00:00:00.000Z' }),
      submission({ id: 'older', submittedAt: '2026-12-10T00:00:00.000Z' }),
    ];
    expect(sortQueue(items).map((item) => item.id)).toEqual(['late', 'older', 'newer']);
  });

  it('does not mutate its input', () => {
    const items = [submission({ id: 'a' }), submission({ id: 'b', submittedAt: '2026-12-01T00:00:00.000Z' })];
    const copy = [...items];
    sortQueue(items);
    expect(items.map((item) => item.id)).toEqual(copy.map((item) => item.id));
  });
});

describe('queueSummary', () => {
  it('counts total, late, oldest wait, and per class', () => {
    const items = [
      submission({ id: 'a', submittedAt: '2026-12-01T12:00:00.000Z', assignment: { classId: 'class_1' } }),
      submission({ id: 'b', submittedAt: '2026-12-25T12:00:00.000Z', assignment: { classId: 'class_2', dueAt: '2026-12-20T23:59:59.000Z' } }),
      submission({ id: 'c', submittedAt: '2026-12-12T12:00:00.000Z', assignment: { classId: 'class_1' } }),
    ];
    const summary = queueSummary(items, NOW);
    expect(summary.total).toBe(3);
    expect(summary.late).toBe(1);
    expect(summary.oldestDays).toBe(12);
    expect(summary.byClass).toEqual({ class_1: 2, class_2: 1 });
  });

  it('handles an empty queue', () => {
    expect(queueSummary([], NOW)).toEqual({ total: 0, late: 0, oldestDays: 0, byClass: {} });
  });
});
