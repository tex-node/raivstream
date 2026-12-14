import { afterEach, describe, expect, it, vi } from 'vitest';
import { productionPlanService } from '../service';

/**
 * The film score (2026-12-14): one track per film, charged once, refunded on failure, never charged twice.
 *
 * The gate assertions matter as much as the happy path: music is a paid provider call behind a flag and a key, and a missing
 * rate must refuse rather than quietly run free.
 */

const PLAN = { scenes: [{ sceneId: 'S1', narration: 'one' }], totalRuntimeSeconds: 192 };

function fakePrisma(plan: unknown = PLAN) {
  const updates: unknown[] = [];
  return {
    prisma: {
      creativeProject: { findFirst: vi.fn(async () => ({ id: 'p1', productionPlan: { id: 'plan-1', plan } })) },
      creativeProductionPlan: { updateMany: vi.fn(async (args: unknown) => { updates.push(args); return { count: 1 }; }) },
    } as never,
    updates,
  };
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    rate: { configured: true, cost: 100 },
    charge: vi.fn(async () => 100),
    refund: vi.fn(async () => undefined),
    generate: vi.fn(async () => ({ audio: Buffer.from('mp3'), mimeType: 'audio/mpeg' })),
    upload: vi.fn(async () => 'https://cdn/score.mp3'),
    ...overrides,
  } as never;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

function enableMusic() {
  vi.stubEnv('LYRIA_MUSIC_ENABLED', 'true');
  vi.stubEnv('GEMINI_API_KEY', 'test-key');
}

describe('narrateLongFilm score', () => {
  it('generates once, charges the track, and persists the score on the plan', async () => {
    enableMusic();
    const { prisma, updates } = fakePrisma();
    const d = deps() as any;

    const result = await productionPlanService.scoreLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d);

    expect(result).toEqual({ scoreUrl: 'https://cdn/score.mp3', chargedCredits: 100, skipped: false });
    expect(d.charge).toHaveBeenCalledTimes(1);
    expect(d.generate).toHaveBeenCalledTimes(1);
    expect(updates).toHaveLength(1);
    expect(JSON.stringify(updates[0])).toContain('https://cdn/score.mp3');
  });

  it('returns the existing score without charging again', async () => {
    enableMusic();
    const { prisma } = fakePrisma({ ...PLAN, scoreUrl: 'https://cdn/existing.mp3' });
    const d = deps() as any;

    const result = await productionPlanService.scoreLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d);

    expect(result).toEqual({ scoreUrl: 'https://cdn/existing.mp3', chargedCredits: 0, skipped: true });
    expect(d.charge).not.toHaveBeenCalled();
    expect(d.generate).not.toHaveBeenCalled();
  });

  it('refunds when the provider or storage fails', async () => {
    enableMusic();
    const { prisma } = fakePrisma();
    const d = deps({ generate: vi.fn(async () => { throw new Error('billing'); }) }) as any;

    await expect(productionPlanService.scoreLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d)).rejects.toThrow('billing');
    expect(d.refund).toHaveBeenCalledWith(100);
  });

  it('refuses when music is not enabled, before any charge', async () => {
    vi.stubEnv('LYRIA_MUSIC_ENABLED', 'false');
    vi.stubEnv('GEMINI_API_KEY', 'test-key');
    const { prisma } = fakePrisma();
    const d = deps() as any;

    await expect(productionPlanService.scoreLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d)).rejects.toMatchObject({
      code: 'CREATIVE_DISABLED',
    });
    expect(d.charge).not.toHaveBeenCalled();
  });

  it('fails closed when the music rate is missing', async () => {
    enableMusic();
    const { prisma } = fakePrisma();
    const d = deps({ rate: { configured: false, cost: 0 } }) as any;

    await expect(productionPlanService.scoreLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d)).rejects.toMatchObject({
      code: 'RATE_MISSING',
    });
    expect(d.charge).not.toHaveBeenCalled();
  });
});
