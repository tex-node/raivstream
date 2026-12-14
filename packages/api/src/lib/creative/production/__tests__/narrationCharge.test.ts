import { describe, expect, it, vi } from 'vitest';
import { productionPlanService } from '../service';

/**
 * Narration charging (2026-12-14). Narration was free during launch; selling it now means the charge has to behave like every
 * other creative asset: per scene, refunded when the scene cannot be voiced, and persisted per scene so a failure at scene 6
 * does not make the creator pay for scenes 1-5 twice on retry.
 */

const PLAN = {
  scenes: [
    { sceneId: 'S1', narration: 'A dog waits at the fence.' },
    { sceneId: 'S2', narration: 'He follows the bell.' },
  ],
  totalRuntimeSeconds: 32,
};

function fakePrisma(plan: unknown = PLAN) {
  const updates: unknown[] = [];
  return {
    prisma: {
      creativeProject: { findFirst: vi.fn(async () => ({ id: 'p1', productionPlan: { id: 'plan-1', version: 1, plan, preview: null } })) },
      creativeProductionPlan: { update: vi.fn(async (args: unknown) => { updates.push(args); return {}; }) },
    } as never,
    updates,
  };
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    rate: { configured: true, cost: 20 },
    charge: vi.fn(async () => 20),
    refund: vi.fn(async () => undefined),
    synthesize: vi.fn(async () => ({ audio: Buffer.from('x'), contentType: 'audio/mpeg', model: 'm', voice: 'v' })),
    upload: vi.fn(async (_buffer: Buffer, key: string) => `https://cdn/${key.split('/').pop()}`),
    ...overrides,
  } as never;
}

describe('narrateLongFilm charging', () => {
  it('charges per scene, persists after each, and reports the total', async () => {
    const { prisma, updates } = fakePrisma();
    const d = deps() as any;

    const result = await productionPlanService.narrateLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d);

    expect(result.chargedCredits).toBe(40);
    expect(result.narrated).toBe(2);
    expect(d.charge).toHaveBeenCalledTimes(2);
    expect(d.refund).not.toHaveBeenCalled();
    // One write per scene, so a later failure cannot discard paid work.
    expect(updates).toHaveLength(2);
  });

  it('does not charge scenes that are already voiced', async () => {
    const { prisma } = fakePrisma({ scenes: [{ sceneId: 'S1', narration: 'one', narrationUrl: 'https://cdn/one.mp3' }] });
    const d = deps() as any;

    const result = await productionPlanService.narrateLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d);

    expect(result.chargedCredits).toBe(0);
    expect(result.skipped).toBe(1);
    expect(d.charge).not.toHaveBeenCalled();
  });

  it('refunds the failing scene, stops, and keeps the scenes already paid for', async () => {
    const { prisma, updates } = fakePrisma();
    const d = deps({
      synthesize: vi.fn(async () => {
        if (d.synthCalls++ > 0) throw new Error('provider down');
        return { audio: Buffer.from('x'), contentType: 'audio/mpeg', model: 'm', voice: 'v' };
      }),
    }) as any;
    d.synthCalls = 0;

    await expect(productionPlanService.narrateLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d)).rejects.toThrow('provider down');

    expect(d.refund).toHaveBeenCalledTimes(1);
    expect(d.refund).toHaveBeenCalledWith('S2', 20);
    expect(updates).toHaveLength(1);
  });

  it('fails closed when no narration rate is configured', async () => {
    const { prisma } = fakePrisma();
    const d = deps({ rate: { configured: false, cost: 0 } }) as any;

    await expect(productionPlanService.narrateLongFilm(prisma, { projectId: 'p1', userId: 'u1' }, d)).rejects.toMatchObject({
      code: 'RATE_MISSING',
    });
    expect(d.charge).not.toHaveBeenCalled();
    expect(d.synthesize).not.toHaveBeenCalled();
  });
});
