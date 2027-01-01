import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { narrationChargeId, productionPlanService } from '../service';
import { creditKeys } from '../../../credits/idempotencyKeys';

/** The price on the Add narration and Add music buttons has to be the price that is charged. */

vi.mock('../../../cache', () => ({ cached: (_key: string, _ttl: number, load: () => unknown) => load(), invalidate: vi.fn() }));

const SCENES = [
  { sceneId: 'SCENE_01', narration: 'A dog waits at the fence.' },
  { sceneId: 'SCENE_02', narration: 'He follows the bell.' },
  { sceneId: 'SCENE_03', narration: '' },
];
const INPUT = { projectId: 'p1', userId: 'u1' };

function fakePrisma(options: { plan?: unknown; rates?: Record<string, number>; paid?: string[] } = {}) {
  const rates = options.rates ?? { 'creative:narration': 20, 'story:audio_generation': 100 };
  const plan = 'plan' in options ? options.plan : { scenes: SCENES };
  const charges: Array<{ amount: number; idempotencyKey: string }> = [];
  const db: any = {
    creativeProject: {
      findFirst: vi.fn(async ({ where }: any) => (where.userId === 'u1' ? { id: 'p1', productionPlan: plan ? { id: 'plan-1', plan } : null } : null)),
    },
    creativeProductionPlan: { update: vi.fn(async () => ({})), updateMany: vi.fn(async () => ({ count: 1 })) },
    featureCreditRate: {
      findUnique: vi.fn(async ({ where }: any) => (rates[where.featureKey] ? { creditsPerUnit: rates[where.featureKey], isActive: true } : null)),
    },
    creditBalance: { updateMany: vi.fn(async () => ({ count: 1 })), findUnique: vi.fn(async () => ({ balance: 1000 })) },
    creditTransaction: {
      findMany: vi.fn(async ({ where }: any) => (options.paid ?? []).filter((key) => where.idempotencyKey.in.includes(key)).map((idempotencyKey) => ({ idempotencyKey }))),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: any) => { charges.push(data); return data; }),
    },
    $transaction: async (run: any) => run(db),
  };
  return { prisma: db as never, charges };
}

const media = {
  synthesize: vi.fn(async () => ({ audio: Buffer.from('x'), contentType: 'audio/mpeg', model: 'm', voice: 'v' })),
  generate: vi.fn(async () => ({ audio: Buffer.from('x'), mimeType: 'audio/mpeg' })),
  upload: vi.fn(async (_buffer: Buffer, key: string) => `https://cdn/${key}`),
};

beforeEach(() => {
  vi.stubEnv('MUSIC_GENERATION_ENABLED', 'true');
  vi.stubEnv('FAL_KEY', 'test-key');
});
afterEach(() => vi.unstubAllEnvs());

describe('longFilmExtras', () => {
  it('shows exactly what each button then charges', async () => {
    const { prisma, charges } = fakePrisma();
    const extras = await productionPlanService.longFilmExtras(prisma, INPUT);
    expect(extras).toEqual({
      planned: true,
      narration: { scenes: 2, credits: 40, done: false },
      music: { credits: 100, done: false },
    });

    await productionPlanService.narrateLongFilm(prisma, { ...INPUT, maxCredits: 40 }, media as never);
    expect(charges.reduce((sum, row) => sum - row.amount, 0)).toBe(40);
    await productionPlanService.scoreLongFilm(prisma, { ...INPUT, maxCredits: 100 }, media as never);
    expect(charges.reduce((sum, row) => sum - row.amount, 0)).toBe(140);
  });

  it('refuses a higher price than the one shown, before charging', async () => {
    const { prisma, charges } = fakePrisma();
    await expect(productionPlanService.narrateLongFilm(prisma, { ...INPUT, maxCredits: 39 }, media as never)).rejects.toMatchObject({ code: 'PRICE_CHANGED' });
    await expect(productionPlanService.scoreLongFilm(prisma, { ...INPUT, maxCredits: 99 }, media as never)).rejects.toMatchObject({ code: 'PRICE_CHANGED' });
    expect(charges).toHaveLength(0);
  });

  it('identifies a narration charge by film, because every film has a SCENE_01', async () => {
    const { prisma, charges } = fakePrisma();
    await productionPlanService.narrateLongFilm(prisma, { ...INPUT, maxCredits: 40 }, media as never);
    expect(charges.map((row) => row.idempotencyKey)).toEqual(
      ['SCENE_01', 'SCENE_02'].map((id) => creditKeys.narration.charge('creative:narration', narrationChargeId('p1', id))),
    );
    expect(narrationChargeId('p1', 'SCENE_01')).not.toBe(narrationChargeId('p2', 'SCENE_01'));
  });

  it('leaves out what was already paid for', async () => {
    const { prisma } = fakePrisma({
      paid: [
        creditKeys.narration.charge('creative:narration', narrationChargeId('p1', 'SCENE_01')),
        creditKeys.music.charge('story:audio_generation', 'p1'),
      ],
    });
    const extras = await productionPlanService.longFilmExtras(prisma, INPUT);
    expect(extras.narration.credits).toBe(20);
    expect(extras.music.credits).toBe(0);
  });

  it('reports finished extras, missing prices, switched-off music and an unplanned film', async () => {
    const finished = fakePrisma({ plan: { scenes: [{ ...SCENES[0], narrationUrl: 'https://cdn/1.mp3' }], scoreUrl: 'https://cdn/score.mp3' } });
    const done = await productionPlanService.longFilmExtras(finished.prisma, INPUT);
    expect([done.narration.done, done.music.done]).toEqual([true, true]);

    const unpriced = await productionPlanService.longFilmExtras(fakePrisma({ rates: {} }).prisma, INPUT);
    expect([unpriced.narration.credits, unpriced.music.credits]).toEqual([null, null]);

    vi.stubEnv('MUSIC_GENERATION_ENABLED', 'false');
    expect((await productionPlanService.longFilmExtras(fakePrisma().prisma, INPUT)).music.credits).toBeNull();
    expect((await productionPlanService.longFilmExtras(fakePrisma({ plan: null }).prisma, INPUT)).planned).toBe(false);
  });

  it('does not price another creator’s film', async () => {
    await expect(productionPlanService.longFilmExtras(fakePrisma().prisma, { projectId: 'p1', userId: 'u2' })).rejects.toMatchObject({ code: 'PROJECT_NOT_FOUND' });
  });
});
