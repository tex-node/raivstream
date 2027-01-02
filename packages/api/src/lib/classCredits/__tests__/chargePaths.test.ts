import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { creditKeys } from '../../credits/idempotencyKeys';

const SRC = join(__dirname, '..', '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [path] : [];
  });
}

describe('every charge goes through the place that decides who pays', () => {
  it('nothing else takes credits from, or gives them to, a person’s balance', () => {
    const writers = sources(SRC)
      .filter((path) => /creditBalance\s*\.\s*(update|updateMany|upsert)\b/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(SRC, path).replace(/\\/g, '/'))
      .sort();
    // Adding a file here means: it does not charge for work, or it asks the class ledger first. A new charge belongs in
    // `lib/credits.ts`, or a student in a class would silently pay for it themselves.
    expect(writers).toEqual([
      'lib/classCredits/pool.ts', // the instructor's own balance: top-up and return
      'lib/credits.ts',
      'lib/mediaProviders/webhookProcessing.ts', // refunds; asks `refundClassCharge` first
      'routers/admin.ts', // an admin's manual adjustment
    ]);
  });

  it('every refund key names its charge, which is how a refund finds the pool that paid', () => {
    for (const [name, keys] of Object.entries(creditKeys)) {
      if (name === 'adminAdjust' || name === 'purchase') continue;
      const { charge, refund } = keys as { charge: (...ids: unknown[]) => string; refund: (...ids: unknown[]) => string };
      expect(refund('id', 1).replace(':refund:', ':charge:')).toBe(charge('id', 1));
    }
  });
});
