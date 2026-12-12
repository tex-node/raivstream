/**
 * `getClass.viewerRole` (2026-12-12).
 *
 * The class page gates assignment authoring on this field. If it were dropped or mis-set, the UI would simply stop offering
 * "New Assignment" — a silent regression with no error anywhere, which is exactly the class of failure that needs a test
 * rather than a manual click. The assertions use the same `requireClassAccess` path the mutations use: instructor by
 * `instructorId` or course ownership, otherwise the membership role.
 */
import { describe, expect, it } from 'vitest';
import { academyRouter } from '../academy';

const CLASS = {
  id: 'class_1',
  instructorId: 'teacher_1',
  course: { id: 'course_1', ownerId: 'teacher_1', title: 'Filmmaking' },
  title: 'Period 3',
  inviteCode: 'ABC123',
  status: 'ACTIVE',
  memberships: [],
  assignments: [],
};

function db(membership: { role: string; status: string } | null) {
  return {
    academyClass: {
      findUnique: async () => CLASS,
    },
    academyClassMembership: {
      findFirst: async () => membership,
    },
  };
}

function callerFor(userId: string, membership: { role: string; status: string } | null, role: 'CREATOR' | 'ADMIN' = 'CREATOR') {
  return academyRouter.createCaller({
    prisma: db(membership),
    user: { id: userId, role, username: userId },
    isR16: false,
    ip: '127.0.0.1',
  } as never);
}

describe('academy.getClass viewerRole', () => {
  it('reports INSTRUCTOR for the class instructor', async () => {
    const result = await callerFor('teacher_1', null).getClass({ classId: 'class_1' });
    expect(result.viewerRole).toBe('INSTRUCTOR');
  });

  it('reports INSTRUCTOR for the course owner who is not the class instructor', async () => {
    const result = await callerFor('teacher_1', { role: 'STUDENT', status: 'ACTIVE' }).getClass({ classId: 'class_1' });
    expect(result.viewerRole).toBe('INSTRUCTOR');
  });

  it('reports the membership role for a student', async () => {
    const result = await callerFor('student_9', { role: 'STUDENT', status: 'ACTIVE' }).getClass({ classId: 'class_1' });
    expect(result.viewerRole).toBe('STUDENT');
  });

  it('reports TEACHING_ASSISTANT for an assistant', async () => {
    const result = await callerFor('ta_2', { role: 'TEACHING_ASSISTANT', status: 'ACTIVE' }).getClass({ classId: 'class_1' });
    expect(result.viewerRole).toBe('TEACHING_ASSISTANT');
  });

  it('refuses a caller with no membership', async () => {
    await expect(callerFor('stranger', null).getClass({ classId: 'class_1' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('still returns the class payload the page renders', async () => {
    const result = await callerFor('teacher_1', null).getClass({ classId: 'class_1' });
    expect(result.title).toBe('Period 3');
    expect(result.inviteCode).toBe('ABC123');
    expect(result.course.title).toBe('Filmmaking');
  });
});
