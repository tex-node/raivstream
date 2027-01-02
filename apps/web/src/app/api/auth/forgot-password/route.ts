import { NextResponse } from 'next/server';
import { prisma } from '@raivstream/database';
import { requestPasswordReset } from '@raivstream/api/src/lib/authService';
import { rateLimitRoute } from '@/lib/rateLimit';
import { emailMode, sendPasswordResetEmail } from '@/lib/passwordResetEmail';

/**
 * Only a registered address triggers a send, so a failure shown to that person alone would
 * reveal who has an account. After a failed send everybody gets the same answer for a while.
 */
const FAILURE_WINDOW_MS = 10 * 60 * 1000;
let sendingFailedAt = 0;

const unavailable = () => NextResponse.json(
  { error: 'We could not send the email right now. Please try again in a few minutes.' },
  { status: 503 },
);

export async function POST(req: Request) {
  try {
    // 5 requests per 15 minutes per connection
    const limited = await rateLimitRoute(req, 'authPasswordReset');
    if (limited) return limited;

    const body = await req.json() as { email?: string };
    const email = (body.email ?? '').trim().toLowerCase();

    if (!email || !email.includes('@')) {
      return NextResponse.json({ error: 'A valid email is required' }, { status: 400 });
    }

    // And per address, so one inbox cannot be filled from many connections. Counted before
    // the account lookup, so an unknown address is limited in the same way.
    const addressLimited = await rateLimitRoute(req, 'authPasswordReset', email);
    if (addressLimited) return addressLimited;

    // Checked before the account lookup, so the answer is the same for every address.
    if (emailMode() === 'disabled') {
      console.error('[auth] Password reset email is not set up: RESEND_API_KEY is missing');
      return unavailable();
    }

    const result = await requestPasswordReset(prisma, email);

    if (result) {
      const appUrl   = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
      const resetUrl = `${appUrl}/reset-password?token=${result.rawToken}`;
      if (!await sendPasswordResetEmail(email, resetUrl)) {
        sendingFailedAt = Date.now();
        return unavailable();
      }
      sendingFailedAt = 0;
    } else if (Date.now() - sendingFailedAt < FAILURE_WINDOW_MS) {
      return unavailable();
    }

    // The same answer whether or not the address has an account
    return NextResponse.json({ success: true });
  } catch (err) {
    console.error('[auth/forgot-password]', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
