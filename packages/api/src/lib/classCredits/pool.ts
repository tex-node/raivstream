/**
 * The class credit pool (ACAD-1).
 *
 * An instructor moves credits they already own into one pool per class. Students spend from it on work for that class,
 * up to a limit the instructor sets. Every movement is a row in `AcademyCreditEntry`, and SUM(amount) is the balance.
 *
 * Races: every operation here first updates the pool row, which takes its lock, so two operations on one pool run one
 * after the other. The spend also uses the same conditional decrement as `deductCredits`, and the database refuses a
 * negative balance. Lock order is always pool, then allowance, then a personal balance.
 *
 * Nothing in this file reads or changes a student's own credits.
 */
import { randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import type { Prisma, PrismaClient } from '@raivstream/database';

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

/**
 * Everyone in a class shares one row, so a busy lesson queues on it. Prisma's default two seconds is short for that, and
 * a refund that gives up waiting is credits lost.
 */
export const POOL_TX = { maxWait: 15_000, timeout: 20_000 };

export const CLASS_OVER = ['COMPLETED', 'ARCHIVED'];

export type ClassRefusalReason =
  | 'KIDS'
  | 'NOT_A_STUDENT'
  | 'NO_POOL'
  | 'POOL_CLOSED'
  | 'POOL_EMPTY'
  | 'NO_ALLOWANCE'
  | 'LIMIT_REACHED';

const REFUSALS: Record<ClassRefusalReason, string> = {
  KIDS: 'Class credits cannot be used in the kids area.',
  NOT_A_STUDENT: 'You are not a student in this class, so its credits cannot pay for this.',
  NO_POOL: 'This class has no shared credits yet. Ask your instructor.',
  POOL_CLOSED: 'This class’s shared credits have ended.',
  POOL_EMPTY: 'The class does not have enough shared credits left for this. Ask your instructor to add more.',
  NO_ALLOWANCE: 'Your instructor has not given you class credits yet.',
  LIMIT_REACHED: 'This would go over your class credit limit. Ask your instructor for more.',
};

export interface ClassRefusalPayload {
  reason: ClassRefusalReason;
  classId: string;
  required: number;
}

/** Raised instead of falling back to the student's own credits. Nothing has been charged when this is thrown. */
export class ClassCreditRefusal extends TRPCError {
  readonly classCredits: ClassRefusalPayload;
  constructor(reason: ClassRefusalReason, classId: string, required = 0) {
    const classCredits = { reason, classId, required };
    super({
      code: reason === 'KIDS' || reason === 'NOT_A_STUDENT' ? 'FORBIDDEN' : 'PAYMENT_REQUIRED',
      message: `${REFUSALS[reason]} Your own credits were not used.`,
      cause: { classCredits },
    });
    this.classCredits = classCredits;
  }
}

/**
 * Unit tests across the package pass hand-written databases that predate these tables. The generated client always has
 * them, so in the running app this is always true.
 */
export function hasClassCredits(prisma: unknown): boolean {
  return Boolean((prisma as { academyCreditEntry?: unknown } | null)?.academyCreditEntry);
}

const isDuplicate = (error: unknown) => (error as { code?: string } | null)?.code === 'P2002';

/** Takes the pool's row lock, then reads it, so the numbers cannot change until the transaction ends. */
async function lockPool(tx: Tx, poolId: string) {
  await tx.academyCreditPool.update({ where: { id: poolId }, data: { version: { increment: 1 } } });
  return tx.academyCreditPool.findUniqueOrThrow({ where: { id: poolId } });
}

/** Adds `amount` to the pool and writes the matching ledger row. The caller holds the lock. */
async function move(
  tx: Tx,
  poolId: string,
  amount: number,
  entry: Omit<Prisma.AcademyCreditEntryUncheckedCreateInput, 'poolId' | 'amount' | 'balanceBefore' | 'balanceAfter'>,
) {
  const pool = await tx.academyCreditPool.update({ where: { id: poolId }, data: { balance: { increment: amount } } });
  return tx.academyCreditEntry.create({
    data: { ...entry, poolId, amount, balanceBefore: pool.balance - amount, balanceAfter: pool.balance },
  });
}

/** Moves credits from the pool to the owner's own balance, with a row in both ledgers. */
async function returnToOwner(
  tx: Tx,
  pool: { id: string; classId: string; ownerId: string },
  amount: number,
  key: string,
  description: string,
  actorId: string | null,
) {
  await move(tx, pool.id, -amount, { type: 'RETURN', actorId, description, idempotencyKey: key });
  const own = await tx.creditBalance.upsert({
    where: { userId: pool.ownerId },
    create: { userId: pool.ownerId, balance: amount },
    update: { balance: { increment: amount } },
  });
  await tx.creditTransaction.create({
    data: {
      userId: pool.ownerId,
      amount,
      type: 'TRANSFER',
      description,
      referenceId: pool.classId,
      idempotencyKey: key,
      balanceBefore: own.balance - amount,
      balanceAfter: own.balance,
    },
  });
}

// ─── Instructor actions ──────────────────────────────────────────────────────

/** Only the class's own instructor. Course owners, teaching assistants, other instructors and admins are all refused. */
export async function requireClassInstructor(prisma: Db, classId: string, userId: string) {
  const klass = await prisma.academyClass.findUnique({
    where: { id: classId },
    select: { id: true, title: true, instructorId: true, status: true },
  });
  if (!klass || klass.instructorId !== userId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Only the class instructor can manage class credits.' });
  }
  return klass;
}

async function requirePool(prisma: Db, classId: string, userId: string) {
  const klass = await requireClassInstructor(prisma, classId, userId);
  const pool = await prisma.academyCreditPool.findUnique({ where: { classId } });
  if (!pool) throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'Add credits to this class first.' });
  if (pool.ownerId !== userId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Only the instructor who set up these class credits can manage them.' });
  }
  return { klass, pool };
}

