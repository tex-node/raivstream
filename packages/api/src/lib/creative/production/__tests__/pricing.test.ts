import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invalidatePrefix } from '../../../cache';
import { interpret } from '../../intent/interpreter';
import { runCreativeProduction } from '../runner';
import { clampH3Duration, type VideoSpec } from '../capabilityRouter';
import { buildLongFilmPlan, planLongFilm } from '../longFilm';
import { buildCreativePlan } from '../plan';
import { estimateProduction, priceClip, priceStill } from '../pricing';

/** The seed rates. `generate:flux_kontext` deliberately has none, as in production. */
const RATES: Record<string, number> = {
  'generate:flux2': 80,
  'generate:flux2_edit': 80,
  'generate:h3_max': 200,
  'generate:h3_max_480p': 80,
};

const FILM = { userId: 'u1', projectId: 'p1' };
const CAST = ['Amara', 'Bola', 'Chidi'];

function ratesPrisma(rates: Record<string, number> = RATES, references: string[] = []) {
  return {
    featureCreditRate: {
      findUnique: async ({ where }: any) =>
        rates[where.featureKey] ? { creditsPerUnit: rates[where.featureKey], isActive: true } : null,
    },
    creativeProject: { findMany: async () => [{ id: 'p1' }] },
    characterReferenceAsset: {
      findMany: async () => references.map((assetUrl, index) => ({
        id: `r${index}`, assetUrl, projectId: 'p1', characterName: CAST[index], approvedAt: new Date(), character: null,
      })),
    },
  } as any;
}

/** A runnable project whose ledger records every charge. */
function runnable(plan: unknown, bible: unknown = null, references: string[] = []) {
  const charges: Array<{ featureKey: string; amount: number }> = [];
  const refunds: number[] = [];
  const assets: any[] = [];
  const run: any = { id: 'run1', creditCeiling: null, creditsSpent: 0 };
  const tx = {
    creditBalance: {
      updateMany: async () => ({ count: 1 }),
      findUnique: async () => ({ balance: 50_000 }),
      upsert: async () => ({ balance: 50_000 }),
    },
    creditTransaction: {
      findUnique: async () => null,
      create: async ({ data }: any) => {
        if (data.amount < 0) charges.push({ featureKey: data.featureKey, amount: -data.amount });
        else refunds.push(data.amount);
        return data;
      },
    },
  };
  const prisma: any = {
    ...ratesPrisma(RATES, references),
    ...tx,
    $transaction: async (fn: any) => fn(tx),
    creativeProject: {
      findMany: async () => [{ id: 'p1' }],
      findUnique: async () => ({ id: 'p1', userId: 'u1', status: 'GENERATING', productionPlan: { plan }, bible }),
      update: async () => ({}),
    },
    creativeProductionRun: {
      create: async () => run,
      findUnique: async () => run,
      findFirst: async () => null,
      update: async ({ data }: any) => Object.assign(run, data),
    },
    creativeProducedAsset: {
      findMany: async () => [],
      create: async ({ data }: any) => { assets.push({ id: `a${assets.length}`, ...data }); return assets.at(-1); },
      update: async ({ where, data }: any) => Object.assign(assets.find((a) => a.id === where.id), data),
    },
  };
  return { prisma, charges, refunds, assets };
}

const media = () => ({
  generateStill: vi.fn(async () => ({ assetUrl: 'r2://still' })),
  generateVideo: vi.fn(async () => ({ assetUrl: 'r2://clip' })),
  extractLastFrame: vi.fn(async () => 'r2://frame'),
});

const adPlan = (durationSeconds?: number) =>
  buildCreativePlan({ projectType: 'COMMERCIAL', brief: { originalIntent: 'An advert for my candles', durationSeconds } });

beforeEach(async () => {
  await invalidatePrefix('feature:rate:');
  vi.stubEnv('VIDEO_PER_SECOND_PRICING', 'true');
});
afterEach(() => vi.unstubAllEnvs());

describe('a film is as long as it was asked to be', () => {
  it.each([
    [15, [4, 4, 4, 4]],
    [30, [8, 8, 7, 7]],
    [45, [12, 11, 11, 11]],
    [60, [15, 15, 15, 15]],
    [600, [15, 15, 15, 15]],
  ])('%i seconds', (asked, expected) => {
    const plan = adPlan(asked);
    expect(plan.scenes.map((scene) => scene.estimatedDurationSeconds)).toEqual(expected);
    for (const scene of plan.scenes) {
      expect(clampH3Duration(scene.estimatedDurationSeconds)).toBe(scene.estimatedDurationSeconds);
      expect(scene.shots.reduce((sum, shot) => sum + shot.durationSeconds, 0)).toBe(scene.estimatedDurationSeconds);
      expect(scene.shots.every((shot) => shot.durationSeconds >= 1)).toBe(true);
    }
  });

  it('says so when the exact length is not possible, and stays quiet when it is', () => {
    expect(adPlan(15).notes.join(' ')).toContain('shortest this film can be is 16s');
    expect(adPlan(90).notes.join(' ')).toContain('longest this film can be is 60s');
    expect(adPlan(30).notes.join(' ')).not.toContain('You asked for');
  });

  it('keeps the old timing when no length was given', () => {
    expect(adPlan().scenes.map((scene) => scene.estimatedDurationSeconds)).toEqual([16, 16, 16, 16]);
  });

  it.each([
    ['a 15 second advert', 15], ['a 15-second advert', 15], ['an advert of 15 seconds', 15],
    ['a film of 2 minutes', 120], ['a 1 minute film', 60], ['30 secs please', 30],
  ])('reads the length from "%s"', (text, seconds) => {
    expect(interpret(text).explicit.durationSeconds).toBe(seconds);
  });

  it('a length in the brief does not shrink the scenes of a long film', () => {
    const film = buildLongFilmPlan({ projectType: 'STORY', targetSeconds: 180, brief: { originalIntent: 'x', durationSeconds: 15 } });
    expect(film.sceneCount).toBe(12);
  });
});

