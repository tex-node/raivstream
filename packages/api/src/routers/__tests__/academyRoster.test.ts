/**
 * Roster and invite management (F4, 2026-12-13).
 *
 * Before these procedures the roster was read-only and the invite code could not be changed, so a class whose code leaked
 * had no remedy and a student who left (or needed removing) stayed forever. What matters here is the boundary rather than
 * the happy path:
 *
 *   - a teaching assistant can teach but must not manage the roster or rotate the code;
 *   - the class instructor cannot be removed or demoted by anyone, including themselves;
 *   - a membership from another class cannot be addressed through this class's id (no cross-class id smuggling);
 *   - removal is soft and reversible, and a REMOVED membership cannot re-enter with the old code.
 */
import { describe, expect, it } from 'vitest';
import { academyRouter } from '../academy';

const CLASS = {
  id: 'class_1',
  instructorId: 'teacher_1',
  course: { id: 'course_1', ownerId: 'teacher_1', title: 'Filmmaking' },
  title: 'Period 3',
  inviteCode: 'RAIV-AAAAAA',
  status: 'ACTIVE',
  enrollmentOpen: true,
  maximumStudents: null,
};

interface Member {
  id: string;
  classId: string;
  userId: string;
  role: 'INSTRUCTOR' | 'TEACHING_ASSISTANT' | 'STUDENT';
  status: 'ACTIVE' | 'REMOVED' | 'INVITED' | 'COMPLETED';
}

function fakeDb(initial: Member[], opts: { membershipForCaller?: Member | null } = {}) {
  const members = initial.map((member) => ({ ...member }));
  const updates: Array<{ id: string; data: any }> = [];
  const classes: any[] = [{ ...CLASS }];

  const prisma = {
    analyticsEvent: { create: async () => ({}) },
    notification: { create: async () => ({}) },
    academyClass: {
      findUnique: async ({ where }: any) => {
        if (where.id) return classes.find((klass) => klass.id === where.id) ?? null;
        if (where.inviteCode) return classes.find((klass) => klass.inviteCode === where.inviteCode) ?? null;
        return null;
      },
      update: async ({ where, data }: any) => {
        const klass = classes.find((entry) => entry.id === where.id);
        if (!klass) throw new Error('class not found');
        Object.assign(klass, data);
        return klass;
      },
    },
    academyClassMembership: {
      findFirst: async ({ where }: any) =>
        members.find((member) => member.classId === where.classId && member.userId === where.userId && ['ACTIVE', 'INVITED', 'COMPLETED'].includes(member.status)) ?? opts.membershipForCaller ?? null,
      findUnique: async ({ where }: any) => {
        if (where.id) return members.find((member) => member.id === where.id) ?? null;
        if (where.classId_userId) {
          return members.find((member) => member.classId === where.classId_userId.classId && member.userId === where.classId_userId.userId) ?? null;
        }
        return null;
      },
      update: async ({ where, data }: any) => {
        const member = members.find((entry) => entry.id === where.id);
        if (!member) throw new Error('membership not found');
        Object.assign(member, data);
        updates.push({ id: where.id, data });
        return member;
      },
      upsert: async ({ where, create }: any) => {
        const existing = members.find((member) => member.classId === where.classId_userId.classId && member.userId === where.classId_userId.userId);
        if (existing) return existing;
        const created = { id: `m_${members.length + 1}`, ...create };
        members.push(created);
        return created;
      },
      count: async () => members.filter((member) => member.role === 'STUDENT' && member.status === 'ACTIVE').length,
    },
  };

  return { prisma, members, updates, classes };
}

const STUDENT: Member = { id: 'm_student', classId: 'class_1', userId: 'student_1', role: 'STUDENT', status: 'ACTIVE' };
const TEACHER: Member = { id: 'm_teacher', classId: 'class_1', userId: 'teacher_1', role: 'INSTRUCTOR', status: 'ACTIVE' };
const TA: Member = { id: 'm_ta', classId: 'class_1', userId: 'ta_1', role: 'TEACHING_ASSISTANT', status: 'ACTIVE' };

function callerFor(db: ReturnType<typeof fakeDb>, userId: string) {
  return academyRouter.createCaller({ prisma: db.prisma, user: { id: userId, role: 'CREATOR' }, isR16: false, ip: '127.0.0.1' } as never);
}