/**
 * Moves credits from the instructor's own balance into the class pool, creating the pool the first time. Adding credits
 * to a closed pool opens it again, so ending a class's credits by mistake can be undone.
 */
export async function topUpPool(
  prisma: PrismaClient,
  input: { classId: string; userId: string; amount: number; requestId: string },
): Promise<{ balance: number }> {
  if (!Number.isInteger(input.amount) || input.amount <= 0) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Enter a whole number of credits.' });
  }
  const klass = await requireClassInstructor(prisma, input.classId, input.userId);
  if (CLASS_OVER.includes(klass.status)) {
    throw new TRPCError({ code: 'PRECONDITION_FAILED', message: 'This class has ended, so credits cannot be added to it.' });
  }

  let pool = await prisma.academyCreditPool.findUnique({ where: { classId: input.classId } });
  if (!pool) {
    await prisma.academyCreditPool
      .create({ data: { classId: input.classId, ownerId: input.userId } })
      .catch((error: unknown) => { if (!isDuplicate(error)) throw error; });
    pool = await prisma.academyCreditPool.findUniqueOrThrow({ where: { classId: input.classId } });
  }
  if (pool.ownerId !== input.userId) {
    throw new TRPCError({ code: 'FORBIDDEN', message: 'Only the instructor who set up these class credits can manage them.' });
  }

  const poolId = pool.id;
  const key = `class:topup:${input.classId}:${input.requestId}`;
  const description = `Added to class credits: ${klass.title}`;
  try {
    await prisma.$transaction(async (tx) => {
      const locked = await lockPool(tx, poolId);
      if (await tx.academyCreditEntry.findUnique({ where: { idempotencyKey: key } })) return;
      if (locked.status === 'CLOSED') {
        await tx.academyCreditPool.update({ where: { id: poolId }, data: { status: 'OPEN', closedAt: null } });
      }
      const taken = await tx.creditBalance.updateMany({
        where: { userId: input.userId, balance: { gte: input.amount } },
        data: { balance: { decrement: input.amount } },
      });
      const own = await tx.creditBalance.findUnique({ where: { userId: input.userId } });
      if (taken.count === 0) {
        throw new TRPCError({
          code: 'PAYMENT_REQUIRED',
          message: `You have ${own?.balance ?? 0} credits of your own, so you cannot move ${input.amount}. Buy a credit pack first.`,
        });
      }
      await tx.creditTransaction.create({
        data: {
          userId: input.userId,
          amount: -input.amount,
          type: 'TRANSFER',
          description,
          referenceId: input.classId,
          idempotencyKey: key,
          balanceBefore: own!.balance + input.amount,
          balanceAfter: own!.balance,
        },
      });
      await move(tx, poolId, input.amount, { type: 'TOP_UP', actorId: input.userId, description, idempotencyKey: key });
    }, POOL_TX);
  } catch (error) {
    if (!isDuplicate(error)) throw error;
  }
  const after = await prisma.academyCreditPool.findUniqueOrThrow({ where: { id: poolId } });
  return { balance: after.balance };
}

