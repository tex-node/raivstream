/**
 * Claude spend guard (2026-12-13).
 *
 * The Console key is on a pay-as-you-go account with no limit on our side. One runaway loop — a retry that re-enters a
 * feature, a prompt that grows a story until it is re-sent — would spend real money before anyone noticed, and the Anthropic
 * Console limit only protects the *account*, not a single bad afternoon.
 *
 * This is the in-app backstop: every Anthropic call in `textProvider` checks the day's estimated spend before it runs and
 * records the tokens it actually produced afterwards. Over the limit, the Anthropic provider refuses and `completeText`
 * falls through to OpenAI — the guard degrades quality for a day rather than spending past the ceiling, and the features
 * keep working.
 *
 * Accounting is deliberately estimates from the response's own `usage`, priced at list rates (overridable): that is what a
 * 404-free month actually costs, not a guess. The Console remains the authority; this is a circuit breaker, not a bill.
 *
 * Storage is Redis when configured (so the web process and the workers share one bucket), memory otherwise. A Redis failure
 * is not allowed to break a generation: the store falls back to memory and logs, which under-counts across processes but
 * never blocks work it cannot account for.
 */
import { getRedis } from '../redis';

const MICRO = 1_000_000;

export interface SpendUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

export interface SpendStore {
  /** Add micro-USD to the key and return the new total. */
  add(key: string, microUsd: number): Promise<number>;
  get(key: string): Promise<number>;
}

export class SpendGuardExceededError extends Error {
  constructor(readonly spentUsd: number, readonly limitUsd: number) {
    super(`Claude daily spend guard tripped: $${spentUsd.toFixed(2)} of $${limitUsd.toFixed(2)} spent today (UTC).`);
    this.name = 'SpendGuardExceededError';
  }
}

export function dailySpendKey(now: Date): string {
  return `claude-spend:${now.toISOString().slice(0, 10)}`;
}

/**
 * Estimated USD for one response. List rates default to Sonnet-class ($3 / $15 per million); cache reads are billed at 10 %
 * of input and cache writes at 125 %, which is the Anthropic ratio and the difference between an honest estimate and a
 * number that drifts once caching is on.
 */
export function priceUsdForUsage(usage: SpendUsage, env: NodeJS.ProcessEnv = process.env): number {
  const inputRate = Number(env.CLAUDE_INPUT_USD_PER_MTOK ?? 3);
  const outputRate = Number(env.CLAUDE_OUTPUT_USD_PER_MTOK ?? 15);
  const inputTokens = (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) * 1.25 + (usage.cache_read_input_tokens ?? 0) * 0.1;
  const outputTokens = usage.output_tokens ?? 0;
  const usd = (inputTokens / 1_000_000) * inputRate + (outputTokens / 1_000_000) * outputRate;
  return Number.isFinite(usd) ? usd : 0;
}

export class MemorySpendStore implements SpendStore {
  private readonly totals = new Map<string, number>();

  async add(key: string, microUsd: number): Promise<number> {
    const next = (this.totals.get(key) ?? 0) + Math.round(microUsd);
    this.totals.set(key, next);
    return next;
  }

  async get(key: string): Promise<number> {
    return this.totals.get(key) ?? 0;
  }
}

/** Minimal Redis surface the guard needs, so a fake only has to implement two methods. */
export interface RedisLike {
  incrby(key: string, amount: number): Promise<number>;
  get<T = unknown>(key: string): Promise<T | null>;
  expire(key: string, seconds: number): Promise<unknown>;
}

export class RedisSpendStore implements SpendStore {
  constructor(private readonly client: () => RedisLike = () => getRedis() as unknown as RedisLike) {}

  async add(key: string, microUsd: number): Promise<number> {
    const client = this.client();
    const total = await client.incrby(key, Math.round(microUsd));
    // Keep a week so yesterday's bucket can still be inspected; a day-old key is never read by the guard itself.
    await client.expire(key, 7 * 24 * 60 * 60).catch(() => undefined);
    return total;
  }

  async get(key: string): Promise<number> {
    const value = await this.client().get<number | string>(key);
    return Number(value ?? 0);
  }
}

/** Redis when it answers, memory when it does not. Logs the first fallback only, so a broken Redis is one line, not a flood. */
export class ResilientSpendStore implements SpendStore {
  private degraded = false;

  constructor(
    private readonly primary: SpendStore = new RedisSpendStore(),
    private readonly fallback: SpendStore = new MemorySpendStore(),
    private readonly onDegrade: (error: unknown) => void = (error) => console.warn(`[spend-guard] Redis unavailable, accounting in memory: ${String((error as Error)?.message ?? error).slice(0, 120)}`),
  ) {}

  async add(key: string, microUsd: number): Promise<number> {
    if (!this.degraded) {
      try {
        return await this.primary.add(key, microUsd);
      } catch (error) {
        this.degraded = true;
        this.onDegrade(error);
      }
    }
    return this.fallback.add(key, microUsd);
  }

  async get(key: string): Promise<number> {
    if (!this.degraded) {
      try {
        return await this.primary.get(key);
      } catch (error) {
        this.degraded = true;
        this.onDegrade(error);
      }
    }
    return this.fallback.get(key);
  }
}

export interface SpendGuardOptions {
  store?: SpendStore;
  env?: NodeJS.ProcessEnv;
  now?: () => Date;
}

export class SpendGuard {
  private readonly store: SpendStore;
  private readonly env: NodeJS.ProcessEnv;
  private readonly now: () => Date;

  constructor(options: SpendGuardOptions = {}) {
    this.store = options.store ?? new ResilientSpendStore();
    this.env = options.env ?? process.env;
    this.now = options.now ?? (() => new Date());
  }

  get enabled(): boolean {
    return this.env.CLAUDE_SPEND_GUARD_ENABLED !== 'false';
  }

  get limitUsd(): number {
    const limit = Number(this.env.CLAUDE_DAILY_SPEND_LIMIT_USD ?? 2);
    return Number.isFinite(limit) && limit > 0 ? limit : 0;
  }

  get key(): string {
    return dailySpendKey(this.now());
  }

  spentUsd(): Promise<number> {
    return this.store.get(this.key).then((micro) => micro / MICRO);
  }

  /** Throws when today's estimate has reached the limit; a zero limit disables the check (the Console limit still applies). */
  async check(): Promise<void> {
    if (!this.enabled) return;
    const limit = this.limitUsd;
    if (limit === 0) return;
    const spent = await this.spentUsd();
    if (spent >= limit) throw new SpendGuardExceededError(spent, limit);
  }

  async record(usd: number): Promise<void> {
    if (!this.enabled || !(usd > 0)) return;
    await this.store.add(this.key, Math.round(usd * MICRO));
  }
}

let shared: SpendGuard | null = null;

/** One guard per process, so every Anthropic call in this tier shares the same bucket. */
export function defaultSpendGuard(): SpendGuard {
  if (!shared) shared = new SpendGuard();
  return shared;
}

/** Test seam. */
export function __setSpendGuardForTests(guard: SpendGuard | null): void {
  shared = guard;
}
