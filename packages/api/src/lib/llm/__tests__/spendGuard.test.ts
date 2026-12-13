import { describe, expect, it, vi } from 'vitest';
import {
  MemorySpendStore,
  ResilientSpendStore,
  SpendGuard,
  SpendGuardExceededError,
  dailySpendKey,
  priceUsdForUsage,
  type SpendStore,
} from '../spendGuard';

/**
 * Claude spend guard (2026-12-13). The numbers are money, so they are asserted rather than trusted: the estimate has to
 * price input, output and cache tokens the way Anthropic bills them, the limit has to trip at the limit and not one call
 * later, and a rolled-over day has to start from zero.
 */

const DAY = new Date('2026-12-13T10:00:00.000Z');
const NEXT_DAY = new Date('2026-12-14T10:00:00.000Z');

describe('priceUsdForUsage', () => {
  it('prices input and output at the list rates', () => {
    expect(priceUsdForUsage({ input_tokens: 1_000_000, output_tokens: 1_000_000 })).toBeCloseTo(18, 6);
  });

  it('prices cache reads at 10 % and cache writes at 125 % of input', () => {
    expect(priceUsdForUsage({ cache_read_input_tokens: 1_000_000 })).toBeCloseTo(0.3, 6);
    expect(priceUsdForUsage({ cache_creation_input_tokens: 1_000_000 })).toBeCloseTo(3.75, 6);
  });

  it('treats missing usage as zero', () => {
    expect(priceUsdForUsage({})).toBe(0);
  });

  it('honours rate overrides', () => {
    expect(priceUsdForUsage({ input_tokens: 1_000_000, output_tokens: 0 }, { CLAUDE_INPUT_USD_PER_MTOK: '1' } as never)).toBe(1);
  });
});

describe('dailySpendKey', () => {
  it('buckets by UTC day', () => {
    expect(dailySpendKey(DAY)).toBe('claude-spend:2026-12-13');
    expect(dailySpendKey(NEXT_DAY)).toBe('claude-spend:2026-12-14');
  });
});

describe('SpendGuard', () => {
  function guardAt(now: Date, env: Record<string, string> = {}, store: SpendStore = new MemorySpendStore()) {
    return new SpendGuard({ store, now: () => now, env: { CLAUDE_DAILY_SPEND_LIMIT_USD: '1', ...env } as never });
  }

  it('allows calls under the limit', async () => {
    const guard = guardAt(DAY);
    await guard.record(0.4);
    await expect(guard.check()).resolves.toBeUndefined();
  });

  it('trips at the limit and names the numbers', async () => {
    const guard = guardAt(DAY);
    await guard.record(1);
    await expect(guard.check()).rejects.toBeInstanceOf(SpendGuardExceededError);
    await expect(guard.check()).rejects.toThrow(/\$1\.00 of \$1\.00/);
  });

  it('starts a fresh bucket on the next UTC day', async () => {
    const store = new MemorySpendStore();
    const today = new SpendGuard({ store, now: () => DAY, env: { CLAUDE_DAILY_SPEND_LIMIT_USD: '1' } as never });
    await today.record(1);
    await expect(today.check()).rejects.toBeInstanceOf(SpendGuardExceededError);

    const tomorrow = new SpendGuard({ store, now: () => NEXT_DAY, env: { CLAUDE_DAILY_SPEND_LIMIT_USD: '1' } as never });
    await expect(tomorrow.check()).resolves.toBeUndefined();
  });

  it('can be switched off, and a zero limit disables the check rather than blocking everything', async () => {
    const off = guardAt(DAY, { CLAUDE_SPEND_GUARD_ENABLED: 'false' });
    await off.record(5);
    await expect(off.check()).resolves.toBeUndefined();

    const unlimited = guardAt(DAY, { CLAUDE_DAILY_SPEND_LIMIT_USD: '0' });
    await unlimited.record(5);
    await expect(unlimited.check()).resolves.toBeUndefined();
  });

  it('ignores non-positive records', async () => {
    const store = new MemorySpendStore();
    const guard = new SpendGuard({ store, now: () => DAY, env: {} as never });
    await guard.record(0);
    await guard.record(-1);
    expect(await guard.spentUsd()).toBe(0);
  });
});

describe('ResilientSpendStore', () => {
  it('falls back to memory when Redis is unavailable, and logs once', async () => {
    const log = vi.fn();
    const primary: SpendStore = {
      add: async () => { throw new Error('redis down'); },
      get: async () => { throw new Error('redis down'); },
    };
    const store = new ResilientSpendStore(primary, new MemorySpendStore(), log);

    await store.add('k', 1_000_000);
    await store.add('k', 1_000_000);
    expect(await store.get('k')).toBe(2_000_000);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
