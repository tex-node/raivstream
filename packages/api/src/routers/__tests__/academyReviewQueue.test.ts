/**
 * The review queue query (2026-12-13).
 *
 * The queue is the surface where submissions get answered, so the two things that must hold are visibility — a reviewer
 * only ever sees their own classes — and scope — only work that is actually waiting (SUBMITTED / RESUBMITTED / IN_REVIEW)
 * appears. Both are asserted against the query the router builds rather than the page that renders it.
 */
import { describe, expect, it } from 'vitest';
import { academyRouter } from '../academy';

const CLASSES = [
  { id: 'class_1', title: 'Period 3', course: { title: 'Filmmaking' } },
  { id: 'class_2', title: 'Period 5', course: { title: 'Filmmaking' } },
];

function fakeDb(opts: { classes?: any[]; items?: any[] } = {}) {
  const captured: { classWhere?: any; submissionWhere?: any } = {};
  const prisma = {
    analyticsEvent: { create: async () => ({}) },
    academyClass: {
      findMany: async ({ where }: any) => {
        captured.classWhere = where;
        return opts.classes ?? CLASSES;
      },
      findUnique: async () => null,
    },
    academySubmission: {
      findMany: async ({ where }: any) => {
        captured.submissionWhere = where;
        return opts.items ?? [];
      },
    },
  };
  return { prisma, captured };
}

function callerFor(db: ReturnType<typeof fakeDb>, userId: string, role: 'CREATOR' | 'ADMIN' = 'CREATOR') {
  return academyRouter.createCaller({ prisma: db.prisma, user: { id: userId, role }, isR16: false, ip: '127.0.0.1' } as never);
}

describe('reviewQueue', () => {
  it('only asks for submissions in the classes the viewer reviews', async () => {
    const db = fakeDb();
    await callerFor(db, 'teacher_1').reviewQueue({});
    expect(db.captured.submissionWhere.assignment.classId.in).toEqual(['class_1', 'class_2']);
  });

  it('only asks for work that is waiting on a reviewer', async () => {
    const db = fakeDb();
    await callerFor(db, 'teacher_1').reviewQueue({});
    expect(db.captured.submissionWhere.status.in).toEqual(['SUBMITTED', 'RESUBMITTED', 'IN_REVIEW']);
  });

  it('narrows to one class when a filter is supplied', async () => {
    const db = fakeDb();
    await callerFor(db, 'teacher_1').reviewQueue({ classId: 'class_2' });
    expect(db.captured.submissionWhere.assignment.classId.in).toEqual(['class_2']);
  });

  it('returns the classes for the filter chips', async () => {
    const db = fakeDb();
    const result: any = await callerFor(db, 'teacher_1').reviewQueue({});
    expect(result.classes.map((klass: any) => klass.title)).toEqual(['Period 3', 'Period 5']);
  });

  it('returns nothing when the viewer reviews no classes', async () => {
    const db = fakeDb({ classes: [] });
    const result: any = await callerFor(db, 'student_1').reviewQueue({});
    expect(result.items).toEqual([]);
    expect(result.classes).toEqual([]);
  });

  it('lets an admin see every class', async () => {
    const db = fakeDb();
    await callerFor(db, 'admin_1', 'ADMIN').reviewQueue({});
    expect(db.captured.classWhere).toEqual({});
  });
});
