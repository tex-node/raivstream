'use client';

import Link from 'next/link';

/**
 * Bachs return page (2026-12-21).
 *
 * Bachs appends ?checkout_id= when the buyer finishes, but the redirect is not proof of payment: the signed
 * `collection.succeeded` webhook credits the balance. So this page only says what is true — the payment was started and
 * credits appear as soon as the confirmation lands — and links back to the balance.
 */
export default function BachsSuccessPage() {
  return (
    <main className="mx-auto flex max-w-lg flex-col items-center gap-5 px-4 py-24 text-center">
      <div className="flex h-20 w-20 items-center justify-center rounded-full" style={{ background: 'rgba(79,139,214,0.15)' }}>
        <svg className="h-10 w-10" style={{ color: 'var(--noc-blue)' }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
        </svg>
      </div>
      <h1 className="text-2xl font-bold" style={{ color: 'var(--noc-t1)' }}>Thank you — payment received</h1>
      <p className="text-sm" style={{ color: 'var(--noc-t6)' }}>
        Your credits are added as soon as Bachs confirms the payment (usually a few seconds). If your balance has not changed after a minute, refresh it or check again.
      </p>
      <div className="flex w-full max-w-xs flex-col gap-3">
        <Link href="/credits" className="w-full rounded-2xl py-3.5 text-center text-sm font-semibold" style={{ background: 'var(--noc-magenta)', color: '#0B0D14' }}>
          View my balance
        </Link>
        <Link href="/generate" className="w-full rounded-2xl py-3 text-center text-sm" style={{ border: '1px solid var(--noc-hairline)', color: 'var(--noc-t5)' }}>
          Start creating
        </Link>
      </div>
    </main>
  );
}
