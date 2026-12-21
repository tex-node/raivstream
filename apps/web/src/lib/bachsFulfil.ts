/**
 * Bachs fulfilment (2026-12-21): turn a signed `collection.succeeded` event into credits.
 *
 * The rules, in order:
 *   - only a real collection (isFulfilableCollection) is considered — `checkout.completed` also fires for free checkouts;
 *   - only our own credit purchases (metadata.type) are handled, and staff/other payments are ignored;
 *   - the amount and currency are checked against OUR package price (never against metadata), so a tampered or mismatched
 *     payment is refused rather than partially credited;
 *   - the credit ledger's idempotency key is derived from Bachs' charge id, so the at-least-once webhook (and the duplicate
 *     `checkout.completed` traffic we ignore anyway) can credit exactly once.
 */
import { creditKeys } from '@raivstream/api/src/lib/credits/idempotencyKeys';
import { CREDIT_PACKAGES } from '@/lib/paystack';
import { isFulfilableCollection, nairaDecimal, type BachsEvent } from '@/lib/bachs';

export type BachsFulfilResult = 'credited' | 'duplicate' | 'ignored' | 'mismatch';

export interface BachsFulfilOutcome {
  result: BachsFulfilResult;
  reason?: string;
  credits?: number;
  userId?: string;
}

function isUniqueViolation(error: unknown): boolean {
  const candidate = error as { code?: string } | null;
  return candidate?.code === 'P2002';
}

// The Prisma client is deliberately loosely typed here: this module is the seam the webhook test drives with a fake.
export async function fulfilBachsCollection(prisma: any, event: BachsEvent): Promise<BachsFulfilOutcome> {
  if (!isFulfilableCollection(event)) return { result: 'ignored', reason: 'not a successful collection' };

  const data = event.data;
  const metadata = (data.metadata ?? {}) as Record<string, unknown>;
  const userId = typeof metadata.userId === 'string' ? metadata.userId : '';
  const packageTag = typeof metadata.packageTag === 'string' ? metadata.packageTag : '';
  if (metadata.type !== 'CREDIT_PURCHASE') return { result: 'ignored', reason: 'not a credit purchase' };
  const pkg = CREDIT_PACKAGES.find((candidate) => candidate.tag === packageTag);
  if (!userId || !pkg) return { result: 'ignored', reason: 'missing purchase metadata' };

  const expected = nairaDecimal(pkg.amountKobo);
  if ((data.currency ?? '') !== 'NGN' || Number(data.amount) !== Number(expected)) {
    return { result: 'mismatch', reason: `expected ${expected} NGN from package ${packageTag}, got ${data.amount ?? '?'} ${data.currency ?? '?'}` };
  }

  const chargeId = data.charge_id as string;
  const reference = data.reference ?? data.checkout_id ?? chargeId;

  try {
    await prisma.$transaction(async (tx: any) => {
      const balance = await tx.creditBalance.upsert({
        where: { userId },
        create: { userId, balance: pkg.credits },
        update: { balance: { increment: pkg.credits } },
      });
      await tx.creditTransaction.create({
        data: {
          userId,
          amount: pkg.credits,
          type: 'PURCHASE',
          description: pkg.label,
          referenceId: chargeId,
          idempotencyKey: creditKeys.purchase.charge(`bachs:${chargeId}`),
          balanceBefore: balance.balance - pkg.credits,
          balanceAfter: balance.balance,
        },
      });
      await tx.user.update({
        where: { id: userId },
        data: { role: 'CREATOR', premiumTier: 'CREATOR' },
      });
      void reference;
    });
    return { result: 'credited', credits: pkg.credits, userId };
  } catch (error) {
    if (isUniqueViolation(error)) return { result: 'duplicate' };
    throw error;
  }
}