describe('each picture and clip is charged at its own price', () => {
  it('scales pictures by the number of reference photos', async () => {
    const prisma = ratesPrisma();
    const credits = async (referenceCount: number) => (await priceStill(prisma, { referenceCount })).credits;
    expect(await Promise.all([0, 1, 2, 3, 4].map(credits))).toEqual([80, 80, 120, 160, 200]);
    expect((await priceStill(prisma, { referenceCount: 1, sourceImageUrl: 'x' })).featureKey).toBe('generate:flux2_edit');
  });

  it('uses the photo-picture rate once one is set, and the plain rate until then', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await priceStill(ratesPrisma(), { referenceCount: 0, sourceImageUrl: 'x' })).toEqual({ featureKey: 'generate:flux2', credits: 80 });
    await invalidatePrefix('feature:rate:');
    expect(await priceStill(ratesPrisma({ ...RATES, 'generate:flux_kontext': 150 }), { referenceCount: 0, sourceImageUrl: 'x' }))
      .toEqual({ featureKey: 'generate:flux_kontext', credits: 150 });
  });

  it('charges clips by the second, and flat while the flag is off', async () => {
    expect(await priceClip(ratesPrisma(), { durationSeconds: 15, resolution: '480P' })).toEqual({ featureKey: 'generate:h3_max_480p', credits: 1200 });
    vi.stubEnv('VIDEO_PER_SECOND_PRICING', 'false');
    expect(await priceClip(ratesPrisma(), { durationSeconds: 15, resolution: '480P' })).toEqual({ featureKey: 'generate:h3_max', credits: 200 });
  });

  it('refuses rather than working for free when a rate is missing', async () => {
    await expect(priceClip(ratesPrisma({}), { durationSeconds: 5, resolution: '480P' })).rejects.toMatchObject({ code: 'RATE_MISSING' });
  });
});

describe('the price shown is the price charged', () => {
  it('a 15 second film: 1,600 credits, and the run completes inside its ceiling', async () => {
    const plan = adPlan(15);
    const { prisma, charges } = runnable(plan);
    const estimate = await estimateProduction(prisma, FILM, plan, null);
    expect(estimate).toEqual({ totalCredits: 1600, remainingCredits: 1600, creditCeiling: 1760 });

    const result = await runCreativeProduction(prisma, { projectId: 'p1' }, media(), { creditCeiling: estimate.creditCeiling });
    expect(result).toMatchObject({ generated: 8, failed: 0 });
    expect(charges.reduce((sum, charge) => sum + charge.amount, 0)).toBe(estimate.totalCredits);
    expect(charges.filter((charge) => charge.featureKey === 'generate:h3_max_480p')).toHaveLength(4);
  });

  it('counts each character\'s picture in both', async () => {
    const bible = { characters: CAST.map((name) => ({ name, visualDescription: 'a baker in a yellow apron' })) };
    const plan = buildCreativePlan({ projectType: 'STORY', brief: { originalIntent: 'x', durationSeconds: 16 }, bible: bible as never });
    const { prisma, charges } = runnable(plan, bible, ['1.png', '2.png', '3.png']);
    const estimate = await estimateProduction(prisma, FILM, plan, bible as never);
    expect(estimate.totalCredits).toBe(4 * (160 + 320));

    const deps = media();
    await runCreativeProduction(prisma, { projectId: 'p1' }, deps, { creditCeiling: estimate.creditCeiling });
    expect(charges.reduce((sum, charge) => sum + charge.amount, 0)).toBe(estimate.totalCredits);
    expect((deps.generateStill.mock.calls as any)[0][0].referenceImageUrls).toHaveLength(3);
  });

  it('gives back the full clip price when a clip fails', async () => {
    const plan = adPlan(60);
    const { prisma, refunds } = runnable(plan);
    const deps = media();
    deps.generateVideo.mockRejectedValueOnce(new Error('provider down'));
    await runCreativeProduction(prisma, { projectId: 'p1' }, deps, { creditCeiling: 10_000, maxAttempts: 1 });
    expect(refunds).toEqual([1200]);
  });

  it('does not count scenes that are already made', async () => {
    const plan = adPlan(15);
    const estimate = await estimateProduction(ratesPrisma(), FILM, plan, null, new Set(['SCENE_01:-:IMAGE', 'SCENE_01:-:VIDEO']));
    expect(estimate.remainingCredits).toBe(1200);
    expect(estimate.totalCredits).toBe(1600);
  });

  it('prices a long film from the rates, not from 280 a scene', async () => {
    const film = await planLongFilm(ratesPrisma(), FILM, { projectType: 'STORY', targetSeconds: 180 });
    expect(film.sceneCount).toBe(12);
    expect(film.estimatedCredits).toBe(12 * (80 + 1200));
    expect(film.creditCeiling).toBeGreaterThan(film.estimatedCredits);
  });

  it('sends the planned length to the video model', async () => {
    const plan = adPlan(30);
    const deps = media();
    await runCreativeProduction(runnable(plan).prisma, { projectId: 'p1' }, deps);
    expect((deps.generateVideo.mock.calls as unknown as Array<[VideoSpec]>).map(([spec]) => spec.durationSeconds)).toEqual([8, 8, 7, 7]);
  });
});
