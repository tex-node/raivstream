import { describe, expect, it, vi } from 'vitest';
import { assertCastApproved, resolveCreativeReferences } from '../identityBlock';

/** The bridge between cast pictures and production: what resolution sees, and the gate that refuses without approval. */

const characters = [
  { name: 'Lighthouse Keeper', visualDescription: 'a weathered man in a yellow oilskin' },
  { name: 'Lost Bird', visualDescription: 'a small grey seabird with a banded leg' },
];

const approvedRow = (characterName: string) => ({
  id: characterName, characterName, projectId: 'p1', assetUrl: `https://cdn/${characterName}.png`, approvedAt: new Date(), character: null,
});

describe('proof 2: the resolver sees a characterName-matched row with no characterId', () => {
  it('queries both branches and gives one picture per character', async () => {
    const findMany = vi.fn(async () => [
      { id: '3', characterName: 'Lost Bird', assetUrl: 'https://cdn/bird.png' },
      { id: '2', characterName: 'Lighthouse Keeper', assetUrl: 'https://cdn/keeper.png' },
      { id: '1', characterName: 'Lighthouse Keeper', assetUrl: 'https://cdn/keeper-old.png' },
    ]);
    const prisma = { creativeProject: { findMany: async () => [] }, characterReferenceAsset: { findMany } } as never;
    const urls = await resolveCreativeReferences(prisma, 'u', characters);

    expect(urls).toEqual(['https://cdn/keeper.png', 'https://cdn/bird.png']);
    const where = (findMany.mock.calls[0] as unknown as [{ where: { AND: unknown[] } }])[0].where;
    // the bridge itself: a relation-only match would never see a creative-owned row
    expect(where.AND).toContainEqual({
      OR: [
        { character: { name: { in: ['Lighthouse Keeper', 'Lost Bird'] } } },
        { characterName: { in: ['Lighthouse Keeper', 'Lost Bird'] } },
      ],
    });
  });
});

describe('proof 3: production refuses until every cast character is approved', () => {
  it('throws with the unapproved characters named', async () => {
    const prisma = {
      creativeProject: { findMany: async () => [{ id: 'p' }] }, characterReferenceAsset: {
        findMany: async () => [approvedRow('Lighthouse Keeper')],
      },
    } as never;
    await expect(assertCastApproved(prisma, { projectId: 'p', userId: 'u', characters })).rejects.toThrow(/CAST_NOT_APPROVED.*Lost Bird/);
  });

  it('passes when every character is approved', async () => {
    const prisma = {
      creativeProject: { findMany: async () => [{ id: 'p' }] }, characterReferenceAsset: {
        findMany: async () => [approvedRow('Lighthouse Keeper'), approvedRow('Lost Bird')],
      },
    } as never;
    await expect(assertCastApproved(prisma, { projectId: 'p', userId: 'u', characters })).resolves.toBeUndefined();
  });

  it('a cast with no characters does not block production', async () => {
    const prisma = { creativeProject: { findMany: async () => [{ id: 'p' }] }, characterReferenceAsset: { findMany: async () => [] } } as never;
    await expect(assertCastApproved(prisma, { projectId: 'p', userId: 'u', characters: [] })).resolves.toBeUndefined();
  });
});