/** Sets how much each named student may spend. Lowering it never claws back what has been spent. */
export async function setLimits(
  prisma: PrismaClient,
  input: { classId: string; userId: string; studentIds: string[] | 'ALL'; limit: number },
): Promise<{ changed: number }> {
  const { pool } = await requirePool(prisma, input.classId, input.userId);
  return prisma.$transaction(async (tx) => {
    const locked = await lockPool(tx, pool.id);
    const students = await tx.academyClassMembership.findMany({
      where: {
        classId: input.classId,
        role: 'STUDENT',
        status: 'ACTIVE',
        ...(input.studentIds === 'ALL' ? {} : { userId: { in: input.studentIds } }),
      },
      select: { userId: true },
    });
    if (input.studentIds !== 'ALL' && students.length !== new Set(input.studentIds).size) {
      throw new TRPCError({ code: 'BAD_REQUEST', message: 'That person is not an active student in this class.' });
    }
    for (const { userId: studentId } of students) {
      const where = { poolId_studentId: { poolId: pool.id, studentId } };
      const before = await tx.academyCreditAllowance.findUnique({ where });
      if (before?.creditLimit === input.limit) continue;
      await tx.academyCreditAllowance.upsert({
        where,
        create: { poolId: pool.id, studentId, creditLimit: input.limit },
        update: { creditLimit: input.limit },
      });
      await recordLimit(tx, locked, input.userId, studentId, `Limit changed from ${before?.creditLimit ?? 0} to ${input.limit}`);
    }
    return { changed: students.length };
  }, POOL_TX);
}

/** Starts a student's count again from zero, with the same limit. The ledger still shows everything they ever spent. */
export async function resetUsage(
  prisma: PrismaClient,
  input: { classId: string; userId: string; studentId: string },
): Promise<void> {
  const { pool } = await requirePool(prisma, input.classId, input.userId);
  await prisma.$transaction(async (tx) => {
    const locked = await lockPool(tx, pool.id);
    const allowance = await tx.academyCreditAllowance.findUnique({
      where: { poolId_studentId: { poolId: pool.id, studentId: input.studentId } },
    });
    if (!allowance) throw new TRPCError({ code: 'NOT_FOUND', message: 'That student has no class credit limit yet.' });
    await tx.academyCreditAllowance.update({ where: { id: allowance.id }, data: { used: 0, resetAt: new Date() } });
    await recordLimit(tx, locked, input.userId, input.studentId, `Count started again (${allowance.used} used before)`);
  }, POOL_TX);
}

/** A removed student can spend nothing more. Their unused allowance was always in the pool, so it is free for others. */
export async function releaseAllowance(
  prisma: PrismaClient,
  input: { classId: string; actorId: string; studentId: string },
): Promise<void> {
  if (!hasClassCredits(prisma)) return;
  const pool = await prisma.academyCreditPool.findUnique({ where: { classId: input.classId } });
  if (!pool) return;
  await prisma.$transaction(async (tx) => {
    const locked = await lockPool(tx, pool.id);
    const allowance = await tx.academyCreditAllowance.findUnique({
      where: { poolId_studentId: { poolId: pool.id, studentId: input.studentId } },
    });
    if (!allowance || allowance.creditLimit === 0) return;
    await tx.academyCreditAllowance.update({ where: { id: allowance.id }, data: { creditLimit: 0 } });
    const unused = Math.max(0, allowance.creditLimit - allowance.used);
    await recordLimit(tx, locked, input.actorId, input.studentId, `Removed from class: ${unused} unused credits back to the class`);
  }, POOL_TX);
}

async function recordLimit(tx: Tx, pool: { id: string; balance: number }, actorId: string, studentId: string, description: string) {
  await tx.academyCreditEntry.create({
    data: {
      poolId: pool.id,
      type: 'LIMIT',
      amount: 0,
      balanceBefore: pool.balance,
      balanceAfter: pool.balance,
      actorId,
      studentId,
      description,
      idempotencyKey: `class:limit:${randomUUID()}`,
    },
  });
}

