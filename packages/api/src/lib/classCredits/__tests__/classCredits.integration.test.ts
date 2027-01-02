/**
 * Class credits against a real PostgreSQL (disposable localhost:5433 cluster, never the server).
 *
 * The questions: can a pool or a limit ever be overspent, can a student's own credits ever be used without being asked
 * for, does every refund go back where it came from, and does the ledger still add up at the end of each test.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@raivstream/database';
import { z } from 'zod';
import { appRouter } from '../../../index';
import { publicProcedure, protectedProcedure, router, type Context } from '../../../trpc';
import { deductCredits, MODEL_FEATURE_KEY, refundCredits, releaseCredits, reserveCredits, settleCredits } from '../../credits';
import { creditKeys } from '../../credits/idempotencyKeys';
import { nextChargeAttempt } from '../../credits/attempts';
import { processProviderWebhook } from '../../mediaProviders/webhookProcessing';
import { buildCreativePlan } from '../../creative/production/plan';
import { productionPlanService } from '../../creative/production/service';
import { runCreativeProduction } from '../../creative/production/runner';

const TEST_DB_URL = 'postgresql://postgres@127.0.0.1:5433/raivstream_phase6d_test';
const FEATURE = 'generate:flux';
const COST = 80;

let db: PrismaClient;
let ready = false;
let n = 0;
let teacher: string, otherTeacher: string, courseOwner: string, ada: string, bisi: string, classId: string;

const OWN = 1_000;

/** Prisma cannot describe these rules, so a database built from the schema alone is missing them. Taken from the migration itself. */
async function applyMigrationRules() {
  const sql = readFileSync(join(__dirname, '../../../../../database/migrations/20270107120000_class_credits/migration.sql'), 'utf8');
  const rules = [...sql.matchAll(/CREATE TABLE IF NOT EXISTS "(\w+)" \(([\s\S]*?)\n\);/g)].flatMap(([, table, body]) =>
    [...body!.matchAll(/CONSTRAINT "(\w+)" CHECK \(.*\)/g)].map(([rule, name]) => ({ table, rule, name })));
  expect(rules).toHaveLength(2);
  for (const { table, rule, name } of rules) {
    await db.$executeRawUnsafe(`ALTER TABLE "${table}" DROP CONSTRAINT IF EXISTS "${name}", ADD ${rule}`);
  }
}

/** A stand-in for the charging procedures: same tiers and the same credit functions as the real ones. */
const probe = router({
  charge: protectedProcedure
    .input(z.object({ key: z.string(), projectId: z.string().optional(), jobId: z.string().optional(), characterId: z.string().optional() }))
    .mutation(({ ctx, input }) =>
      deductCredits(ctx.prisma, ctx.user.id, FEATURE, `ref-${input.key}`, 'A picture', creditKeys.sceneImage.charge(input.key))),
  /** Hides the reason, as the creative pages do. */
  hidden: protectedProcedure.input(z.object({ key: z.string() })).mutation(async ({ ctx, input }) => {
    try {
      return await deductCredits(ctx.prisma, ctx.user.id, FEATURE, `ref-${input.key}`, 'A picture', creditKeys.sceneImage.charge(input.key));
    } catch {
      throw new Error('Narration failed.');
    }
  }),
  reserve: protectedProcedure.input(z.object({ key: z.string() })).mutation(({ ctx, input }) =>
    reserveCredits(ctx.prisma, { userId: ctx.user.id, featureKey: FEATURE, amount: COST, idempotencyKey: input.key, referenceId: input.key })),
  produce: protectedProcedure.input(z.object({ projectId: z.string() })).mutation(({ ctx, input }) =>
    productionPlanService.produce(ctx.prisma, { ...input, userId: ctx.user.id }, { enqueue: async () => undefined } as never)),
  guest: publicProcedure.mutation(({ ctx }) => deductCredits(ctx.prisma, ada, FEATURE, 'guest', 'Guest', `guest-${n}`)),
});

function context(userId: string | null, extra: Partial<Context> = {}): Context {
  return {
    prisma: db,
    userId,
    user: userId ? ({ id: userId, role: 'CREATOR', username: 'x', displayName: 'X' } as never) : null,
    ...extra,
  };
}
const app = (userId: string | null, extra?: Partial<Context>) => appRouter.createCaller(context(userId, extra));
const spend = (userId: string | null, extra?: Partial<Context>) => probe.createCaller(context(userId, extra));
const inClass = (userId: string) => spend(userId, { classId });

