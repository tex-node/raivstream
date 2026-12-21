/**
 * POST /api/bachs/initialize (2026-12-21)
 *
 * Body: { packageTag: 'starter' | 'popular' | 'pro' }
 * Returns: { url } — redirect the browser to the Bachs hosted checkout.
 *
 * The price comes from the server's package table and is sent to Bachs as a decimal NGN amount; the metadata that comes back
 * on the webhook names the buyer and the package but is never trusted for the price (the webhook checks the amount against
 * this same table).
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { prisma } from '@raivstream/database';
import { CREDIT_PACKAGES } from '@/lib/paystack';
import { createBachsCheckout, nairaDecimal } from '@/lib/bachs';
import { userIdFromRequest } from '@/lib/routeAuth';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const userId = userIdFromRequest(req);
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, displayName: true } });
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  let body: { packageTag?: string };
  try {
    body = (await req.json()) as { packageTag?: string };
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const pkg = CREDIT_PACKAGES.find((candidate) => candidate.tag === body.packageTag);
  if (!pkg) return NextResponse.json({ error: 'Unknown credit package' }, { status: 400 });

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  // Unique per attempt, forever: Bachs requires references to be unique per account including expired checkouts.
  const reference = `raiv-credit-${userId}-${randomUUID()}`.slice(0, 128);

  try {
    const session = await createBachsCheckout({
      reference,
      amount: nairaDecimal(pkg.amountKobo),
      email: user.email,
      name: user.displayName,
      successUrl: `${appUrl}/credits/success/bachs`,
      cancelUrl: `${appUrl}/credits`,
      metadata: {
        type: 'CREDIT_PURCHASE',
        userId,
        packageTag: pkg.tag,
        credits: String(pkg.credits),
        app: 'raivstream',
      },
    });
    return NextResponse.json({ url: session.checkoutUrl, checkoutId: session.checkoutId, reference });
  } catch (error) {
    console.error('[bachs/initialize]', error);
    return NextResponse.json({ error: 'Failed to initialize payment' }, { status: 502 });
  }
}