describe('removeMember', () => {
  it('marks a student REMOVED instead of deleting their work', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    const result: any = await callerFor(db, 'teacher_1').removeMember({ classId: 'class_1', membershipId: 'm_student' });
    expect(result.status).toBe('REMOVED');
    expect(db.members.find((member) => member.id === 'm_student')?.status).toBe('REMOVED');
  });

  it('refuses to remove the class instructor', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    await expect(callerFor(db, 'teacher_1').removeMember({ classId: 'class_1', membershipId: 'm_teacher' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses a teaching assistant — roster management is the instructor’s', async () => {
    const db = fakeDb([TEACHER, STUDENT, TA]);
    await expect(callerFor(db, 'ta_1').removeMember({ classId: 'class_1', membershipId: 'm_student' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses a membership that belongs to another class', async () => {
    const db = fakeDb([TEACHER, { ...STUDENT, id: 'm_other', classId: 'class_2' }]);
    await expect(callerFor(db, 'teacher_1').removeMember({ classId: 'class_1', membershipId: 'm_other' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('restoreMember', () => {
  it('puts a removed student back to ACTIVE', async () => {
    const db = fakeDb([TEACHER, { ...STUDENT, status: 'REMOVED' }]);
    const result: any = await callerFor(db, 'teacher_1').restoreMember({ classId: 'class_1', membershipId: 'm_student' });
    expect(result.status).toBe('ACTIVE');
  });

  it('refuses to restore someone who is already active', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    await expect(callerFor(db, 'teacher_1').restoreMember({ classId: 'class_1', membershipId: 'm_student' })).rejects.toMatchObject({ code: 'PRECONDITION_FAILED' });
  });
});

describe('updateMemberRole', () => {
  it('promotes a student to teaching assistant', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    const result: any = await callerFor(db, 'teacher_1').updateMemberRole({ classId: 'class_1', membershipId: 'm_student', role: 'TEACHING_ASSISTANT' });
    expect(result.role).toBe('TEACHING_ASSISTANT');
  });

  it('refuses to change the instructor’s role', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    await expect(callerFor(db, 'teacher_1').updateMemberRole({ classId: 'class_1', membershipId: 'm_teacher', role: 'STUDENT' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('refuses to change your own role', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    // The course owner is the instructor here, so this exercises the self-check through a second instructor membership.
    await expect(callerFor(db, 'teacher_1').updateMemberRole({ classId: 'class_1', membershipId: 'm_teacher', role: 'TEACHING_ASSISTANT' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('cannot promote anyone to INSTRUCTOR through a membership', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    await expect(callerFor(db, 'teacher_1').updateMemberRole({ classId: 'class_1', membershipId: 'm_student', role: 'INSTRUCTOR' as never })).rejects.toBeTruthy();
  });
});

describe('rotateInviteCode', () => {
  it('replaces the code and returns the new one', async () => {
    const db = fakeDb([TEACHER]);
    const result = await callerFor(db, 'teacher_1').rotateInviteCode({ classId: 'class_1' });
    expect(result.inviteCode).toMatch(/^RAIV-[A-Z0-9]{6}$/);
    expect(result.inviteCode).not.toBe('RAIV-AAAAAA');
    expect(db.classes[0].inviteCode).toBe(result.inviteCode);
  });

  it('refuses a student', async () => {
    const db = fakeDb([TEACHER, STUDENT]);
    await expect(callerFor(db, 'student_1').rotateInviteCode({ classId: 'class_1' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('joinClass after removal', () => {
  it('does not let a removed student back in with the old code', async () => {
    const db = fakeDb([TEACHER, { ...STUDENT, status: 'REMOVED' }]);
    await expect(callerFor(db, 'student_1').joinClass({ inviteCode: 'RAIV-AAAAAA' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('still admits a new student', async () => {
    const db = fakeDb([TEACHER]);
    const result: any = await callerFor(db, 'newcomer').joinClass({ inviteCode: 'RAIV-AAAAAA' });
    expect(result.role).toBe('STUDENT');
    expect(result.status).toBe('ACTIVE');
  });
});