const own = async (userId: string) => (await db.creditBalance.findUnique({ where: { userId } }))?.balance ?? 0;
const pool = () => db.academyCreditPool.findUniqueOrThrow({ where: { classId } });
const allowance = async (studentId: string) =>
  db.academyCreditAllowance.findUniqueOrThrow({ where: { poolId_studentId: { poolId: (await pool()).id, studentId } } });
const reason = (promise: Promise<unknown>) =>
  promise.then(() => 'PAID', (error) => error?.cause?.classCredits?.reason ?? error?.classCredits?.reason ?? error?.code ?? String(error));
const key = () => `k${(n += 1)}`;

async function user(name: string) {
  const row = await db.user.create({ data: { email: `${name}@test.local`, username: name, displayName: name } });
  await db.creditBalance.create({ data: { userId: row.id, balance: OWN } });
  await db.creditTransaction.create({
    data: { userId: row.id, amount: OWN, type: 'PURCHASE', idempotencyKey: `seed-${row.id}`, balanceBefore: 0, balanceAfter: OWN },
  });
  return row.id;
}
const topUp = (amount: number, requestId = `request-${key()}`) => app(teacher).classCredits.topUp({ classId, amount, requestId });
const limit = (studentId: string, credits: number) => app(teacher).classCredits.setLimit({ classId, students: [studentId], limit: credits });

