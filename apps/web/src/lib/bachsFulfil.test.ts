import { describe, expect, it } from 'vitest';
import { fulfilBachsCollection } from './bachsFulfil';
import type { BachsEvent } from './bachs';

/**
 * Bachs fulfilment (2026-12-21): credit exactly once, only for the price we charge, only for a real collection.
 */

const event = (overrides: Partial<BachsEvent> = {}, data: Record<string, unknown> = {}): BachsEvent => ({
  id: 'evt_1',
  type: 'collection.succeeded',
  data: {
    charge_id: 'ch_1',
    checkout_id: 'chk_1',
    reference: 'raiv-credit-u1-ref',
    status: 'SUCCEEDED',
    amount: '4500.00',
    currency: 'NGN',
    metadata: { type: 'CREDIT_PURCHASE', userId: 'u1', packageTag: 'popular', credits: '5000' },
    ...data,
  },
  ...overrides,
});

function fakePrisma() {
  const balances = new Map<string, number>();
  const keys = new Set<string>();
  const txns: any[] = [];
  const tx = {
    creditBalance: {
      upsert: async ({ where, create, update }: any) => {
        const next = balances.has(where.userId) ? (balances.get(where.userId) as number) + update.balance.increment : create.balance;
        balances.set(where.userId, next);
        return { balance: next };
      },
    },
    creditTransaction: {
      create: async ({ data }: any) => {
        if (keys.has(data.idempotencyKey)) {
          const error: any = new Error('duplicate key');
          error.code = 'P2002';
          throw error;
        }
        keys.add(data.idempotencyKey);
        txns.push(data);
        return data;
      },
    },
    user: { update: async () => ({}) },
  };
  return {
    // Prisma rolls the whole transaction back when the callback throws (the duplicate key is what stops a replay from
    // double-crediting); the fake has to do the same or the test would prove nothing about the balance.
    prisma: {
      $transaction: async (fn: any) => {
        const before = new Map(balances);
        try {
          return await fn(tx);
        } catch (error) {
          balances.clear();
          for (const [key, value] of before) balances.set(key, value);
          throw error;
        }
      },
    },
    balances,
    keys,
    txns,
  };
}

describe('fulfilBachsCollection', () => {
  it('credits the package once and records the ledger row', async () => {
    const { prisma, balances, txns } = fakePrisma();
    const outcome = await fulfilBachsCollection(prisma, event());
    expect(outcome).toEqual({ result: 'credited', credits: 5000, userId: 'u1' });
    expect(balances.get('u1')).toBe(5000);
    expect(txns[0]).toMatchObject({ userId: 'u1', amount: 5000, type: 'PURCHASE', referenceId: 'ch_1' });
  });

  it('a replayed delivery is a duplicate and does not add credits again', async () => {
    const { prisma, balances } = fakePrisma();
    await fulfilBachsCollection(prisma, event());
    const replay = await fulfilBachsCollection(prisma, event());
    expect(replay).toEqual({ result: 'duplicate' });
    expect(balances.get('u1')).toBe(5000);
  });

  it('refuses an amount that does not match the package price', async () => {
    const { prisma, balances } = fakePrisma();
    const outcome = await fulfilBachsCollection(prisma, event({}, { amount: '999.00' }));
    expect(outcome.result).toBe('mismatch');
    expect(balances.size).toBe(0);
  });

  it('refuses a non-NGN collection', async () => {
    const { prisma } = fakePrisma();
    expect((await fulfilBachsCollection(prisma, event({}, { currency: 'USD' }))).result).toBe('mismatch');
  });

  it('ignores checkout.completed, failed collections and charge-less (test-tool) deliveries', async () => {
    const { prisma, balances } = fakePrisma();
    expect((await fulfilBachsCollection(prisma, event({ type: 'checkout.completed' }))).result).toBe('ignored');
    expect((await fulfilBachsCollection(prisma, event({}, { status: 'FAILED' }))).result).toBe('ignored');
    expect((await fulfilBachsCollection(prisma, event({}, { charge_id: null }))).result).toBe('ignored');
    expect(balances.size).toBe(0);
  });

  it('ignores events that are not our credit purchases', async () => {
    const { prisma, balances } = fakePrisma();
    expect((await fulfilBachsCollection(prisma, event({}, { metadata: { type: 'SUBSCRIPTION', userId: 'u1' } }))).result).toBe('ignored');
    expect((await fulfilBachsCollection(prisma, event({}, { metadata: { type: 'CREDIT_PURCHASE', userId: 'u1', packageTag: 'nope' } }))).result).toBe('ignored');
    expect(balances.size).toBe(0);
  });
});
