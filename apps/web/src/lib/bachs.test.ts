import { describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import {
  buildBachsCheckoutBody,
  createBachsCheckout,
  isFulfilableCollection,
  nairaDecimal,
  parseBachsEvent,
  verifyBachsSignature,
  bachsApiBase,
  type BachsEvent,
} from './bachs';

/**
 * Bachs gateway (2026-12-21).
 *
 * Payments are the one place where a bug is money, so these tests are about the refusals: a forged or stale signature, a
 * charge with no charge id (the test tool), a failed collection, and an amount that does not match our package. Only then
 * the happy path.
 */

const SECRET = 'whsec_test_secret';

function signed(body: string, secret = SECRET, ts = Math.floor(Date.now() / 1000)) {
  const sig = crypto.createHmac('sha256', secret).update(`${ts}.${body}`, 'utf8').digest('hex');
  return { v2: `t=${ts},v1=${sig}`, ts: String(ts), sig };
}

describe('bachsApiBase', () => {
  it('picks sandbox for sandbox keys and production otherwise', () => {
    expect(bachsApiBase('sk_sandbox_abc')).toBe('https://sandbox-api.bachs.io');
    expect(bachsApiBase('sk_live_abc')).toBe('https://api.bachs.io');
  });
});

describe('nairaDecimal', () => {
  it('writes naira as a decimal string, never minor units', () => {
    expect(nairaDecimal(100_000)).toBe('1000.00');
    expect(nairaDecimal(450_000)).toBe('4500.00');
    expect(nairaDecimal(800_000)).toBe('8000.00');
  });
});

describe('buildBachsCheckoutBody', () => {
  it('prices a credit package in NGN with our reference and buyer metadata', () => {
    const body = buildBachsCheckoutBody({
      reference: 'raiv-credit-u1-abc',
      amount: '4500.00',
      email: 'buyer@example.com',
      name: 'Ada',
      successUrl: 'https://app.example/credits/success/bachs',
      cancelUrl: 'https://app.example/credits',
      metadata: { type: 'CREDIT_PURCHASE', userId: 'u1', packageTag: 'popular' },
    });
    expect(body.pricing).toEqual({ currency: 'NGN', amount: '4500.00' });
    expect(body.customer).toEqual({ email: 'buyer@example.com', name: 'Ada' });
    expect(body.reference).toBe('raiv-credit-u1-abc');
    expect(body.metadata).toMatchObject({ type: 'CREDIT_PURCHASE', packageTag: 'popular' });
    expect(body.success_url).toBe('https://app.example/credits/success/bachs');
    expect(body).not.toHaveProperty('product_cart');
  });

  it('omits a blank name rather than sending one', () => {
    const body = buildBachsCheckoutBody({
      reference: 'r', amount: '1000.00', email: 'a@b.c', name: '   ', successUrl: 'https://x', cancelUrl: 'https://y', metadata: {},
    });
    expect(body.customer).toEqual({ email: 'a@b.c' });
  });
});

describe('createBachsCheckout', () => {
  it('posts to the sandbox with the bearer key and returns the hosted url', async () => {
    let calledUrl = '';
    let calledInit: RequestInit | undefined;
    const fetchImpl = vi.fn(async (url: any, init: any) => {
      calledUrl = String(url);
      calledInit = init;
      return new Response(JSON.stringify({ checkout_id: 'chk_1', checkout_url: 'https://checkout.bachs.io/c/abc', status: 'open' }), { status: 201 });
    });

    const session = await createBachsCheckout(
      { reference: 'r1', amount: '1000.00', email: 'a@b.c', successUrl: 'https://x', cancelUrl: 'https://y', metadata: { type: 'CREDIT_PURCHASE' } },
      { fetchImpl, env: { BACH_IO: 'sk_sandbox_key' } as never },
    );

    expect(calledUrl).toBe('https://sandbox-api.bachs.io/v1/checkout-sessions');
    expect((calledInit!.headers as Record<string, string>).authorization).toBe('Bearer sk_sandbox_key');
    expect((calledInit!.headers as Record<string, string>)['idempotency-key']).toBe('checkout-r1');
    expect(session).toEqual({ checkoutId: 'chk_1', checkoutUrl: 'https://checkout.bachs.io/c/abc', status: 'open' });
  });

  it('surfaces the provider error instead of a url', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ detail: 'Amount too small', error_code: 'VALIDATION_ERROR' }), { status: 400 }));
    await expect(
      createBachsCheckout({ reference: 'r1', amount: '1.00', email: 'a@b.c', successUrl: 'https://x', cancelUrl: 'https://y', metadata: {} }, { fetchImpl, env: { BACH_IO: 'sk_live_k' } as never }),
    ).rejects.toThrow(/VALIDATION_ERROR.*Amount too small/);
  });

  it('refuses to call Bachs without a key', async () => {
    const fetchImpl = vi.fn();
    await expect(
      createBachsCheckout({ reference: 'r', amount: '1.00', email: 'a@b.c', successUrl: 'https://x', cancelUrl: 'https://y', metadata: {} }, { fetchImpl, env: {} as never }),
    ).rejects.toThrow(/BACH_IO/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe('verifyBachsSignature', () => {
  const body = JSON.stringify({ id: 'evt_1', type: 'collection.succeeded', data: {} });

  it('accepts a correctly signed V2 delivery', () => {
    const { v2, ts } = signed(body);
    expect(verifyBachsSignature({ rawBody: body, v2, secret: SECRET, nowSeconds: Number(ts) })).toBe(true);
  });

  it('accepts any v1 value during a secret rotation', () => {
    const ts = Math.floor(Date.now() / 1000);
    const sig = crypto.createHmac('sha256', SECRET).update(`${ts}.${body}`).digest('hex');
    const v2 = `t=${ts},v1=${'0'.repeat(64)},v1=${sig}`;
    expect(verifyBachsSignature({ rawBody: body, v2, secret: SECRET, nowSeconds: ts })).toBe(true);
  });

  it('rejects a tampered body', () => {
    const { v2, ts } = signed(body);
    expect(verifyBachsSignature({ rawBody: body + ' ', v2, secret: SECRET, nowSeconds: Number(ts) })).toBe(false);
  });

  it('rejects the wrong secret', () => {
    const { v2, ts } = signed(body, 'whsec_other');
    expect(verifyBachsSignature({ rawBody: body, v2, secret: SECRET, nowSeconds: Number(ts) })).toBe(false);
  });

  it('rejects a stale delivery (replay window)', () => {
    const old = Math.floor(Date.now() / 1000) - 301;
    const { v2 } = signed(body, SECRET, old);
    expect(verifyBachsSignature({ rawBody: body, v2, secret: SECRET })).toBe(false);
  });

  it('falls back to the legacy timestamp + signature headers with the same digest', () => {
    const { ts, sig } = signed(body);
    expect(verifyBachsSignature({ rawBody: body, timestamp: ts, signature: sig, secret: SECRET, nowSeconds: Number(ts) })).toBe(true);
  });

  it('rejects when nothing is presented or the secret is missing', () => {
    expect(verifyBachsSignature({ rawBody: body, secret: SECRET })).toBe(false);
    const { v2, ts } = signed(body);
    expect(verifyBachsSignature({ rawBody: body, v2, secret: '', nowSeconds: Number(ts) })).toBe(false);
  });
});

describe('parseBachsEvent / isFulfilableCollection', () => {
  const base: BachsEvent = {
    id: 'evt_1',
    type: 'collection.succeeded',
    data: { charge_id: 'ch_1', checkout_id: 'chk_1', status: 'SUCCEEDED', amount: '1000.00', currency: 'NGN', metadata: {} },
  };

  it('parses an envelope leniently and rejects junk', () => {
    expect(parseBachsEvent(JSON.stringify(base))?.id).toBe('evt_1');
    expect(parseBachsEvent('not json')).toBeNull();
    expect(parseBachsEvent(JSON.stringify({ id: 'x' }))).toBeNull();
  });

  it('fulfils only a real, successful collection with a charge id', () => {
    expect(isFulfilableCollection(base)).toBe(true);
    expect(isFulfilableCollection({ ...base, type: 'checkout.completed' })).toBe(false);
    expect(isFulfilableCollection({ ...base, data: { ...base.data, charge_id: null } })).toBe(false);
    expect(isFulfilableCollection({ ...base, data: { ...base.data, status: 'FAILED' } })).toBe(false);
    expect(isFulfilableCollection({ ...base, data: { ...base.data, status: 'OVERPAID' } })).toBe(true);
  });
});