describe('class credits (real database)', () => {
  beforeAll(async () => {
    for (const flag of ['RAIVSTREAM_5_ENABLED', 'RAIVSTREAM_5_PREVIEW_ENABLED', 'RAIVSTREAM_5_PRODUCTION_ENABLED', 'RAIVSTREAM_5_CREATE_ENABLED']) process.env[flag] = 'true';
    db = new PrismaClient({ datasources: { db: { url: TEST_DB_URL } }, log: [] });
    try {
      await db.$queryRaw`SELECT 1`;
      ready = true;
    } catch {
      console.warn('[class credits] Test database not reachable: every test is skipped.');
    }
    if (ready) await applyMigrationRules();
  });
  afterAll(() => db.$disconnect());

  beforeEach(async (test) => {
    if (!ready) return test.skip();
    await db.$executeRaw`TRUNCATE "users", "creative_projects", "creative_production_runs", "credit_operations", "generation_jobs", "academy_credit_pools", "academy_class_work", "feature_credit_rates" CASCADE`;
    await db.featureCreditRate.createMany({
      data: [FEATURE, MODEL_FEATURE_KEY.FLUX2, MODEL_FEATURE_KEY.H3_MAX].map((featureKey) => ({ featureKey, creditsPerUnit: COST, isActive: true })),
    });
    [teacher, otherTeacher, courseOwner, ada, bisi] = [
      await user('teacher'), await user('otherteacher'), await user('courseowner'), await user('ada'), await user('bisi'),
    ];
    const course = await db.academyCourse.create({ data: { ownerId: courseOwner, title: 'Course' } });
    const klass = await db.academyClass.create({ data: { courseId: course.id, title: 'Class 1', instructorId: teacher, inviteCode: `RAIV-${key()}` } });
    classId = klass.id;
    await db.academyClassMembership.createMany({
      data: [ada, bisi].map((userId) => ({ classId, userId, role: 'STUDENT' as const })),
    });
  });

  // After every test: both ledgers add up, each row follows from the one before it, and nothing is below zero.
  afterEach(async () => {
    if (!ready) return;
    for (const row of await db.creditBalance.findMany()) {
      const sum = await db.creditTransaction.aggregate({ where: { userId: row.userId }, _sum: { amount: true } });
      expect(sum._sum.amount ?? 0).toBe(row.balance);
      expect(row.balance).toBeGreaterThanOrEqual(0);
    }
    for (const row of await db.academyCreditPool.findMany({ include: { entries: true } })) {
      expect(row.entries.reduce((sum, entry) => sum + entry.amount, 0)).toBe(row.balance);
      expect(row.entries.every((entry) => entry.balanceBefore + entry.amount === entry.balanceAfter && entry.balanceAfter >= 0)).toBe(true);
    }
  });

  describe('adding credits', () => {
    it('moves the instructor’s own credits, recorded in both ledgers, once per request', async () => {
      await topUp(600, 'same-request');
      await topUp(600, 'same-request');
      await Promise.all([topUp(100, 'racing-request'), topUp(100, 'racing-request'), topUp(100, 'racing-request')]);
      expect(await own(teacher)).toBe(OWN - 700);
      expect((await pool()).balance).toBe(700);
      expect(await db.creditTransaction.count({ where: { userId: teacher, type: 'TRANSFER' } })).toBe(2);
    });

    it('refuses more than the instructor has, and concurrent top-ups cannot overspend', async () => {
      expect(await reason(topUp(OWN + 1))).toBe('PAYMENT_REQUIRED');
      const results = await Promise.all([1, 2, 3, 4].map(() => reason(topUp(400))));
      expect(results.filter((result) => result === 'PAID')).toHaveLength(2);
      expect(await own(teacher)).toBe(200);
    });

    it('is only for the class instructor', async () => {
      await topUp(500);
      await db.academyClassMembership.create({ data: { classId, userId: otherTeacher, role: 'TEACHING_ASSISTANT' } });
      for (const person of [ada, otherTeacher, courseOwner]) {
        const calls = app(person).classCredits;
        for (const call of [
          calls.topUp({ classId, amount: 10, requestId: 'x'.repeat(10) }),
          calls.setLimit({ classId, students: 'ALL', limit: 10 }),
          calls.resetUsage({ classId, studentId: ada }),
          calls.close({ classId }),
          calls.overview({ classId }),
          calls.history({ classId }),
        ]) expect(await reason(call)).toBe('FORBIDDEN');
      }
      expect(await reason(app(null).classCredits.topUp({ classId, amount: 10, requestId: 'x'.repeat(10) }))).toBe('UNAUTHORIZED');
      expect((await pool()).balance).toBe(500);
    });
  });

  describe('spending', () => {
    it('charges the pool and the student’s limit, and not the student', async () => {
      await topUp(500);
      await limit(ada, 200);
      expect(await inClass(ada).charge({ key: 'a', projectId: 'story-1' })).toBe(COST);
      expect([(await pool()).balance, (await allowance(ada)).used, await own(ada)]).toEqual([420, COST, OWN]);
      const entry = await db.academyCreditEntry.findFirstOrThrow({ where: { type: 'SPEND' } });
      expect(entry).toMatchObject({ studentId: ada, workId: 'story-1', featureKey: FEATURE, amount: -COST });
    });

    it('is charged once when the same request is repeated or races itself', async () => {
      await topUp(500);
      await limit(ada, 500);
      await Promise.all([1, 2, 3, 4, 5].map(() => inClass(ada).charge({ key: 'same', projectId: 'p' })));
      await inClass(ada).charge({ key: 'same', projectId: 'p' });
      expect((await pool()).balance).toBe(420);
    });

    it('never uses the student’s own credits when the class cannot pay', async () => {
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('NO_POOL');
      await topUp(100);
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('NO_ALLOWANCE');
      await limit(ada, COST - 1);
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('LIMIT_REACHED');
      await limit(ada, 500);
      await inClass(ada).charge({ key: key() });
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('POOL_EMPTY');
      expect(await reason(inClass(otherTeacher).charge({ key: key() }))).toBe('NOT_A_STUDENT');
      expect(await reason(inClass(teacher).charge({ key: key() }))).toBe('NOT_A_STUDENT');
      expect([await own(ada), await own(otherTeacher)]).toEqual([OWN, OWN]);
    });

    it('reports the reason even when the page’s own code hides it', async () => {
      expect(await reason(inClass(ada).hidden({ key: key() }))).toBe('NO_POOL');
    });

    it('keeps class work on the class from any screen, and uses own credits only for the action they were chosen for', async () => {
      await topUp(COST);
      await limit(ada, 500);
      await inClass(ada).charge({ key: key(), projectId: 'story' });
      // No class chosen on this device, but the story belongs to the class: refused, not charged to Ada.
      expect(await reason(spend(ada).charge({ key: key(), projectId: 'story' }))).toBe('POOL_EMPTY');
      expect(await reason(spend(ada, { ownCreditsFor: 'somethingElse' }).charge({ key: key(), projectId: 'story' }))).toBe('POOL_EMPTY');
      expect(await own(ada)).toBe(OWN);
      await spend(ada, { ownCreditsFor: 'charge', classId }).charge({ key: key(), projectId: 'story' });
      expect(await own(ada)).toBe(OWN - COST);
      // Choosing once does not stick.
      expect(await reason(spend(ada, { classId }).charge({ key: key(), projectId: 'story' }))).toBe('POOL_EMPTY');
      // Work that is not for a class is unchanged.
      await spend(ada).charge({ key: key(), projectId: 'my-own-story' });
      expect(await own(ada)).toBe(OWN - 2 * COST);
    });

    it('finds the story behind a character, so that charge is not missed', async () => {
      await topUp(COST);
      await limit(ada, 500);
      const story = await db.storyProject.create({ data: { userId: ada, title: 'T', originalIdea: 'i' } as never });
      const character = await db.storyCharacterMemory.create({ data: { projectId: story.id, name: 'Max' } as never });
      await inClass(ada).charge({ key: key(), projectId: story.id });
      expect(await reason(spend(ada).charge({ key: key(), characterId: character.id }))).toBe('POOL_EMPTY');
    });

    it('two students cannot both spend the last credits', async () => {
      await topUp(COST * 3);
      await limit(ada, 10_000);
      await limit(bisi, 10_000);
      const results = await Promise.all(Array.from({ length: 12 }, (_, i) => reason(inClass(i % 2 ? ada : bisi).charge({ key: key(), projectId: `p${i}` }))));
      expect(results.filter((result) => result === 'PAID')).toHaveLength(3);
      expect(new Set(results)).toEqual(new Set(['PAID', 'POOL_EMPTY']));
      expect((await pool()).balance).toBe(0);
    });

    it('one student cannot pass their limit by sending jobs together', async () => {
      await topUp(1_000);
      await limit(ada, COST * 2);
      const results = await Promise.all(Array.from({ length: 10 }, () => reason(inClass(ada).charge({ key: key(), projectId: 'p' }))));
      expect(results.filter((result) => result === 'PAID')).toHaveLength(2);
      expect((await allowance(ada)).used).toBe(COST * 2);
    });

    it('the database itself refuses a pool below zero', async () => {
      await topUp(10);
      await expect(db.academyCreditPool.update({ where: { classId }, data: { balance: -1 } })).rejects.toThrow();
    });
  });

  describe('kids area and guests', () => {
    it('cannot spend, see or manage class credits from the kids site, or on a kids story', async () => {
      await topUp(500);
      await limit(ada, 500);
      expect(await reason(spend(ada, { classId, isR16: true }).charge({ key: key() }))).toBe('KIDS');
      await inClass(ada).charge({ key: key(), projectId: 'class-story' });
      expect(await reason(spend(ada, { isR16: true }).charge({ key: key(), projectId: 'class-story' }))).toBe('KIDS');
      const kids = await db.storyProject.create({ data: { userId: ada, title: 'T', originalIdea: 'i', audienceMode: 'KIDS' } as never });
      expect(await reason(inClass(ada).charge({ key: key(), projectId: kids.id }))).toBe('KIDS');
      expect(await reason(app(ada, { isR16: true }).classCredits.mine({ classId }))).toBe('FORBIDDEN');
      expect(await reason(app(teacher, { isR16: true }).classCredits.topUp({ classId, amount: 1, requestId: 'x'.repeat(10) }))).toBe('FORBIDDEN');
      expect([(await pool()).balance, await own(ada)]).toEqual([420, OWN]);
    });

    it('a guest naming a class never reaches its pool', async () => {
      await topUp(500);
      await limit(ada, 500);
      expect(await reason(spend(null, { classId }).charge({ key: key() }))).toBe('UNAUTHORIZED');
      await spend(null, { classId }).guest();
      expect((await pool()).balance).toBe(500);
    });
  });

  describe('refunds', () => {
    const refund = (studentId: string, k: string, amount = COST) =>
      refundCredits(db, studentId, amount, FEATURE, `ref-${k}`, 'Refund: picture failed', creditKeys.sceneImage.refund(k));

    it('go back to the pool and the limit once, however often they are repeated', async () => {
      await topUp(500);
      await limit(ada, 200);
      await inClass(ada).charge({ key: 'r', projectId: 'p' });
      await Promise.all([1, 2, 3, 4].map(() => refund(ada, 'r')));
      await refund(ada, 'r');
      const view = await app(teacher).classCredits.overview({ classId });
      expect(view.students.find((student) => student.studentId === ada)?.spentInTotal).toBe(0);
      expect([(await pool()).balance, (await allowance(ada)).used, await own(ada)]).toEqual([500, 0, OWN]);
      expect(await db.academyCreditEntry.count({ where: { type: 'REFUND' } })).toBe(1);
    });

    it('follow the charge, not the person’s current class mode', async () => {
      await topUp(500);
      await limit(ada, 200);
      await spend(ada).charge({ key: 'mine', projectId: 'personal' });
      await refund(ada, 'mine');
      expect([await own(ada), (await pool()).balance]).toEqual([OWN, 500]);
    });

    it('never return more than was spent, even through two routes', async () => {
      await topUp(500);
      await limit(ada, 200);
      await inClass(ada).charge({ key: 'z', projectId: 'p' });
      await refund(ada, 'z', COST * 5);
      await refundCredits(db, ada, COST, FEATURE, 'ref-z', 'Reconciled', 'reconcile-refund-z');
      expect([(await pool()).balance, await own(ada)]).toEqual([500, OWN]);
    });

    it('reach the pool when the provider reports the failure later', async () => {
      await topUp(500);
      await limit(ada, 200);
      const job = await db.generationJob.create({ data: { userId: ada, model: 'FLUX', prompt: 'x', status: 'GENERATING', providerJobId: 'fal:1', creditsUsed: COST } as never });
      await probeJob(job.id);
      await processProviderWebhook(db, { providerJobId: 'fal:1', outcome: 'failed' } as never);
      await processProviderWebhook(db, { providerJobId: 'fal:1', outcome: 'failed' } as never);
      expect([(await pool()).balance, await own(ada)]).toEqual([500, OWN]);
      expect((await db.creditOperation.findFirstOrThrow()).status).toBe('COMPLETED');
    });
    async function probeJob(jobId: string) {
      const caller = router({
        create: protectedProcedure.mutation(({ ctx }) => deductCredits(ctx.prisma, ctx.user.id, FEATURE, jobId, 'AI Studio', creditKeys.generation.charge(jobId))),
      }).createCaller(context(ada, { classId }));
      await caller.create();
      expect((await pool()).balance).toBe(420);
    }

    it('after the class has ended go on to the instructor, recorded as in and out of the pool', async () => {
      await topUp(500);
      await limit(ada, 200);
      await inClass(ada).charge({ key: 'late', projectId: 'p' });
      await app(teacher).classCredits.close({ classId });
      expect(await own(teacher)).toBe(OWN - COST);
      await refund(ada, 'late');
      expect([await own(teacher), await own(ada), (await pool()).balance]).toEqual([OWN, OWN, 0]);
    });

    it('of a charge made before a reset do not raise the new count', async () => {
      await topUp(500);
      await limit(ada, 200);
      await inClass(ada).charge({ key: 'before', projectId: 'p' });
      await app(teacher).classCredits.resetUsage({ classId, studentId: ada });
      await inClass(ada).charge({ key: 'after', projectId: 'p' });
      await refund(ada, 'before');
      expect((await allowance(ada)).used).toBe(COST);
    });

    it('work for credits held and settled later', async () => {
      await topUp(500);
      await limit(ada, 500);
      for (const k of ['hold-1', 'hold-2', 'hold-3']) await inClass(ada).reserve({ key: k });
      expect((await pool()).balance).toBe(260);
      await releaseCredits(db, 'hold-1');
      await releaseCredits(db, 'hold-1');
      await settleCredits(db, 'hold-2', 50);
      await settleCredits(db, 'hold-3', 500); // a pool is never charged more than was agreed
      expect([(await pool()).balance, (await allowance(ada)).used, await own(ada)]).toEqual([370, 130, OWN]);
    });

    it('leave the next attempt’s key new, so a retry is paid for', async () => {
      await topUp(500);
      await limit(ada, 500);
      await router({
        go: protectedProcedure.mutation(({ ctx }) => deductCredits(ctx.prisma, ctx.user.id, FEATURE, 'r', 'd', creditKeys.prodAsset.charge('asset', 1))),
      }).createCaller(context(ada, { classId })).go();
      expect(await nextChargeAttempt(db, 'asset')).toBe(2);
    });
  });

  describe('limits and the roster', () => {
    it('lowering a limit takes nothing back; raising or restarting it lets the student go on', async () => {
      await topUp(1_000);
      await limit(ada, 200);
      await inClass(ada).charge({ key: key(), projectId: 'p' });
      await limit(ada, 10);
      expect((await pool()).balance).toBe(920);
      expect(await app(ada).classCredits.mine({ classId })).toMatchObject({ limit: 10, used: 80, available: 0 });
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('LIMIT_REACHED');
      await limit(ada, 160);
      await inClass(ada).charge({ key: key(), projectId: 'p' });
      await app(teacher).classCredits.resetUsage({ classId, studentId: ada });
      await inClass(ada).charge({ key: key(), projectId: 'p' });
      const view = await app(teacher).classCredits.overview({ classId });
      expect(view.students.find((student) => student.studentId === ada)).toMatchObject({ used: 80, remaining: 80, spentInTotal: 240 });
      expect(view).toMatchObject({ balance: 760, added: 1_000, spent: 240, returned: 0 });
    });

    it('removing a student stops them at once, keeps their record, and frees their unused share', async () => {
      await topUp(500);
      await limit(ada, 300);
      await inClass(ada).charge({ key: key(), projectId: 'p' });
      const membership = await db.academyClassMembership.findFirstOrThrow({ where: { classId, userId: ada } });
      await app(teacher).academy.removeMember({ classId, membershipId: membership.id });
      expect(await reason(spend(ada).charge({ key: key(), projectId: 'p' }))).toBe('NOT_A_STUDENT');
      const view = await app(teacher).classCredits.overview({ classId });
      expect(view.stillAllowed).toBe(0);
      expect(view.students.find((student) => student.studentId === ada)).toMatchObject({ active: false, spentInTotal: 80, remaining: 0 });
      expect((await app(teacher).classCredits.history({ classId })).items[0]!.description).toContain('220 unused');
      await app(teacher).academy.restoreMember({ classId, membershipId: membership.id });
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('NO_ALLOWANCE');
      expect(await own(ada)).toBe(OWN);
    });

    it('a student sees their own figures and nobody else’s', async () => {
      await topUp(100);
      await app(teacher).classCredits.setLimit({ classId, students: 'ALL', limit: 300 });
      expect(await app(bisi).classCredits.mine({ classId })).toEqual({ classId, title: 'Class 1', open: true, limit: 300, used: 0, available: 100 });
      expect(await app(otherTeacher).classCredits.mine({ classId })).toBeNull();
      expect(await reason(app(teacher).classCredits.setLimit({ classId, students: [otherTeacher], limit: 5 }))).toBe('BAD_REQUEST');
    });
  });

  it('every ledger adds up after each movement: top-up, spend, refund, end of class, late refund', async () => {
    const check = async (expected: { teacher: number; pool: number; used: number }) => {
      const row = await pool();
      const poolSum = await db.academyCreditEntry.aggregate({ where: { poolId: row.id }, _sum: { amount: true } });
      const spent = await db.academyCreditEntry.aggregate({
        where: { poolId: row.id, studentId: ada, type: { in: ['SPEND', 'REFUND'] } }, _sum: { amount: true },
      });
      const personal = async (userId: string) =>
        (await db.creditTransaction.aggregate({ where: { userId }, _sum: { amount: true } }))._sum.amount;
      const used = (await db.academyCreditAllowance.findUnique({ where: { poolId_studentId: { poolId: row.id, studentId: ada } } }))?.used ?? 0;
      expect({ teacher: await own(teacher), pool: row.balance, used }).toEqual(expected);
      expect(await personal(teacher)).toBe(expected.teacher);
      expect(poolSum._sum.amount).toBe(expected.pool);
      expect(0 - (spent._sum.amount ?? 0)).toBe(expected.used);
      expect([await own(ada), await personal(ada)]).toEqual([OWN, OWN]);
      // Nothing is made or lost: what left the instructor is in the pool or was spent.
      expect(expected.teacher + expected.pool + expected.used).toBe(OWN);
    };
    const refund = (k: string) =>
      refundCredits(db, ada, COST, FEATURE, `ref-${k}`, 'Refund: picture failed', creditKeys.sceneImage.refund(k));
    await topUp(500);
    await check({ teacher: 500, pool: 500, used: 0 });
    await limit(ada, 300);
    await check({ teacher: 500, pool: 500, used: 0 });
    await inClass(ada).charge({ key: 'one', projectId: 'p' });
    await inClass(ada).charge({ key: 'two', projectId: 'p' });
    await check({ teacher: 500, pool: 340, used: 160 });
    await refund('one');
    await check({ teacher: 500, pool: 420, used: 80 });
    await app(teacher).classCredits.close({ classId });
    await check({ teacher: 920, pool: 0, used: 80 });
    await refund('two');
    await check({ teacher: 1_000, pool: 0, used: 0 });
  });

  describe('ending', () => {
    it('returns what is left once, and nobody can spend after', async () => {
      await topUp(500);
      await limit(ada, 500);
      await inClass(ada).charge({ key: key(), projectId: 'p' });
      const results = await Promise.all([1, 2, 3].map(() => app(teacher).classCredits.close({ classId })));
      expect(results.reduce((sum, result) => sum + result.returned, 0)).toBe(420);
      expect([await own(teacher), (await pool()).balance]).toEqual([OWN - COST, 0]);
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('POOL_CLOSED');
    });

    it('races a spend without losing or inventing a credit', async () => {
      await topUp(800);
      await limit(ada, 800);
      const [, ...spends] = await Promise.all([
        app(teacher).classCredits.close({ classId }),
        ...Array.from({ length: 8 }, () => reason(inClass(ada).charge({ key: key(), projectId: 'p' }))),
      ]);
      const paid = spends.filter((result) => result === 'PAID').length;
      expect([await own(teacher), (await pool()).balance, await own(ada)]).toEqual([OWN - paid * COST, 0, OWN]);
    });

    it('can be undone by adding credits, unless the class itself is over', async () => {
      await topUp(100);
      await app(teacher).classCredits.close({ classId });
      await topUp(100);
      expect(await pool()).toMatchObject({ status: 'OPEN', balance: 100 });
      await limit(ada, 100);
      await db.academyClass.update({ where: { id: classId }, data: { status: 'ARCHIVED' } });
      expect(await reason(topUp(100))).toBe('PRECONDITION_FAILED');
      expect(await reason(inClass(ada).charge({ key: key() }))).toBe('POOL_CLOSED');
      expect((await app(teacher).classCredits.close({ classId })).returned).toBe(100);
    });
  });

  describe('a film made in the background', () => {
    const media = { assetUrl: 'https://cdn.example/a.png' };
    const deps = { generateStill: async () => media, generateVideo: async () => media, extractLastFrame: async () => null, enqueueAssembly: async () => undefined };
    async function film() {
      const project = await db.creativeProject.create({ data: { userId: ada, title: 'Film', projectType: 'COMMERCIAL', status: 'APPROVED' } });
      const plan = buildCreativePlan({ projectType: 'COMMERCIAL' } as never);
      await db.creativeProductionPlan.create({ data: { projectId: project.id, plan: plan as never } });
      return { id: project.id, cost: plan.scenes.length * 2 * COST };
    }
    // The worker has no request: nothing below is called with a signed-in person or a class.
    const work = (projectId: string, runId: string) => runCreativeProduction(db, { projectId, runId }, deps as never);

    it('is paid for by the class all the way through, with the class chosen only at the start', async () => {
      await topUp(1_000);
      await db.academyCreditPool.update({ where: { classId }, data: { balance: 1_000 } });
      await limit(ada, 1_000);
      const { id, cost } = await film();
      const started = await inClass(ada).produce({ projectId: id });
      await work(id, (started as { runId: string }).runId);
      expect([(await pool()).balance, await own(ada)]).toEqual([1_000 - cost, OWN]);
    });

    it('stops when the class runs out, and leaves the student’s credits alone', async () => {
      await topUp(COST * 3);
      await limit(ada, 1_000);
      const { id } = await film();
      const started = await inClass(ada).produce({ projectId: id });
      await work(id, (started as { runId: string }).runId).catch(() => undefined);
      expect([(await pool()).balance, await own(ada)]).toEqual([0, OWN]);
    });

    it('is refused before it is queued if the class cannot pay, and uses own credits for that run if asked', async () => {
      await topUp(COST - 1);
      await limit(ada, 1_000);
      const { id, cost } = await film();
      expect(await reason(inClass(ada).produce({ projectId: id }))).toBe('POOL_EMPTY');
      expect(await db.creativeProductionRun.count()).toBe(0);
      const started = await spend(ada, { classId, ownCreditsFor: 'produce' }).produce({ projectId: id });
      await work(id, (started as { runId: string }).runId).catch(() => undefined);
      expect([await own(ada), (await pool()).balance]).toEqual([OWN - Math.min(cost, 12 * COST), COST - 1]);
    });
  });
});
