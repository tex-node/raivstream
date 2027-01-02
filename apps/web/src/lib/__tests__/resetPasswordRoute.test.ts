import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { resetPassword } = vi.hoisted(() => ({ resetPassword: vi.fn() }));

vi.mock('@raivstream/database', () => ({ prisma: {} }));
vi.mock('@raivstream/api/src/lib/authService', () => ({ resetPassword }));

import { __setRateLimitRedisForTests, checkLimit } from '@raivstream/api/src/lib/resilience/rateLimit';
import { POST } from '../../app/api/auth/reset-password/route';

/** Counts like the shared Redis limiter, so the real bucket size and window maths are used. */
function countingRedis() {
  const counts = new Map<string, number>();
  return {
    pipeline() {
      const results: unknown[] = [];
      const pipeline = {
        incr(key: string) { counts.set(key, (counts.get(key) ?? 0) + 1); results.push(counts.get(key)); return pipeline; },
        expire() { results.push(1); return pipeline; },
        get(key: string) { results.push(counts.get(key) ?? null); return pipeline; },
        exec: async () => results,
      };
      return pipeline;
    },
  };
}

const setPassword = (ip: string) => POST(new Request('http://localhost/api/auth/reset-password', {
  method: 'POST',
  body: JSON.stringify({ token: 'a'.repeat(64), password: 'a-new-password' }),
  headers: { 'x-forwarded-for': ip },
}));

beforeEach(() => {
  __setRateLimitRedisForTests(countingRedis());
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  resetPassword.mockResolvedValue(undefined);
});

afterEach(() => { vi.restoreAllMocks(); });

describe('setting a new password: repeat attempts', () => {
  it('stops one connection after ten attempts, before any link is checked', async () => {
    resetPassword.mockRejectedValue(Object.assign(new Error('Reset link is invalid'), { code: 'UNAUTHORIZED' }));
    for (let i = 0; i < 10; i++) expect((await setPassword('203.0.113.7')).status).toBe(400);

    const res = await setPassword('203.0.113.7');
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(resetPassword).toHaveBeenCalledTimes(10);

    resetPassword.mockResolvedValue(undefined);
    expect((await setPassword('203.0.113.8')).status).toBe(200);
  });

  it('still works for someone who has used up their requests for a link', async () => {
    for (let i = 0; i < 6; i++) await checkLimit('ip:203.0.113.7', 'authPasswordReset');
    expect((await setPassword('203.0.113.7')).status).toBe(200);
  });
});