describe('the gate is wired into the production path, not just exported', () => {
  // The production service is flag-gated, so the wired path is only reached with it open.
  process.env.RAIVSTREAM_5_ENABLED = 'true';
  process.env.RAIVSTREAM_5_PRODUCTION_ENABLED = 'true';

  const projectRow = (bible: unknown) => ({
    id: 'p1',
    userId: 'u1',
    status: 'APPROVED',
    projectType: 'STORY',
    productionPlan: { plan: { scenes: [] } },
    brief: null,
    bible,
  });

  function producePrisma(bible: unknown, approved: Array<{ characterName: string }>) {
    const prisma: any = {
      creativeProject: { findFirst: async () => projectRow(bible), findMany: async () => [{ id: 'p1' }] },
      characterReferenceAsset: { findMany: async () => approved.map((row) => approvedRow(row.characterName)) },
      creativeProductionRun: { findFirst: async () => null, create: async () => ({ id: 'run1' }) },
      creativeProducedAsset: { findMany: async () => [], count: async () => 0, updateMany: async () => ({ count: 0 }) },
    };
    return prisma;
  }

  it('produce() refuses a real production while a cast reference is unapproved', async () => {
    const { ProductionPlanService } = await import('../service');
    const prisma = producePrisma({ characters: [{ name: 'Lighthouse Keeper' }] }, []);
    await expect(
      new ProductionPlanService().produce(prisma, { projectId: 'p1', userId: 'u1' }, { enqueue: async () => undefined }),
    ).rejects.toThrow(/CAST_NOT_APPROVED.*Lighthouse Keeper/);
  });

  it('produce() passes the gate once every cast character is approved', async () => {
    const { ProductionPlanService } = await import('../service');
    const prisma = producePrisma({ characters: [{ name: 'Lighthouse Keeper' }] }, [{ characterName: 'Lighthouse Keeper' }]);
    // It may fail later on an incomplete stub; the assertion is that the failure is NOT the gate.
    await expect(
      new ProductionPlanService().produce(prisma, { projectId: 'p1', userId: 'u1' }, { enqueue: async () => undefined }),
    ).rejects.not.toThrow(/CAST_NOT_APPROVED/).catch(() => undefined);
    let gateError: unknown = null;
    try {
      await new ProductionPlanService().produce(prisma, { projectId: 'p1', userId: 'u1' }, { enqueue: async () => undefined });
    } catch (error) {
      gateError = error;
    }
    expect(String((gateError as Error)?.message ?? '')).not.toMatch(/CAST_NOT_APPROVED/);
  });

  it('a project with no cast is not blocked', async () => {
    const { ProductionPlanService } = await import('../service');
    const prisma = producePrisma({ characters: [] }, []);
    let gateError: unknown = null;
    try {
      await new ProductionPlanService().produce(prisma, { projectId: 'p1', userId: 'u1' }, { enqueue: async () => undefined });
    } catch (error) {
      gateError = error;
    }
    expect(String((gateError as Error)?.message ?? '')).not.toMatch(/CAST_NOT_APPROVED/);
  });
});

describe('the gate is ABOVE the early returns (the placement bug)', () => {
  // Production evidence: project stuck in GENERATING returned already_running and never
  // reached the gate, so production did not refuse while the unit test passed. A gate an
  // earlier return can skip is not blocking. This test constructs exactly that state.
  function prismaFor(status: string, approved: string[]) {
    const prisma: any = {
      creativeProject: {
        findMany: async () => [{ id: 'p1' }],
        findFirst: async () => ({ id: 'p1', userId: 'u1', status, projectType: 'STORY', productionPlan: { plan: { scenes: [] } }, brief: null, bible: { characters: [{ name: 'Lighthouse Keeper' }] } }),
      },
      characterReferenceAsset: { findMany: async () => approved.map(approvedRow) },
      creativeProductionRun: { findFirst: async () => null, create: async () => ({ id: 'run1' }) },
      creativeProducedAsset: { findMany: async () => [], count: async () => 0, updateMany: async () => ({ count: 0 }) },
    };
    return prisma;
  }

  it('refuses even when the project would take the already_running early return', async () => {
    process.env.RAIVSTREAM_5_ENABLED = 'true';
    process.env.RAIVSTREAM_5_PRODUCTION_ENABLED = 'true';
    const { ProductionPlanService } = await import('../service');
    // GENERATING is the state that returned already_running and skipped the gate.
    await expect(
      new ProductionPlanService().produce(prismaFor('GENERATING', []), { projectId: 'p1', userId: 'u1' }, { enqueue: async () => undefined }),
    ).rejects.toThrow(/CAST_NOT_APPROVED.*Lighthouse Keeper/);
  });

  it('still returns already_running once the cast is approved', async () => {
    process.env.RAIVSTREAM_5_ENABLED = 'true';
    process.env.RAIVSTREAM_5_PRODUCTION_ENABLED = 'true';
    const { ProductionPlanService } = await import('../service');
    const result = await new ProductionPlanService().produce(prismaFor('GENERATING', ['Lighthouse Keeper']), { projectId: 'p1', userId: 'u1' }, { enqueue: async () => undefined });
    expect(result).toEqual({ started: false, reason: 'already_running' });
  });
});
