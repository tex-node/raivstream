/**
 * Deadlines and assignment editing (F5, 2026-12-13).
 *
 * `submitAssignment` enforced resubmission and attempt limits but ignored `dueAt`, so a submission after the deadline was
 * indistinguishable from an on-time one and "Due 5 Dec" was decoration. The policy chosen here, and why:
 *
 *   - past the deadline, a submission is refused with the date in the message;
 *   - **unless** the latest submission is `REVISION_REQUESTED` — the instructor asked for that work, so the request reopens
 *     the door on a passed deadline;
 *   - a `CLOSED` assignment accepts nothing at all;
 *   - the deadline is editable (`updateAssignment`), because a block that can never be lifted would leave a class stuck.
 */
import { describe, expect, it } from 'vitest';
import { academyRouter } from '../academy';

const PAST = new Date('2026-12-01T23:59:59.000Z');
const FUTURE = new Date('2027-01-20T23:59:59.000Z');

function assignment(overrides: Record<string, unknown> = {}) {
  return {
    id: 'assignment_1',
    classId: 'class_1',
    title: 'Hero’s first film',
    brief: 'Make a one-minute film.',
    instructions: null,
    deliverableType: 'SHORT_FILM',
    dueAt: PAST,
    maximumScore: 100,
    rubric: [],
    allowResubmission: true,
    maximumAttempts: null,
    requiredWorkspaceStage: null,
    status: 'PUBLISHED',
    class: { id: 'class_1', instructorId: 'teacher_1', course: { id: 'course_1', ownerId: 'teacher_1' } },
    lesson: null,
    ...overrides,
  };
}

function fakeDb(opts: { assignment?: any; membership?: any; latest?: any } = {}) {
  const state = {
    assignment: opts.assignment ?? assignment(),
    submissions: opts.latest ? [opts.latest] : ([] as any[]),
    updates: [] as any[],
  };

  const prisma = {
    analyticsEvent: { create: async () => ({}) },
    notification: { create: async ({ data }: any) => data },
    academyClass: {
      findUnique: async () => ({ id: 'class_1', instructorId: 'teacher_1', course: { id: 'course_1', ownerId: 'teacher_1' }, inviteCode: 'RAIV-AAAAAA' }),
    },
    academyClassMembership: {
      findFirst: async () => (opts.membership === undefined ? { role: 'STUDENT', status: 'ACTIVE' } : opts.membership),
      findMany: async () => [{ userId: 'student_1' }, { userId: 'student_2' }],
    },
    academyAssignment: {
      findUnique: async () => state.assignment,
      update: async ({ data }: any) => {
        state.updates.push(data);
        Object.assign(state.assignment, data);
        return state.assignment;
      },
    },
    academySubmission: {
      findFirst: async ({ select }: any) => {
        const latest = state.submissions[state.submissions.length - 1] ?? null;
        if (!latest) return null;
        return select ? { status: latest.status } : latest;
      },
      create: async ({ data }: any) => {
        const created = { id: `sub_${state.submissions.length + 1}`, ...data };
        state.submissions.push(created);
        return created;
      },
      update: async ({ data }: any) => {
        const latest = state.submissions[state.submissions.length - 1];
        Object.assign(latest, data);
        return latest;
      },
    },
  };

  return { prisma, state };
}

function callerFor(db: ReturnType<typeof fakeDb>, userId: string, role: 'CREATOR' | 'ADMIN' = 'CREATOR') {
  return academyRouter.createCaller({ prisma: db.prisma, user: { id: userId, role }, isR16: false, ip: '127.0.0.1' } as never);
}

describe('submitAssignment deadlines', () => {
  it('refuses a submission after the deadline and names the date', async () => {
    const db = fakeDb();
    await expect(callerFor(db, 'student_1').submitAssignment({ assignmentId: 'assignment_1', submissionText: 'done' }))
      .rejects.toThrow(/closed on 2026-12-01/);
  });

  it('still allows the submission the instructor asked for after the deadline', async () => {
    const db = fakeDb({ latest: { id: 'sub_1', status: 'REVISION_REQUESTED', attemptNumber: 1, studentId: 'student_1' } });
    const result: any = await callerFor(db, 'student_1').submitAssignment({ assignmentId: 'assignment_1', submissionText: 'fixed' });
    expect(result.status).toBe('RESUBMITTED');
  });

  it('accepts a submission before the deadline', async () => {
    const db = fakeDb({ assignment: assignment({ dueAt: FUTURE }) });
    const result: any = await callerFor(db, 'student_1').submitAssignment({ assignmentId: 'assignment_1', submissionText: 'done' });
    expect(result.status).toBe('SUBMITTED');
  });

  it('refuses a closed assignment even before its deadline', async () => {
    const db = fakeDb({ assignment: assignment({ dueAt: FUTURE, status: 'CLOSED' }) });
    await expect(callerFor(db, 'student_1').submitAssignment({ assignmentId: 'assignment_1' })).rejects.toThrow(/closed/);
  });
});

describe('updateAssignment', () => {
  it('lets the instructor extend a deadline', async () => {
    const db = fakeDb();
    const result: any = await callerFor(db, 'teacher_1').updateAssignment({ assignmentId: 'assignment_1', dueAt: '2027-02-01T23:59:59.000Z' });
    expect(result.dueAt).toBeInstanceOf(Date);
    expect(result.dueAt.getFullYear()).toBe(2027);
  });

  it('clears a deadline with null', async () => {
    const db = fakeDb();
    const result: any = await callerFor(db, 'teacher_1').updateAssignment({ assignmentId: 'assignment_1', dueAt: null });
    expect(result.dueAt).toBeNull();
  });

  it('refuses a student', async () => {
    const db = fakeDb({ membership: { role: 'STUDENT', status: 'ACTIVE' } });
    await expect(callerFor(db, 'student_1').updateAssignment({ assignmentId: 'assignment_1', dueAt: null })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('notifies the class only when a draft is published', async () => {
    const sent: string[] = [];
    const db = fakeDb({ assignment: assignment({ status: 'DRAFT' }) });
    (db.prisma.notification.create as any) = async ({ data }: any) => { sent.push(data.type); return data; };

    await callerFor(db, 'teacher_1').updateAssignment({ assignmentId: 'assignment_1', status: 'PUBLISHED' });
    expect(sent).toEqual(['ACADEMY_ASSIGNMENT_PUBLISHED', 'ACADEMY_ASSIGNMENT_PUBLISHED']);

    sent.length = 0;
    await callerFor(db, 'teacher_1').updateAssignment({ assignmentId: 'assignment_1', status: 'PUBLISHED' });
    expect(sent).toEqual([]);
  });

  it('does not change fields the caller left out', async () => {
    const db = fakeDb();
    const result: any = await callerFor(db, 'teacher_1').updateAssignment({ assignmentId: 'assignment_1', title: 'Renamed' });
    expect(result.title).toBe('Renamed');
    expect(result.brief).toBe('Make a one-minute film.');
  });
});
