/**
 * POST /api/webhooks/payments/bachs (2026-12-21)
 *
 * The Bachs webhook endpoint. The URL is configured in the Bachs developer portal (the portal entry given for raivstream is
 * https://trays.ng/api/webhooks/payments/bachs — this is the same path on this app; the host must route to this deployment).
 *
 * Signature: X-Bachs-Signature-V2 (`t=<unix>,v1=<hex>[,v1=<hex>]`) over `${t}.${rawBody}`; legacy X-Bachs-Timestamp +
 * X-Bachs-Signature fall back to the same digest. Verification happens on the RAW body, before JSON parsing, and enforces a
 * 5-minute window. A bad signature is a 400; our own processing failure is a 500 so Bachs retries; anything we consumed but
 * decided to ignore is a 200 with the reason.
 */
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@raivstream/database';
import { parseBachsEvent, verifyBachsSignature } from '@/lib/bachs';
import { fulfilBachsCollection } from '@/lib/bachsFulfil';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest): Promise<NextResponse> {
  const rawBody = await req.text();
  const secret = process.env.BACH_WEBHOOK ?? process.env.BACHS_WEBHOOK_SECRET ?? '';

  const valid = verifyBachsSignature({
    rawBody,
    v2: req.headers.get('x-bachs-signature-v2'),
    timestamp: req.headers.get('x-bachs-timestamp'),
    signature: req.headers.get('x-bachs-signature'),
    secret,
  });
  if (!valid) {
    console.warn('[bachs/webhook] rejected delivery: invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  const event = parseBachsEvent(rawBody);
  if (!event) return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });

  try {
    if (event.type !== 'collection.succeeded') {
      return NextResponse.json({ received: true, result: 'ignored', reason: `event ${event.type}` });
    }
    const outcome = await fulfilBachsCollection(prisma, event);
    if (outcome.result === 'mismatch') {
      console.error(`[bachs/webhook] amount mismatch on ${event.id}: ${outcome.reason}`);
    } else if (outcome.result === 'ignored') {
      console.warn(`[bachs/webhook] ignored ${event.id}: ${outcome.reason}`);
    }
    return NextResponse.json({ received: true, result: outcome.result, credits: outcome.credits ?? null });
  } catch (error) {
    console.error('[bachs/webhook] handler failed', error);
    return NextResponse.json({ error: 'Handler error' }, { status: 500 });
  }
}