/** Ends the class's credits: what is left goes back to the instructor's own balance and students can spend no more. */
export async function closePool(prisma: PrismaClient, input: { classId: string; userId: string }): Promise<{ returned: number }> {
  const { klass, pool } = await requirePool(prisma, input.classId, input.userId);
  return prisma.$transaction(async (tx) => {
    const locked = await lockPool(tx, pool.id);
    if (locked.status === 'CLOSED') return { returned: 0 };
    if (locked.balance > 0) {
      await returnToOwner(tx, locked, locked.balance, `class:return:${randomUUID()}`, `Unused class credits returned: ${klass.title}`, input.userId);
    }
    await tx.academyCreditPool.update({ where: { id: pool.id }, data: { status: 'CLOSED', closedAt: new Date() } });
    return { returned: locked.balance };
  }, POOL_TX);
}

// ─── Spending ────────────────────────────────────────────────────────────────

export interface PoolSpendInput {
  classId: string;
  studentId: string;
  amount: number;
  featureKey: string;
  description: string;
  referenceId: string;
  idempotencyKey: string;
  workId: string;
}

/** Throws the first reason this student cannot spend `required` from this class. Membership first, so an outsider learns nothing else. */
export async function assertCanSpend(db: Db, classId: string, studentId: string, required: number): Promise<{ poolId: string }> {
  const refuse = (reason: ClassRefusalReason) => new ClassCreditRefusal(reason, classId, required);
  const membership = await db.academyClassMembership.findUnique({
    where: { classId_userId: { classId, userId: studentId } },
    select: { role: true, status: true, class: { select: { status: true } } },
  });
  if (!membership || membership.role !== 'STUDENT' || membership.status !== 'ACTIVE') throw refuse('NOT_A_STUDENT');
  const pool = await db.academyCreditPool.findUnique({ where: { classId } });
  if (!pool) throw refuse('NO_POOL');
  if (pool.status !== 'OPEN' || CLASS_OVER.includes(membership.class.status)) throw refuse('POOL_CLOSED');
  const allowance = await db.academyCreditAllowance.findUnique({ where: { poolId_studentId: { poolId: pool.id, studentId } } });
  if (!allowance || allowance.creditLimit === 0) throw refuse('NO_ALLOWANCE');
  if (allowance.used + required > allowance.creditLimit) throw refuse('LIMIT_REACHED');
  if (pool.balance < required) throw refuse('POOL_EMPTY');
  return { poolId: pool.id };
}

/** The pool's `deductCredits`: takes the whole amount or throws, and writes the ledger row in the same transaction. */
export async function spendFromPool(tx: Tx, input: PoolSpendInput): Promise<void> {
  const { poolId } = await assertCanSpend(tx, input.classId, input.studentId, input.amount);
  const taken = await tx.academyCreditPool.updateMany({
    where: { id: poolId, status: 'OPEN', balance: { gte: input.amount } },
    data: { balance: { decrement: input.amount } },
  });
  if (taken.count === 0) throw new ClassCreditRefusal('POOL_EMPTY', input.classId, input.amount);

  // The decrement took the pool's lock. Look again: the limit, the membership or the class may have changed while this waited.
  const allowance = await tx.academyCreditAllowance.findUnique({
    where: { poolId_studentId: { poolId, studentId: input.studentId } },
  });
  const counted = allowance
    ? await tx.academyCreditAllowance.updateMany({
        where: { id: allowance.id, creditLimit: allowance.creditLimit, used: { lte: allowance.creditLimit - input.amount } },
        data: { used: { increment: input.amount } },
      })
    : { count: 0 };
  if (counted.count === 0) throw new ClassCreditRefusal('LIMIT_REACHED', input.classId, input.amount);
  await assertCanSpend(tx, input.classId, input.studentId, 0);

  const pool = await tx.academyCreditPool.findUniqueOrThrow({ where: { id: poolId } });
  await tx.academyCreditEntry.create({
    data: {
      poolId,
      type: 'SPEND',
      amount: -input.amount,
      balanceBefore: pool.balance + input.amount,
      balanceAfter: pool.balance,
      actorId: input.studentId,
      studentId: input.studentId,
      featureKey: input.featureKey,
      description: input.description,
      referenceId: input.referenceId,
      workId: input.workId,
      idempotencyKey: input.idempotencyKey,
    },
  });
  await tagClassWork(tx, input);
}

