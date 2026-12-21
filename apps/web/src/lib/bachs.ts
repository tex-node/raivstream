/**
 * Bachs payment gateway (2026-12-21).
 *
 * Server-only integration for credit purchases: create a hosted checkout for a package (raw NGN amount, no Bachs catalog
 * product needed), and verify the signed webhook that says it was paid.
 *
 * Docs (docs.bachs.io): POST /v1/checkout-sessions with `pricing` or `product_cart`; production is api.bachs.io and sandbox
 * is sandbox-api.bachs.io (the key prefix decides); money is a decimal string, never minor units; the webhook is the source
 * of truth for fulfilment and delivery is at-least-once, so everything here is deduplicated on the provider's ids.
 */
import crypto from 'node:crypto';

/** Production vs sandbox is chosen by the key prefix — a key swap, no code change. */
export function bachsApiBase(apiKey: string, override?: string): string {
  if (override) return override.replace(/\/$/, '');
  return apiKey.startsWith('sk_sandbox_') ? 'https://sandbox-api.bachs.io' : 'https://api.bachs.io';
}

/** NGN is a two-decimal currency: ₦1,000 is "1000.00", never 100000 minor units. */
export function nairaDecimal(amountKobo: number): string {
  return (amountKobo / 100).toFixed(2);
}

export interface BachsCheckoutInput {
  /** Our own unique id for this checkout attempt (max 128 chars, unique per account forever). */
  reference: string;
  /** Decimal NGN string, e.g. "4500.00". */
  amount: string;
  email: string;
  name?: string | null;
  successUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
}

/** The exact body sent to POST /v1/checkout-sessions for a one-time credit purchase. */
export function buildBachsCheckoutBody(input: BachsCheckoutInput): Record<string, unknown> {
  const customer: Record<string, string> = { email: input.email };
  if (input.name && input.name.trim()) customer.name = input.name.trim();
  return {
    pricing: { currency: 'NGN', amount: input.amount },
    customer,
    reference: input.reference,
    metadata: input.metadata,
    success_url: input.successUrl,
    cancel_url: input.cancelUrl,
  };
}

export interface BachsCheckoutSession {
  checkoutId: string;
  checkoutUrl: string;
  status: string;
}

export interface BachsDeps {
  fetchImpl?: typeof fetch;
  env?: NodeJS.ProcessEnv;
}

export async function createBachsCheckout(input: BachsCheckoutInput, deps: BachsDeps = {}): Promise<BachsCheckoutSession> {
  const env = deps.env ?? process.env;
  const apiKey = env.BACH_IO ?? '';
  if (!apiKey) throw new Error('Bachs is not configured (BACH_IO is missing).');
  const doFetch = deps.fetchImpl ?? fetch;

  const response = await doFetch(`${bachsApiBase(apiKey, env.BACHS_API_BASE)}/v1/checkout-sessions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      // Safe retry: a repeated initialize for the same reference must not create a second checkout.
      'idempotency-key': `checkout-${input.reference}`,
    },
    body: JSON.stringify(buildBachsCheckoutBody(input)),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    checkout_id?: string;
    checkout_url?: string;
    status?: string;
    detail?: string;
    error_code?: string;
  };

  if (!response.ok || !payload.checkout_id || !payload.checkout_url) {
    throw new Error(`Bachs checkout failed (${response.status}${payload.error_code ? ` ${payload.error_code}` : ''}): ${payload.detail ?? 'no checkout returned'}`);
  }
  return { checkoutId: payload.checkout_id, checkoutUrl: payload.checkout_url, status: payload.status ?? 'open' };
}

/**
 * Verify a Bachs webhook delivery.
 *
 * `X-Bachs-Signature-V2` is `t=<unix>,v1=<hex>[,v1=<hex>…]`: HMAC-SHA256 over `${t}.${rawBody}` with the endpoint signing
 * secret (not the API key). During a secret rotation more than one v1 is sent, so ANY match is accepted. The older
 * `X-Bachs-Timestamp` + `X-Bachs-Signature` pair carries the same digest and is the fallback.
 *
 * The body must be the raw string read before JSON parsing — re-serializing changes bytes and breaks the HMAC.
 */
export function verifyBachsSignature(input: {
  rawBody: string;
  v2?: string | null;
  timestamp?: string | null;
  signature?: string | null;
  secret: string;
  toleranceSeconds?: number;
  nowSeconds?: number;
}): boolean {
  if (!input.secret) return false;
  const tolerance = input.toleranceSeconds ?? 300;
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);

  let timestamp: number | null = null;
  let candidates: string[] = [];

  if (input.v2) {
    const parts = input.v2.split(',').map((part) => part.trim()).filter(Boolean);
    for (const part of parts) {
      const eq = part.indexOf('=');
      if (eq < 0) continue;
      const key = part.slice(0, eq);
      const value = part.slice(eq + 1);
      if (key === 't' && /^\d+$/.test(value)) timestamp = Number(value);
      if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) candidates.push(value.toLowerCase());
    }
  } else if (input.timestamp && input.signature) {
    if (/^\d+$/.test(input.timestamp)) timestamp = Number(input.timestamp);
    candidates = [input.signature.toLowerCase()];
  }

  if (timestamp === null || candidates.length === 0) return false;
  if (Math.abs(now - timestamp) > tolerance) return false;

  const expected = crypto.createHmac('sha256', input.secret).update(`${timestamp}.${input.rawBody}`, 'utf8').digest('hex');
  const expectedBuffer = Buffer.from(expected, 'utf8');
  return candidates.some((candidate) => {
    const candidateBuffer = Buffer.from(candidate, 'utf8');
    return candidateBuffer.length === expectedBuffer.length && crypto.timingSafeEqual(expectedBuffer, candidateBuffer);
  });
}

/** The fields of a Bachs event this integration reads. Unknown fields are ignored by design. */
export interface BachsEvent {
  id: string;
  type: string;
  created_at?: string;
  data: {
    charge_id?: string | null;
    checkout_id?: string | null;
    reference?: string | null;
    status?: string;
    amount?: string;
    currency?: string;
    metadata?: Record<string, unknown> | null;
    customer?: { id?: string | null; email?: string | null; name?: string | null } | null;
    [key: string]: unknown;
  };
}

/** Lenient parse of the envelope; null when it is not a usable event. */
export function parseBachsEvent(rawBody: string): BachsEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const event = value as Partial<BachsEvent>;
  if (typeof event.id !== 'string' || typeof event.type !== 'string' || !event.data || typeof event.data !== 'object') return null;
  return event as BachsEvent;
}

/**
 * Is this a real, successful collection?
 *
 * `checkout.completed` also fires for free checkouts and does not prove money moved, so fulfilment only listens to
 * `collection.succeeded`. `charge_id` is null on test-tool deliveries and manual reconciliations — those must never credit a
 * balance, so a null charge is not fulfilable. OVERPAID was still paid, in full and then some.
 */
export function isFulfilableCollection(event: BachsEvent): boolean {
  if (event.type !== 'collection.succeeded') return false;
  const data = event.data;
  if (!data.charge_id) return false;
  if (data.status !== 'SUCCEEDED' && data.status !== 'OVERPAID') return false;
  return true;
}
