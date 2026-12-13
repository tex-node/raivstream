/**
 * Review queue shaping (2026-12-13).
 *
 * The queue is a list of submissions waiting on a human. What the instructor needs from it before opening anything is:
 * which class, whose work, how long it has waited, and whether it arrived late. Those are cheap to get wrong in a page and
 * cheap to assert here — a "late" badge computed from the wrong date, or a filter that silently drops a class, is a
 * grading queue that hides work.
 */
export interface QueueSubmission {
  id: string;
  status: string;
  submittedAt?: string | Date | null;
  attemptNumber?: number;
  student?: { id?: string; displayName?: string | null; username?: string | null } | null;
  assignment?: {
    id?: string;
    title?: string | null;
    dueAt?: string | Date | null;
    classId?: string;
    class?: { id?: string; title?: string | null } | null;
  } | null;
}

export interface QueueClass {
  id: string;
  title?: string | null;
  course?: { title?: string | null } | null;
}

const time = (value?: string | Date | null): number | null => {
  if (!value) return null;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? null : parsed;
};

/** Submitted after the assignment's deadline. An assignment with no deadline can never be late. */
export function isLate(submission: QueueSubmission): boolean {
  const submitted = time(submission.submittedAt);
  const due = time(submission.assignment?.dueAt);
  if (submitted === null || due === null) return false;
  return submitted > due;
}

/** Whole days waited, floored — "0" means today. */
export function daysWaiting(submission: QueueSubmission, now: number = Date.now()): number {
  const submitted = time(submission.submittedAt);
  if (submitted === null) return 0;
  return Math.max(0, Math.floor((now - submitted) / 86_400_000));
}

export type QueueFilter = 'ALL' | 'LATE' | string;

export function filterQueue(items: QueueSubmission[], filter: QueueFilter): QueueSubmission[] {
  if (filter === 'ALL') return items;
  if (filter === 'LATE') return items.filter(isLate);
  return items.filter((item) => item.assignment?.classId === filter || item.assignment?.class?.id === filter);
}

/**
 * Late work first (the instructor owes an answer on a deadline that already passed), then longest-waiting first — the
 * server already sorts by `submittedAt` ascending, so this only lifts the late ones without disturbing that order.
 */
export function sortQueue(items: QueueSubmission[]): QueueSubmission[] {
  return [...items].sort((a, b) => {
    const late = Number(isLate(b)) - Number(isLate(a));
    if (late !== 0) return late;
    return (time(a.submittedAt) ?? 0) - (time(b.submittedAt) ?? 0);
  });
}

export interface QueueSummary {
  total: number;
  late: number;
  oldestDays: number;
  /** Class id → how many of its submissions are waiting, for the filter chips. */
  byClass: Record<string, number>;
}

export function queueSummary(items: QueueSubmission[], now: number = Date.now()): QueueSummary {
  const byClass: Record<string, number> = {};
  let late = 0;
  let oldestDays = 0;

  for (const item of items) {
    if (isLate(item)) late += 1;
    oldestDays = Math.max(oldestDays, daysWaiting(item, now));
    const classId = item.assignment?.classId ?? item.assignment?.class?.id;
    if (classId) byClass[classId] = (byClass[classId] ?? 0) + 1;
  }

  return { total: items.length, late, oldestDays, byClass };
}
