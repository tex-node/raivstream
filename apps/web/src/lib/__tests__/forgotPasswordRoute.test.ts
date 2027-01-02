import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { send, requestPasswordReset } = vi.hoisted(() => ({ send: vi.fn(), requestPasswordReset: vi.fn() }));

vi.mock('resend', () => ({ Resend: class { emails = { send }; } }));
vi.mock('@raivstream/database', () => ({ prisma: {} }));
vi.mock('@raivstream/api/src/lib/authService', () => ({ requestPasswordReset }));

const TOKEN = 'a'.repeat(64);
const SENT = { data: { id: 'msg_1' }, error: null };
const REFUSED = {
  data: null,
  error: { name: 'validation_error', message: `Domain not verified for ada@example.com https://x.test/reset-password?token=${TOKEN}` },
};

let log: string[];
let POST: (req: Request) => Promise<Response>;

const ask = (email: string) => POST(new Request('http://localhost/api/auth/forgot-password', {
  method: 'POST', body: JSON.stringify({ email }),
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
