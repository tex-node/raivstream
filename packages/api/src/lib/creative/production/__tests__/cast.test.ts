import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { approveCastPicture, listCast, makeCastPicture, undoCastApproval } from '../cast';
import { resolveCreativeReferences } from '../identityBlock';
import { ProductionPlanService } from '../service';

/** A small in-memory database that evaluates the real where clauses. */
type Row = Record<string, any>;
function matches(row: Row | null, where: Row = {}): boolean {
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return condition.every((part: Row) => matches(row, part));
    if (key === 'OR') return condition.some((part: Row) => matches(row, part));
    const value = row?.[key] ?? null;
    if (condition === null || typeof condition !== 'object') return value === condition;
    if ('in' in condition) return condition.in.includes(value);
    if ('not' in condition) return value !== condition.not;
    if ('lt' in condition) return value < condition.lt;
    return value !== null && matches(value, condition);
  });
}

const CAST = [
  { name: 'Ada', visualDescription: 'A tall woman; appearance proposed and pending creator approval.' },
  { name: 'Max', visualDescription: 'a golden puppy' },
];

function database(options: { rate?: number; balance?: number; characters?: Row[]; status?: string } = {}) {
  const projects: Row[] = ['film', 'sequel'].map((id) => ({
    id, userId: 'owner', status: options.status ?? 'APPROVED',
    bible: { id: `bible-${id}`, characters: options.characters ?? CAST, visualLanguage: { style: 'watercolour' } },
  }));
  const refs: Row[] = [];
  const ledger: Row[] = [];
  const balance = { value: options.balance ?? 1000 };
  let clock = 0;
  const prisma: any = {
    creativeProject: {
      findFirst: async ({ where }: Row) => projects.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: Row) => projects.filter((row) => matches(row, where)),
      update: vi.fn(),
    },
    creativeProductionPlan: { create: vi.fn(), update: vi.fn() },
    creativeBible: {
      update: async ({ where, data }: Row) => {
        projects.find((row) => row.bible.id === where.id)!.bible.characters = data.characters;
      },
    },
    characterReferenceAsset: {
      findFirst: async ({ where }: Row) => refs.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: Row) => refs.filter((row) => matches(row, where)).sort((a, b) => b.order - a.order),
      count: async ({ where }: Row) => refs.filter((row) => matches(row, where)).length,
      create: async ({ data }: Row) => {
        if (refs.some((row) => row.id === data.id)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        refs.push({ characterId: null, approvedAt: null, createdAt: new Date(), order: (clock += 1), ...data });
      },
      update: async ({ where, data }: Row) => Object.assign(refs.find((row) => row.id === where.id)!, data),
      updateMany: async ({ where, data }: Row) => {
        const hit = refs.filter((row) => matches(row, where));
        hit.forEach((row) => Object.assign(row, data));
        return { count: hit.length };
      },
    },
    featureCreditRate: { findUnique: async () => (options.rate === 0 ? null : { creditsPerUnit: options.rate ?? 80, isActive: true }) },
    creditTransaction: {
      findUnique: async ({ where }: Row) => ledger.find((row) => row.idempotencyKey === where.idempotencyKey) ?? null,
      create: async ({ data }: Row) => void ledger.push(data),
    },
    creditBalance: {
      findUnique: async () => ({ balance: balance.value }),
      updateMany: async ({ where, data }: Row) => {
        if (balance.value < where.balance.gte) return { count: 0 };
        balance.value -= data.balance.decrement;
        return { count: 1 };
      },
      upsert: async ({ update }: Row) => ({ balance: (balance.value += update.balance.increment) }),
    },
    $transaction: async (work: any) => (typeof work === 'function' ? work(prisma) : Promise.all(work)),
  };
  return { prisma, projects, refs, ledger, balance };
}

const moderate = async () => ({ allowed: true }) as never;
const painter = () => {
  let count = 0;
  return vi.fn(async (..._args: any[]) => ({ assetUrl: `https://cdn/${(count += 1)}.png` }));
};
const at = { projectId: 'film', userId: 'owner' };
const order = (name: string, over: Row = {}) => ({ ...at, name, maxCredits: 80, ...over });

