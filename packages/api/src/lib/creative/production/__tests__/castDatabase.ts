import { vi } from 'vitest';

/** A small in-memory database that evaluates the real where clauses. */
export type Row = Record<string, any>;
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

export const CAST = [
  { name: 'Ada', visualDescription: 'A tall woman; appearance proposed and pending creator approval.' },
  { name: 'Max', visualDescription: 'a golden puppy' },
];

export function castDatabase(options: { rate?: number; balance?: number; characters?: Row[]; status?: string } = {}) {
  const projects: Row[] = ['film', 'sequel'].map((id) => ({
    id, title: `The ${id}`, seriesId: 'series', userId: 'owner', status: options.status ?? 'APPROVED',
    bible: { id: `bible-${id}`, characters: options.characters ?? CAST, visualLanguage: { style: 'watercolour' } },
  }));
  const refs: Row[] = [];
  const members: Row[] = [];
  const avatars: Row[] = [];
  const characters: Row[] = [];
  /** A picture with the rows it points at, so conditions on those rows are really evaluated. */
  const linked = (row: Row): Row => ({
    ...row,
    castMember: members.find((member) => member.id === row.castMemberId) ?? null,
    character: characters.find((character) => character.id === row.characterId) ?? null,
  });
  const find = (where?: Row) => refs.filter((row) => matches(linked(row), where));
  const ledger: Row[] = [];
  const balance = { value: options.balance ?? 1000 };
  let clock = 0;
  const prisma: any = {
    creativeProject: {
      findFirst: async ({ where }: Row) => [...projects].reverse().find((row) => matches(row, where)) ?? null,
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
      findFirst: async ({ where }: Row) => { const row = find(where)[0]; return row ? linked(row) : null; },
      findMany: async ({ where }: Row) => find(where).sort((a, b) => b.order - a.order).map(linked),
      count: async ({ where }: Row) => find(where).length,
      create: async ({ data }: Row) => {
        if (refs.some((row) => row.id === data.id)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        const row = { id: `ref${clock}`, characterId: null, castMemberId: null, approvedAt: null, category: 'CHARACTER', createdAt: new Date(), order: (clock += 1), ...data };
        refs.push(row);
        return row;
      },
      update: async ({ where, data }: Row) => Object.assign(refs.find((row) => row.id === where.id)!, data),
      updateMany: async ({ where, data }: Row) => {
        const hit = find(where);
        hit.forEach((row) => Object.assign(row, data));
        return { count: hit.length };
      },
      deleteMany: async ({ where }: Row) => {
        const hit = find(where);
        hit.forEach((row) => refs.splice(refs.indexOf(row), 1));
        return { count: hit.length };
      },
    },
    savedCastMember: {
      findFirst: async ({ where }: Row) => members.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: Row) => members.filter((row) => matches(row, where))
        .map((row) => ({ ...row, castings: refs.filter((ref) => ref.castMemberId === row.id).map(linked) })),
      count: async ({ where }: Row) => members.filter((row) => matches(row, where)).length,
      upsert: async ({ where, create }: Row) => {
        const existing = members.find((row) => matches(row, where.userId_pictureUrl));
        if (existing) return existing;
        const row = { id: `member${members.length + 1}`, isRealPerson: false, ...create };
        members.push(row);
        return row;
      },
      updateMany: async ({ where, data }: Row) => members.filter((row) => matches(row, where)).forEach((row) => Object.assign(row, data)),
      deleteMany: async ({ where }: Row) => members.filter((row) => matches(row, where)).forEach((row) => members.splice(members.indexOf(row), 1)),
    },
    savedAvatar: { findFirst: async ({ where }: Row) => avatars.find((row) => matches(row, where)) ?? null },
    storyProject: { findMany: async ({ where }: Row) => characters.map((row) => row.project).filter((row) => matches(row, where)) },
    storyCharacterMemory: {
      findFirst: async ({ where }: Row) => characters.find((row) => matches(row, where)) ?? null,
      update: async ({ where, data }: Row) => Object.assign(characters.find((row) => row.id === where.id)!, data),
      updateMany: async ({ where, data }: Row) => characters.filter((row) => matches(row, where)).forEach((row) => Object.assign(row, data)),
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
  return { prisma, projects, refs, ledger, balance, members, avatars, characters };
}