/** Marks a piece of work as belonging to the class, so its later charges go to the same pool from any screen or device. */
export async function tagClassWork(db: Db, input: { workId: string; classId: string; studentId: string }): Promise<void> {
  await db.academyClassWork.upsert({
    where: { workId: input.workId },
    create: { workId: input.workId, classId: input.classId, studentId: input.studentId },
    update: {},
  });
}

// ─── Refunds ─────────────────────────────────────────────────────────────────

/**
 * Finds the pool charge a refund belongs to, or null when the person's own credits paid.
 *
 * A refund key is its charge key with the operation swapped (see `creditKeys`), which identifies the charge exactly.
 * Two callers use keys of their own; for those, the newest charge with the same reference is the one being refunded.
 */
export async function findPoolCharge(
  db: Db,
  input: { studentId: string; refundKey: string; references: string[] },
) {
  const chargeKey = input.refundKey.replace(':refund:', ':charge:');
  if (chargeKey !== input.refundKey) {
    const exact = await db.academyCreditEntry.findUnique({ where: { idempotencyKey: chargeKey } });
    if (exact) return exact.type === 'SPEND' && exact.studentId === input.studentId ? exact : null;
    if (await db.creditTransaction.findUnique({ where: { idempotencyKey: chargeKey }, select: { id: true } })) return null;
  }
  const where = { referenceId: { in: input.references } };
  const spend = await db.academyCreditEntry.findFirst({
    where: { ...where, type: 'SPEND', studentId: input.studentId },
    orderBy: { createdAt: 'desc' },
  });
  if (!spend) return null;
  const own = await db.creditTransaction.findFirst({
    where: { ...where, userId: input.studentId, type: 'USAGE' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return own && own.createdAt > spend.createdAt ? null : spend;
}

/**
 * Gives a failed job's credits back to the pool they came from. Safe to repeat, and never returns more than was spent.
 * If the class has ended since, the credits go on to the instructor, like the rest of the unused balance did.
 */
export async function refundToPool(
  tx: Tx,
  input: { spendId: string; amount: number; idempotencyKey: string; description: string },
): Promise<number> {
  const { poolId } = await tx.academyCreditEntry.findUniqueOrThrow({ where: { id: input.spendId }, select: { poolId: true } });
  const pool = await lockPool(tx, poolId);
  if (await tx.academyCreditEntry.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true } })) return 0;

  const spend = await tx.academyCreditEntry.findUniqueOrThrow({ where: { id: input.spendId } });
  const amount = Math.min(input.amount, -spend.amount - spend.refundedAmount);
  if (amount <= 0) return 0;

  await tx.academyCreditEntry.update({ where: { id: spend.id }, data: { refundedAmount: { increment: amount } } });
  await move(tx, poolId, amount, {
    type: 'REFUND',
    studentId: spend.studentId,
    featureKey: spend.featureKey,
    description: input.description,
    referenceId: spend.referenceId,
    workId: spend.workId,
    idempotencyKey: input.idempotencyKey,
    spendEntryId: spend.id,
  });

  const allowance = spend.studentId
    ? await tx.academyCreditAllowance.findUnique({ where: { poolId_studentId: { poolId, studentId: spend.studentId } } })
    : null;
  // A charge from before a reset no longer counts against the limit, so its refund must not raise it either.
  if (allowance && !(allowance.resetAt && allowance.resetAt >= spend.createdAt)) {
    await tx.academyCreditAllowance.update({
      where: { id: allowance.id },
      data: { used: Math.max(0, allowance.used - amount) },
    });
  }

  if (pool.status === 'CLOSED' && (await tx.user.findUnique({ where: { id: pool.ownerId }, select: { id: true } }))) {
    await returnToOwner(tx, pool, amount, `class:return:${input.idempotencyKey}`, 'Class credits returned after a failed job', null);
  }
  return amount;
}

// ─── What people see ─────────────────────────────────────────────────────────

