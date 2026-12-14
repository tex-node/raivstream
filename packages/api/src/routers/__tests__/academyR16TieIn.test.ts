/**
 * Academy ↔ R16 tie-in (2026-12-14).
 *
 * R16 students are in Academy classes, but the kid product had no way to see their work: the only list was the class page,
 * which is a staff surface. `myAssignments` is the child's list, and the R16 submit guard is the tie-in's other half — work
 * handed in from the kids product has to be a kids story, or an unfiltered GENERAL project could enter a classroom through
 * the child's own hand.
 */
import { describe, expect, it } from 'vitest';
import { academyRouter } from '../academy';

const CLASS = {
  id: 'class_1',
  instructorId: 'teacher_1',
  title: 'Period 3',
  status: 'ACTIVE',
  enrollmentOpen: true,
  maximumStudents: null,
  course: { id: 'course_1', ownerId: 'teacher_1', title: 'Filmmaking' },
};

const STUDENT_MEMBERSHIP = { id: 'm1', classId: 'class_1', userId: 'student_1', role: 'STUDENT', status: 'ACTIVE' };

const ASSIGNMENTS = [
  {
    id: 'a1',
    classId: 'class_1',
    title: 'A dog goes to school',
    brief: 'Make a short story about a dog at school.',
    instructions: null,
    dueAt: new Date(Date.now() + 86_400_000),
    status: 'PUBLISHED',
    maximumScore: 100,
    allowResubmission: true,
    createdAt: new Date(),
    class: { id: 'class_1', name: 'Period 3' },
  },
  {
    id: 'a2',
    classId: 'class_1',
    title: 'My hero',
    brief: 'Introduce your hero.',
    instructions: null,
    dueAt: new Date(Date.now() - 86_400_000),
    status: 'PUBLISHED',
    maximumScore: 100,
    allowResubmission: true,
    createdAt: new Date(),
    class: { id: 'class_1', name: 'Period 3' },
  },
];

const SUBMISSIONS = [
  { id: 's1', assignmentId: 'a2', studentId: 'student_1', status: 'GRADED', attemptNumber: 1, submittedAt: new Date(), score: 88 },
];

const KIDS_PROJECT = {
  id: 'proj_kids',
  audienceMode: 'KIDS',
  title: 'A dog goes to school',
  chapters: [],
  characterMemory: [],
  sceneSeeds: [],
  storyDna: null,
  sequences: [],
};

const GENERAL_PROJECT = { ...KIDS_PROJECT, id: 'proj_general', audienceMode: 'GENERAL' };

function fakeDb(options: { projects?: Record<string, any>; membership?: any | null } = {}) {
  const projects = options.projects ?? { proj_kids: KIDS_PROJECT, proj_general: GENERAL_PROJECT };
  const created: any[] = [];
  const prisma = {
    analyticsEvent: { create: async () => ({}) },
    notification: { create: async () => ({}) },
    academyClass: { findUnique: async () => CLASS },
    academyClassMembership: {
      findMany: async () => (options.membership === null ? [] : [STUDENT_MEMBERSHIP]),
      findUnique: async () => (options.membership === null ? null : STUDENT_MEMBERSHIP),
      findFirst: async () => (options.membership === null ? null : STUDENT_MEMBERSHIP),
    },
    academyAssignment: {
      findMany: async () => ASSIGNMENTS,
      findUnique: async ({ where }: any) => ASSIGNMENTS.find((assignment) => assignment.id === where.id) ?? null,
    },
    academySubmission: {
      findMany: async () => SUBMISSIONS,
      findFirst: async () => null,
      create: async ({ data }: any) => {
        created.push(data);
        return { id: 'new_submission', ...data };
      },
      update: async ({ data }: any) => ({ id: 'existing', ...data }),
    },
    storyProject: {
      findFirst: async ({ where }: any) => projects[where.id] ?? null,
    },
  };
  return { prisma, created };
}

function caller(prisma: any, opts: { isR16?: boolean; userId?: string; role?: string } = {}) {
  return academyRouter.createCaller({
    prisma,
    user: { id: opts.userId ?? 'student_1', role: opts.role ?? 'VIEWER', displayName: 'Ada', username: 'ada', email: 'ada@example.com' },
    isR16: opts.isR16 ?? false,
  } as never);
}

describe('academy.myAssignments', () => {
  it('lists the student’s published work with their latest attempt and a past-due flag', async () => {
    const { prisma } = fakeDb();
    const result = await caller(prisma).myAssignments();

    expect(result.assignments).toHaveLength(2);
    expect(result.assignments[0].title).toBe('A dog goes to school');
    expect(result.assignments[0].pastDue).toBe(false);
    expect(result.assignments[1].pastDue).toBe(true);
    expect(result.assignments[1].submission).toMatchObject({ status: 'GRADED', score: 88 });
  });

  it('returns nothing for someone who is not a student in any class', async () => {
    const { prisma } = fakeDb({ membership: null });
    const result = await caller(prisma, { role: 'ADMIN' }).myAssignments();
    expect(result.assignments).toEqual([]);
  });
});

describe('academy.submitAssignment on R16', () => {
  it('refuses a GENERAL project from the kids product', async () => {
    const { prisma, created } = fakeDb();
    await expect(caller(prisma, { isR16: true }).submitAssignment({ assignmentId: 'a1', projectId: 'proj_general' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringMatching(/kids stories only/i),
    });
    expect(created).toHaveLength(0);
  });

  it('accepts a KIDS project', async () => {
    const { prisma, created } = fakeDb();
    const result = await caller(prisma, { isR16: true }).submitAssignment({ assignmentId: 'a1', projectId: 'proj_kids' });
    expect(result).toMatchObject({ projectId: 'proj_kids' });
    expect(created).toHaveLength(1);
  });

  it('leaves the adult surface able to hand in a GENERAL project', async () => {
    const { prisma, created } = fakeDb();
    await caller(prisma, { isR16: false }).submitAssignment({ assignmentId: 'a1', projectId: 'proj_general' });
    expect(created).toHaveLength(1);
  });
});
