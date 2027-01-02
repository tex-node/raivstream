import { describe, expect, it, vi } from 'vitest';
import { appRouter } from '../../index';
import { csvCell, userInsightFilters } from '../userInsights';

describe('the user spreadsheet', () => {
  it('never lets a name run as a formula', () => {
    for (const name of ['=HYPERLINK("http://x")', '+1', '-1', '@SUM(A1)', ' =1', '\t=1']) expect(csvCell(name)).toMatch(/^"?'/);
    expect(csvCell(-5)).toBe('-5');
  });

  it('keeps commas, quotes and new lines inside one cell', () => {
    expect(csvCell('Ada, "the" first\nof many')).toBe('"Ada, ""the"" first\nof many"');
    expect(csvCell(null)).toBe('');
  });
});

describe('user insight filters', () => {
  it('refuses dates that do not exist', () => {
    expect(userInsightFilters.safeParse({ joinedFrom: '2026-02-30' }).success).toBe(false);
    expect(userInsightFilters.safeParse({ joinedFrom: '2026-02-28' }).success).toBe(true);
  });
});

describe('the queries', () => {
  // Text and values, never a composed query object: the web app's client refuses those (see `ask`).
  it('keep what a person typed apart from the SQL', async () => {
    const $queryRawUnsafe = vi.fn(async (_sql: string, ..._values: unknown[]) => [{ total: 0 }]);
    const { admin } = appRouter.createCaller({ prisma: { $queryRawUnsafe }, userId: 'a', user: { id: 'a', role: 'ADMIN' } } as never);
    await admin.userInsights({ search: "x' OR 1=1" });
    await admin.userInsight({ userId: "u2' OR 1=1" });
    await admin.exportUserInsights({ search: "x' OR 1=1" }).catch(() => undefined);
    expect($queryRawUnsafe).toHaveBeenCalledTimes(4);
    for (const [sql, ...values] of $queryRawUnsafe.mock.calls) {
      expect(sql).not.toContain('OR 1=1');
      expect(values.some((value) => String(value).includes('or 1=1') || String(value).includes('OR 1=1'))).toBe(true);
    }
  });
});

describe('who can see user insights', () => {
  it.each(['MODERATOR', 'CREATOR', 'VIEWER'])('refuses a %s before reading anything', async (role) => {
    const prisma = { $queryRawUnsafe: vi.fn() };
    const admin = appRouter.createCaller({ prisma, userId: 'u1', user: { id: 'u1', role } } as never).admin;
    for (const call of [() => admin.userInsights({}), () => admin.userInsight({ userId: 'u2' }), () => admin.exportUserInsights({})]) {
      await expect(call()).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    expect(prisma.$queryRawUnsafe).not.toHaveBeenCalled();
  });
});
