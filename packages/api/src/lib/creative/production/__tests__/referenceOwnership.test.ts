import { describe, expect, it } from 'vitest';
import { assertCastApproved, resolveCreativeReferences } from '../identityBlock';

/** Evaluates the real where clause against rows, so a missing owner condition fails here. */
type Where = Record<string, unknown>;
function matches(row: unknown, where: Where): boolean {
  const record = (row ?? null) as Record<string, unknown> | null;
  return Object.entries(where).every(([key, condition]) => {
    if (key === 'AND') return (condition as Where[]).every((part) => matches(row, part));
    if (key === 'OR') return (condition as Where[]).some((part) => matches(row, part));
    if (condition === undefined) return true;
    const value = record?.[key] ?? null;
    if (condition === null || typeof condition !== 'object') return value === condition;
    if ('in' in condition) return (condition.in as unknown[]).includes(value);
    if ('not' in condition) return value !== condition.not;
    return value !== null && matches(value, condition as Where);
  });
}

const PROJECTS = [
  { id: 'ada-film', userId: 'ada' },
  { id: 'ada-sequel', userId: 'ada' },
  { id: 'ben-film', userId: 'ben' },
];

const filmRow = (projectId: string, assetUrl: string, over: Where = {}) => ({
  projectId, userId: null, characterName: 'Max', character: null, status: 'READY', approvedAt: new Date(), assetUrl, ...over,
});
const storyRow = (owner: string, assetUrl: string) =>
  filmRow(`${owner}-story`, assetUrl, {
    characterName: null,
    approvedAt: null,
    character: { name: 'Max', approvedReferenceAssetId: 'ref', project: { userId: owner } },
  });

function database(rows: unknown[]) {
  return {
    creativeProject: { findMany: async ({ where }: { where: Where }) => PROJECTS.filter((project) => matches(project, where)) },
    characterReferenceAsset: { findMany: async ({ where }: { where: Where }) => rows.filter((row) => matches(row, where)) },
  } as never;
}

const max = [{ name: 'Max' }];

describe('character references stay with their owner', () => {
  it('uses only the owner\'s pictures when two accounts share a character name', async () => {
    const db = database([filmRow('ben-film', 'ben-1'), storyRow('ben', 'ben-2'), filmRow('ada-film', 'ada-1'), storyRow('ada', 'ada-2')]);
    expect(await resolveCreativeReferences(db, 'ada', max)).toEqual(['ada-1', 'ada-2']);
    expect(await resolveCreativeReferences(db, 'ben', max)).toEqual(['ben-1', 'ben-2']);
  });

  it('still reuses a character across the same person\'s projects', async () => {
    const db = database([filmRow('ada-film', 'ada-1')]);
    await expect(assertCastApproved(db, { projectId: 'ada-sequel', userId: 'ada', characters: max })).resolves.toBeUndefined();
  });

  it('matches a row that only records its owner', async () => {
    expect(await resolveCreativeReferences(database([filmRow('old-story', 'ada-1', { userId: 'ada' })]), 'ada', max)).toEqual(['ada-1']);
  });

  it.each([['film', filmRow('ben-film', 'ben-1')], ['story', storyRow('ben', 'ben-2')]])(
    'does not accept another account\'s %s approval',
    async (_kind, row) => {
      await expect(assertCastApproved(database([row]), { projectId: 'ada-film', userId: 'ada', characters: max }))
        .rejects.toThrow(/CAST_NOT_APPROVED.*Max/);
    },
  );

  it('refuses to look anything up without an owner', async () => {
    const db = database([filmRow('ben-film', 'ben-1')]);
    await expect(resolveCreativeReferences(db, undefined as never, max)).rejects.toThrow('REFERENCE_OWNER_REQUIRED');
    await expect(assertCastApproved(db, { projectId: 'ada-film', userId: '', characters: max })).rejects.toThrow('REFERENCE_OWNER_REQUIRED');
  });
});
