/**
 * Who is calling this route handler? (2026-12-21)
 *
 * The payment endpoints accept the same credentials the rest of the app does: a Bearer token (mobile / API clients) or the
 * httpOnly `raiv_at` cookie the web login sets. The Paystack initialize route predates the cookie and reads only the
 * Bearer header, which is why the /credits page's plain `fetch` had no Authorization to send — Bachs endpoints read both.
 */
import type { NextRequest } from 'next/server';
import { verifyAccessToken, extractBearerToken } from '@raivstream/api/src/lib/jwt';
import { COOKIE_NAMES } from '@/lib/cookies';

export function userIdFromRequest(req: NextRequest): string | null {
  const bearer = extractBearerToken(req.headers.get('authorization'));
  const token = bearer ?? req.cookies.get(COOKIE_NAMES.access)?.value ?? null;
  if (!token) return null;
  try {
    const decoded = verifyAccessToken(token);
    return decoded.sub ?? null;
  } catch {
    return null;
  }
}