beforeEach(() => {
  vi.stubEnv('RAIVSTREAM_5_ENABLED', 'true');
  vi.stubEnv('RAIVSTREAM_5_PRODUCTION_ENABLED', 'true');
  vi.stubEnv('RAIVSTREAM_5_PREVIEW_ENABLED', 'true');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('making a cast picture', () => {
  it('charges the shown price once and waits for approval', async () => {
    const db = database();
    const generate = painter();
    const made = await makeCastPicture(db.prisma, order('Ada'), { generate, moderate });

    expect(made).toMatchObject({ url: 'https://cdn/1.png', creditsUsed: 80 });
    expect(db.balance.value).toBe(920);
    expect(db.refs[0]).toMatchObject({ status: 'READY', userId: 'owner', projectId: 'film', approvedAt: null });
    const prompt = (generate.mock.calls[0]![0] as Row).prompt as string;
    expect(prompt).toContain('watercolour');
    expect(prompt).not.toMatch(/pending creator approval/);
    const state = await listCast(db.prisma, at);
    expect(state).toMatchObject({ price: 80, ready: false });
    expect(state.members[0]).toMatchObject({ name: 'Ada', approved: null, making: false, error: null });
  });

  it('makes and charges one picture when two clicks arrive together', async () => {
    const db = database();
    const generate = painter();
    const results = await Promise.allSettled([1, 2].map(() => makeCastPicture(db.prisma, order('Ada'), { generate, moderate })));
    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(db.balance.value).toBe(920);
  });

  it('refunds a picture the provider could not make, and a retry is charged afresh', async () => {
    const db = database();
    const broken = vi.fn(async () => { throw new Error('provider secret detail'); });
    await expect(makeCastPicture(db.prisma, order('Ada'), { generate: broken, moderate })).rejects.toThrow(/not been charged/);
    expect(db.balance.value).toBe(1000);
    expect((await listCast(db.prisma, at)).members[0]!.error).toBe('This picture could not be made. You have not been charged.');

    await makeCastPicture(db.prisma, order('Ada'), { generate: painter(), moderate });
    expect(db.balance.value).toBe(920);
  });

  it('refunds once when a restart interrupted the work', async () => {
    const db = database();
    void makeCastPicture(db.prisma, order('Ada'), { generate: () => new Promise(() => undefined), moderate });
    await vi.waitFor(() => expect(db.balance.value).toBe(920));
    expect((await listCast(db.prisma, at)).members[0]!.making).toBe(true);
    db.refs[0]!.createdAt = new Date(Date.now() - 11 * 60_000);
    await listCast(db.prisma, at);
    await listCast(db.prisma, at);
    expect(db.balance.value).toBe(1000);
    expect(db.refs[0]!.status).toBe('FAILED');
  });

  it('keeps the row open when the refund itself fails, so it is tried again', async () => {
    const db = database();
    const upsert = db.prisma.creditBalance.upsert;
    db.prisma.creditBalance.upsert = async () => { throw new Error('database away'); };
    await expect(makeCastPicture(db.prisma, order('Ada'), { generate: async () => { throw new Error('x'); }, moderate })).rejects.toThrow();
    expect(db.refs[0]!.status).toBe('GENERATING');
    db.prisma.creditBalance.upsert = upsert;
    db.refs[0]!.createdAt = new Date(Date.now() - 11 * 60_000);
    await listCast(db.prisma, at);
    expect(db.balance.value).toBe(1000);
  });

  it.each([
    ['a refused description', {}, {}, async () => ({ allowed: false, reason: 'no' }) as never, /./],
    ['a price above the one shown', { rate: 120 }, {}, moderate, /now costs 120/],
    ['a missing price', { rate: 0 }, {}, moderate, /no price/],
    ['a name outside the cast', {}, { name: 'Zed' }, moderate, /not in this film/],
    ['someone else\'s film', {}, { userId: 'stranger' }, moderate, /not found/],
    ['too few credits', { balance: 10 }, {}, moderate, /credit/i],
  ])('charges nothing for %s', async (_label, options, over, check, message) => {
    const db = database(options);
    const generate = painter();
    await expect(makeCastPicture(db.prisma, order('Ada', over), { generate, moderate: check })).rejects.toThrow(message);
    expect(generate).not.toHaveBeenCalled();
    expect(db.ledger).toHaveLength(0);
  });
});

describe('approving a cast picture', () => {
  async function withPictures() {
    const db = database();
    const generate = painter();
    const first = await makeCastPicture(db.prisma, order('Ada'), { generate, moderate });
    const second = await makeCastPicture(db.prisma, order('Ada', { description: 'A short woman with a red scarf' }), { generate, moderate });
    return { db, first, second };
  }

  it('keeps the approved picture in use until another one is approved', async () => {
    const { db, first, second } = await withPictures();
    await approveCastPicture(db.prisma, { ...at, assetId: first.assetId });
    expect(await resolveCreativeReferences(db.prisma, 'owner', CAST, 'film')).toEqual([first.url]);

    await approveCastPicture(db.prisma, { ...at, assetId: second.assetId });
    expect(await resolveCreativeReferences(db.prisma, 'owner', CAST, 'film')).toEqual([second.url]);
    expect(db.refs.filter((row) => row.approvedAt)).toHaveLength(1);
  });

  it('carries the words behind the approved picture into the film', async () => {
    const { db, second } = await withPictures();
    expect(db.projects[0]!.bible.characters[0].visualDescription).toMatch(/tall woman/);
    await approveCastPicture(db.prisma, { ...at, assetId: second.assetId });
    expect(db.projects[0]!.bible.characters[0].visualDescription).toBe('A short woman with a red scarf');
    expect(db.projects[0]!.bible.characters[1]).toEqual(CAST[1]);
  });

  it('offers an approved character in the next film, where undoing leaves the first film alone', async () => {
    const { db, first } = await withPictures();
    await approveCastPicture(db.prisma, { ...at, assetId: first.assetId });
    const sequel = { ...at, projectId: 'sequel' };
    expect((await listCast(db.prisma, sequel)).members[0]!.approved).toEqual({ url: first.url, fromElsewhere: true });
    await undoCastApproval(db.prisma, { ...sequel, name: 'Ada' });
    expect((await listCast(db.prisma, at)).members[0]!.approved).toEqual({ url: first.url, fromElsewhere: false });
  });

  it('prefers the picture approved in this film over one from another', async () => {
    const { db, first } = await withPictures();
    const own = await makeCastPicture(db.prisma, order('Ada', { projectId: 'sequel' }), { generate: async () => ({ assetUrl: 'https://cdn/own.png' }), moderate });
    await approveCastPicture(db.prisma, { ...at, projectId: 'sequel', assetId: own.assetId });
    await approveCastPicture(db.prisma, { ...at, assetId: first.assetId });
    expect(await resolveCreativeReferences(db.prisma, 'owner', CAST, 'sequel')).toEqual(['https://cdn/own.png']);
  });

  it('refuses a picture from another account or film, and any change while the film is being made', async () => {
    const { db, first } = await withPictures();
    await expect(approveCastPicture(db.prisma, { ...at, userId: 'stranger', assetId: first.assetId })).rejects.toThrow(/not found/);
    await expect(approveCastPicture(db.prisma, { ...at, projectId: 'sequel', assetId: first.assetId })).rejects.toThrow(/not ready/);
    db.projects[0]!.status = 'GENERATING';
    await expect(approveCastPicture(db.prisma, { ...at, assetId: first.assetId })).rejects.toThrow(/being made/);
    await expect(undoCastApproval(db.prisma, { ...at, name: 'Ada' })).rejects.toThrow(/being made/);
  });
});

describe('production and the cast', () => {
  const produce = (db: ReturnType<typeof database>) => new ProductionPlanService().produce(db.prisma, at, { enqueue: async () => undefined });

  it('opens once everyone is approved, and closes again when an approval is undone', async () => {
    const db = database();
    const generate = painter();
    await expect(produce(db)).rejects.toThrow(/CAST_NOT_APPROVED.*Ada, Max/);
    for (const { name } of CAST) {
      const made = await makeCastPicture(db.prisma, order(name), { generate, moderate });
      await approveCastPicture(db.prisma, { ...at, assetId: made.assetId });
    }
    expect((await listCast(db.prisma, at)).ready).toBe(true);
    await expect(produce(db)).rejects.not.toThrow(/CAST_NOT_APPROVED/);
    await undoCastApproval(db.prisma, { ...at, name: 'Max' });
    await expect(produce(db)).rejects.toThrow(/CAST_NOT_APPROVED.*for Max/);
  });

  it('asks for four pictures at most and names anyone drawn from words', async () => {
    const db = database({ characters: ['A', 'B', 'C', 'D', 'E', 'A'].map((name) => ({ name })) });
    const state = await listCast(db.prisma, at);
    expect(state.members.map((member) => member.name)).toEqual(['A', 'B', 'C', 'D']);
    expect(state.wordsOnly).toEqual(['E']);
    await expect(produce(db)).rejects.toThrow(/for A, B, C, D before/);
  });

  it('leaves a film without characters free to start', async () => {
    expect(await listCast(database({ characters: [] }).prisma, at)).toMatchObject({ ready: true, members: [] });
  });

  it('refuses a long film before replacing its plan', async () => {
    const db = database();
    await expect(
      new ProductionPlanService().startLongFilm(db.prisma, { ...at, targetSeconds: 180 }, { enqueue: async () => undefined }),
    ).rejects.toThrow(/CAST_NOT_APPROVED/);
    expect(db.prisma.creativeProductionPlan.create).not.toHaveBeenCalled();
    expect(db.prisma.creativeProject.update).not.toHaveBeenCalled();
  });
});