export async function instructorOverview(prisma: PrismaClient, input: { classId: string; userId: string }) {
  const klass = await requireClassInstructor(prisma, input.classId, input.userId);
  const [pool, own, members] = await Promise.all([
    prisma.academyCreditPool.findUnique({ where: { classId: input.classId }, include: { allowances: true } }),
    prisma.creditBalance.findUnique({ where: { userId: input.userId }, select: { balance: true } }),
    prisma.academyClassMembership.findMany({
      where: { classId: input.classId },
      orderBy: { joinedAt: 'asc' },
      select: { userId: true, role: true, status: true, user: { select: { displayName: true, username: true } } },
    }),
  ]);
  const byType = new Map<string, number>();
  const net = new Map<string, number>();
  if (pool) {
    const [types, spends] = await Promise.all([
      prisma.academyCreditEntry.groupBy({ by: ['type'], where: { poolId: pool.id }, _sum: { amount: true } }),
      prisma.academyCreditEntry.groupBy({
        by: ['studentId'],
        where: { poolId: pool.id, type: { in: ['SPEND', 'REFUND'] } },
        _sum: { amount: true },
      }),
    ]);
    for (const row of types) byType.set(row.type, row._sum.amount ?? 0);
    for (const row of spends) if (row.studentId) net.set(row.studentId, 0 - (row._sum.amount ?? 0));
  }
  const allowances = new Map((pool?.allowances ?? []).map((row) => [row.studentId, row]));
  const students = members
    // Someone who spent credits stays visible after being removed or made an assistant, or the figures would not add up.
    .filter((member) => (member.role === 'STUDENT' && member.status === 'ACTIVE') || net.has(member.userId))
    .map((member) => {
      const allowance = allowances.get(member.userId);
      const active = member.role === 'STUDENT' && member.status === 'ACTIVE';
      const limit = active ? allowance?.creditLimit ?? 0 : 0;
      const used = allowance?.used ?? 0;
      return {
        studentId: member.userId,
        displayName: member.user.displayName,
        username: member.user.username,
        active,
        limit,
        used,
        remaining: Math.max(0, limit - used),
        spentInTotal: net.get(member.userId) ?? 0,
      };
    });
  const total = (type: string) => Math.abs(byType.get(type) ?? 0);
  return {
    classId: klass.id,
    classOver: CLASS_OVER.includes(klass.status),
    status: (pool?.status ?? 'NONE') as 'NONE' | 'OPEN' | 'CLOSED',
    balance: pool?.balance ?? 0,
    ownBalance: own?.balance ?? 0,
    added: total('TOP_UP'),
    spent: total('SPEND') - total('REFUND'),
    returned: total('RETURN'),
    stillAllowed: students.reduce((sum, student) => sum + student.remaining, 0),
    students,
  };
}

export async function poolHistory(
  prisma: PrismaClient,
  input: { classId: string; userId: string; cursor?: string; limit: number },
) {
  await requireClassInstructor(prisma, input.classId, input.userId);
  const pool = await prisma.academyCreditPool.findUnique({ where: { classId: input.classId }, select: { id: true } });
  if (!pool) return { items: [], nextCursor: null };
  const rows = await prisma.academyCreditEntry.findMany({
    where: { poolId: pool.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: input.limit + 1,
    ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
    select: { id: true, type: true, amount: true, balanceAfter: true, description: true, studentId: true, createdAt: true },
  });
  const page = rows.slice(0, input.limit);
  const ids = [...new Set(page.flatMap((row) => (row.studentId ? [row.studentId] : [])))];
  const people = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, displayName: true } });
  const names = new Map(people.map((person) => [person.id, person.displayName]));
  return {
    items: page.map(({ studentId, ...row }) => ({
      ...row,
      student: studentId ? names.get(studentId) ?? 'Deleted account' : null,
    })),
    nextCursor: rows.length > input.limit ? page[page.length - 1]!.id : null,
  };
}

/** A student's own view: their limit and use, and nothing about anyone else's. Null = not a student in this class. */
export async function studentView(prisma: PrismaClient, input: { classId: string; userId: string }) {
  const membership = await prisma.academyClassMembership.findUnique({
    where: { classId_userId: { classId: input.classId, userId: input.userId } },
    select: { role: true, status: true, class: { select: { title: true, status: true } } },
  });
  if (!membership || membership.role !== 'STUDENT' || membership.status !== 'ACTIVE') return null;
  const pool = await prisma.academyCreditPool.findUnique({
    where: { classId: input.classId },
    include: { allowances: { where: { studentId: input.userId } } },
  });
  const open = pool?.status === 'OPEN' && !CLASS_OVER.includes(membership.class.status);
  const allowance = pool?.allowances[0];
  const limit = allowance?.creditLimit ?? 0;
  const used = allowance?.used ?? 0;
  return {
    classId: input.classId,
    title: membership.class.title,
    open,
    limit,
    used,
    // What can really be spent now: the class may hold less than this student's limit.
    available: open ? Math.min(Math.max(0, limit - used), pool.balance) : 0,
  };
}
