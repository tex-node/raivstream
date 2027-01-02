import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prisma } from '@raivstream/database';
import { appRouter } from '../../index';

/**
 * Admin user figures on a real, disposable PostgreSQL (localhost:5433, never a live server), read through the app's own client.
 */
vi.hoisted(() => {
  process.env.DATABASE_URL = process.env.DIRECT_URL = 'postgresql://postgres@localhost:5433/raivstream_phase6d_test';
});
const mark = `ins${Date.now().toString(36)}`;
const caller = () => appRouter.createCaller({ prisma, userId: `${mark}-admin`, user: { id: `${mark}-admin`, role: 'ADMIN' } } as never).admin;

const person = (name: string, data: Record<string, unknown> = {}) => prisma.user.create({
  data: { id: `${mark}-${name}`, email: `${name}@${mark}.test`, username: `${mark}_${name}`, displayName: name, passwordHash: 'x', ...data },
});
const video = (name: string, likeCount: number) => prisma.video.create({
  data: { creatorId: `${mark}-${name}`, title: 'v', thumbnailUrl: 't', duration: 5, likeCount },
});
let balance = 0;
const ledger = (name: string, type: 'PURCHASE' | 'BONUS' | 'USAGE', amount: number, createdAt = new Date('2026-08-01')) => prisma.creditTransaction.create({
  data: { userId: `${mark}-${name}`, type, amount, balanceBefore: balance, balanceAfter: balance += amount, createdAt, idempotencyKey: `${mark}:${balance}:${Math.random()}` },
});
const subscribe = (name: string, status: string, end: string) => prisma.subscription.create({
  data: { userId: `${mark}-${name}`, tier: 'VIEWER', status, currentPeriodStart: new Date('2026-01-01'), currentPeriodEnd: new Date(end) },
});
const names = (result: { users: Array<{ displayName: string }> }) => result.users.map((user) => user.displayName);

beforeAll(async () => {
  await person('Ada', { role: 'CREATOR', premiumTier: 'CREATOR', followerCount: 50, createdAt: new Date('2026-03-01T00:00:00Z'), creditBalance: { create: { balance: 700 } } });
  await person('Ben', { followerCount: 5, createdAt: new Date('2026-03-02T23:59:59Z') });
  await person('=Cy', { followerCount: 500, createdAt: new Date('2026-03-03T00:00:00Z') });
  await person('100%_Dee', { createdAt: new Date('2026-04-01T00:00:00Z') });
  // Two of each, so that joining tables wrongly would multiply the totals.
  await Promise.all([video('Ada', 7), video('Ada', 3), video('Ben', 40)]);
  await ledger('Ada', 'PURCHASE', 1000);
  await ledger('Ada', 'PURCHASE', 5000, new Date('2026-09-01'));
  await ledger('Ada', 'BONUS', 10_000);
  await ledger('Ada', 'USAGE', -300);
  await ledger('Ben', 'PURCHASE', 1000);
  await ledger('Ben', 'PURCHASE', 1234);
  await subscribe('Ada', 'expired', '2026-02-01');
  await subscribe('Ada', 'active', '2026-12-01');
  await subscribe('=Cy', 'past_due', '2026-05-01');
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { startsWith: `${mark}-` } } });
  await prisma.$disconnect();
});

describe('admin user insights (real DB)', () => {
  it('adds up likes and payments without counting anything twice', async () => {
    const { users, ...totals } = await caller().userInsights({ search: mark, sort: 'paid' });
    expect(users[0]).toMatchObject({
      displayName: 'Ada', role: 'CREATOR', premiumTier: 'CREATOR', followers: 50, likes: 10, videos: 2, creditBalance: 700,
      purchases: 2, creditsBought: 6000, paidKobo: 550_000, unpricedPurchases: 0, lastPurchaseAt: new Date('2026-09-01'),
      subscriptionTier: 'VIEWER', subscriptionStatus: 'active',
    });
    // 1,234 credits is no pack on sale: counted, but never given a price.
    expect(users[1]).toMatchObject({ displayName: 'Ben', purchases: 2, paidKobo: 100_000, unpricedPurchases: 1, subscriptionStatus: null });
    expect(totals).toMatchObject({ total: 4, payers: 2, paidKobo: 650_000, unpricedPurchases: 1, totalPages: 1 });
  });

  it('gives the same figures for one person', async () => {
    expect(await caller().userInsight({ userId: `${mark}-Ada` })).toMatchObject({ likes: 10, paidKobo: 550_000, followers: 50 });
    expect(await caller().userInsight({ userId: 'nobody' })).toBeNull();
  });

  it.each([
    [{ paid: 'credits' }, ['Ben', 'Ada']],
    [{ paid: 'subscription' }, ['=Cy', 'Ada']],
    [{ paid: 'nothing' }, ['100%_Dee']],
    [{ role: 'CREATOR' }, ['Ada']],
    [{ tier: 'FREE', sort: 'oldest' }, ['Ben', '=Cy', '100%_Dee']],
    [{ minFollowers: 50 }, ['=Cy', 'Ada']],
    [{ minLikes: 11 }, ['Ben']],
    // Both days are included, to the last second.
    [{ joinedFrom: '2026-03-01', joinedTo: '2026-03-02' }, ['Ben', 'Ada']],
    [{ sort: 'followers' }, ['=Cy', 'Ada', 'Ben', '100%_Dee']],
    [{ sort: 'likes' }, ['Ben', 'Ada', '100%_Dee', '=Cy']],
    [{ sort: 'credits' }, ['Ada', '100%_Dee', '=Cy', 'Ben']],
    [{ paid: 'credits', role: 'VIEWER', minLikes: 1 }, ['Ben']],
  ] as const)('filters and orders by %j', async (filters, expected) => {
    expect(names(await caller().userInsights({ search: mark, ...filters }))).toEqual(expected);
  });

  it('searches for the exact characters typed', async () => {
    expect(names(await caller().userInsights({ search: '100%_d' }))).toContain('100%_Dee');
    expect(names(await caller().userInsights({ search: `${mark}%` }))).toEqual([]);
    expect(names(await caller().userInsights({ search: `'; DROP TABLE users; --` }))).toEqual([]);
  });

  it('pages without repeating or losing anyone, and keeps the totals past the last page', async () => {
    const pages = await Promise.all([1, 2, 3].map((page) => caller().userInsights({ search: mark, pageSize: 2, page })));
    expect(pages.map(names)).toEqual([['100%_Dee', '=Cy'], ['Ben', 'Ada'], []]);
    expect(pages[2]).toMatchObject({ total: 4, totalPages: 2, paidKobo: 650_000 });
  });

  it('puts the filtered people, all pages of them, in the spreadsheet', async () => {
    const { csv, count, truncated } = await caller().exportUserInsights({ search: mark, sort: 'followers' });
    const lines = csv.trim().split('\r\n');
    expect({ count, truncated, lines: lines.length }).toEqual({ count: 4, truncated: false, lines: 5 });
    expect(lines[1]).toContain(`,'=Cy,'=Cy@${mark}.test,`);
    expect(lines[2]).toBe(`${mark}_Ada,Ada,Ada@${mark}.test,CREATOR,CREATOR,2026-03-01,50,10,2,700,2,6000,5500.00,0,2026-09-01,VIEWER,active`);
  });
});
