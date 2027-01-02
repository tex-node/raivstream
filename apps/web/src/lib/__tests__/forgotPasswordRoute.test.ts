import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send, requestPasswordReset } = vi.hoisted(() => ({ send: vi.fn(), requestPasswordReset: vi.fn() }));

vi.mock('resend', () => ({ Resend: class { emails = { send }; } }));
vi.mock('@raivstream/database', () => ({ prisma: {} }));
vi.mock('@raivstream/api/src/lib/authService', () => ({ requestPasswordReset }));

/** Counts like the shared Redis limiter, so the real bucket sizes and window maths are used. */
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

const TOKEN = 'a'.repeat(64);
const SENT = { data: { id: 'msg_1' }, error: null };
const REFUSED = {
  data: null,
  error: { name: 'validation_error', message: `Domain not verified for ada@example.com https://x.test/reset-password?token=${TOKEN}` },
};

let log: string[];
let POST: (req: Request) => Promise<Response>;

let connection = 0;
// Each request comes from its own connection unless a test names one.
const ask = (email: string, ip = `198.51.100.${++connection}`) => POST(new Request('http://localhost/api/auth/forgot-password', {
  method: 'POST', body: JSON.stringify({ email }), headers: { 'x-forwarded-for': ip },
}));

beforeEach(async () => {
  vi.resetModules();
  log = [];
  for (const level of ['info', 'log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => { log.push(args.map(String).join(' ')); });
  }
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  vi.stubEnv('EMAIL_FROM', '');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.example.test');
  send.mockResolvedValue(SENT);
  // ada@example.com is the only account.
  requestPasswordReset.mockImplementation(async (_db: unknown, email: string) =>
    (email === 'ada@example.com' ? { rawToken: TOKEN, userId: 'u1' } : null));
  const { __setRateLimitRedisForTests } = await import('@raivstream/api/src/lib/resilience/rateLimit');
  __setRateLimitRedisForTests(countingRedis());
  ({ POST } = await import('../../app/api/auth/forgot-password/route'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('password reset email: sender', () => {
  it('sends from the Raivstream address unless another is set', async () => {
    expect((await ask('ada@example.com')).status).toBe(200);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({
      from: 'Raivstream <no-reply@raivstream.com>',
      to: 'ada@example.com',
      html: expect.stringContaining(`https://app.example.test/reset-password?token=${TOKEN}`),
    }));
  });

  it('uses EMAIL_FROM when it is set', async () => {
    vi.stubEnv('EMAIL_FROM', 'Raivstream <hello@example.test>');
    await ask('ada@example.com');
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ from: 'Raivstream <hello@example.test>' }));
  });
});

describe('password reset email: failed sends', () => {
  it.each([
    ['the provider refuses it', () => send.mockResolvedValue(REFUSED)],
    ['the provider gives no message id', () => send.mockResolvedValue({ data: null, error: null })],
    ['the provider cannot be reached', () => send.mockRejectedValue(new Error('connect ECONNREFUSED'))],
  ])('is not reported as success when %s', async (_name, arrange) => {
    arrange();
    const res = await ask('ada@example.com');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: expect.stringContaining('could not send') });
    expect(log.join('\n')).toMatch(/Password reset email (refused|failed)/);
  });

  it('gives an unknown address the same answer as a real one, working or failing', async () => {
    expect((await ask('nobody@example.com')).status).toBe(200);
    expect(send).not.toHaveBeenCalled();

    send.mockResolvedValue(REFUSED);
    const real = await ask('ada@example.com');
    const unknown = await ask('nobody@example.com');
    expect(unknown.status).toBe(real.status);
    expect(await unknown.json()).toEqual(await real.json());
  });

  it('goes back to normal after a send works, or after ten minutes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    send.mockResolvedValue(REFUSED);
    await ask('ada@example.com');
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect((await ask('nobody@example.com')).status).toBe(200);

    await ask('ada@example.com');
    send.mockResolvedValue(SENT);
    expect((await ask('ada@example.com')).status).toBe(200);
    expect((await ask('nobody@example.com')).status).toBe(200);
  });
});

describe('password reset email: repeat requests', () => {
  it('stops one connection after five requests, whatever addresses it asks for', async () => {
    for (let i = 0; i < 5; i++) expect((await ask(`person${i}@example.com`, '203.0.113.7')).status).toBe(200);
    const res = await ask('ada@example.com', '203.0.113.7');
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(send).not.toHaveBeenCalled();
    expect((await ask('ada@example.com', '203.0.113.8')).status).toBe(200);
  });

  it('sends one address at most five emails, even from many connections', async () => {
    for (let i = 0; i < 5; i++) expect((await ask('ada@example.com')).status).toBe(200);
    expect((await ask(' ADA@example.com ')).status).toBe(429);
    expect(send).toHaveBeenCalledTimes(5);
    expect(requestPasswordReset).toHaveBeenCalledTimes(5);
  });

  it('limits an unknown address in exactly the same way', async () => {
    for (let i = 0; i < 5; i++) { await ask('ada@example.com'); await ask('nobody@example.com'); }
    const real = await ask('ada@example.com');
    const unknown = await ask('nobody@example.com');
    expect([real.status, unknown.status]).toEqual([429, 429]);
    expect(await unknown.json()).toEqual(await real.json());
  });

  it('sends nothing if requests cannot be counted', async () => {
    const { __setRateLimitRedisForTests } = await import('@raivstream/api/src/lib/resilience/rateLimit');
    __setRateLimitRedisForTests({ pipeline() { throw new Error('redis down'); } });
    expect((await ask('ada@example.com')).status).toBe(500);
    expect(send).not.toHaveBeenCalled();
  });
});

describe('password reset email: the log', () => {
  it('never holds the link, token or address on a live server', async () => {
    await ask('ada@example.com');
    send.mockResolvedValue(REFUSED);
    await ask('ada@example.com');
    send.mockRejectedValue(new Error(`failed for ada@example.com https://x.test/?token=${TOKEN}`));
    await ask('ada@example.com');
    expect(log).toHaveLength(2);
    expect(log.join('\n')).not.toContain(TOKEN);
    expect(log.join('\n')).not.toContain('ada@example.com');
  });

  it.each(['production', 'test'])('without a key, %s refuses everyone and prints no link', async (env) => {
    vi.stubEnv('NODE_ENV', env);
    vi.stubEnv('RESEND_API_KEY', ' ');
    for (const email of ['ada@example.com', 'nobody@example.com']) {
      expect((await ask(email)).status).toBe(503);
    }
    expect(requestPasswordReset).not.toHaveBeenCalled();
    expect(log.join('\n')).toContain('RESEND_API_KEY is missing');
    expect(log.join('\n')).not.toContain(TOKEN);
  });

  it('prints the link in local development without a key', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('RESEND_API_KEY', '');
    expect((await ask('ada@example.com')).status).toBe(200);
    expect(log.join('\n')).toContain(TOKEN);
    expect(send).not.toHaveBeenCalled();
  });
});
