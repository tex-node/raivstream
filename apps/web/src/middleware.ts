import { NextRequest, NextResponse } from 'next/server';

// ─── Routes requiring authentication ─────────────────────────────────────────
// UX-only redirect — actual security is enforced server-side by tRPC protectedProcedure.
// The JWT in the raiv_at httpOnly cookie is validated on every API call.
const PROTECTED_ROUTES = [
  '/join',
  '/org',
  '/upload',
  '/analytics',
  '/settings',
  '/subscription',
  '/generate',
  '/director',
  '/clip-editor',
  '/ugc',
  '/story-studio',
  '/admin',
  '/notifications',
  // The project index (2026-11-20). It lists what you are working on, so a guest has nothing to see; send them to sign-in
  // with a redirect_url rather than render an empty page that looks like a bug. `/projects/[id]` is covered by the prefix
  // match below.
  '/projects',
];

// ─── Security headers ─────────────────────────────────────────────────────────
const SECURITY_HEADERS: Record<string, string> = {
  'X-Frame-Options':        'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy':        'strict-origin-when-cross-origin',
  'Permissions-Policy':     'camera=(), microphone=(), geolocation=(), interest-cohort=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://accounts.google.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' data: blob: https://*.r2.dev https://*.r2.cloudflarestorage.com https:",
    "font-src 'self' data:",
    "connect-src 'self' https://api.x.ai https://api.runpod.ai https://api.stripe.com https://*.r2.cloudflarestorage.com https://*.r2.dev https://generativelanguage.googleapis.com https://accounts.google.com wss:",
    "frame-src https://accounts.google.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; '),
};

// Routes that are not appropriate for the kids (R16) subdomain
// /library is blocked here to make "no library on R16" enforced intent rather
// than a convention: publishing on R16 happens in the project workspace.
const R16_BLOCKED_ROUTES = ['/generate', '/director', '/clip-editor', '/ugc', '/story-studio', '/upload', '/credits', '/pricing', '/analytics', '/settings', '/subscription', '/admin', '/create', '/projects', '/avatar', '/series', '/studio', '/library'];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hostname = req.headers.get('host') ?? '';

  // Detect R16 subdomain (r16.raivstream.com in production, or ?r16=1 in dev)
  const isR16 =
    hostname.startsWith('r16.') ||
    req.nextUrl.searchParams.get('r16') === '1';

  // ── HTTPS redirect (production only) ──────────────────────────────────────
  if (
    process.env.NODE_ENV === 'production' &&
    req.headers.get('x-forwarded-proto') === 'http'
  ) {
    const httpsUrl = req.nextUrl.clone();
    httpsUrl.protocol = 'https:';
    return NextResponse.redirect(httpsUrl, 301);
  }

  // ── R16: block adult-only routes ──────────────────────────────────────────
  if (isR16 && R16_BLOCKED_ROUTES.some((r) => pathname.startsWith(r))) {
    return NextResponse.redirect(new URL('/', req.url));
  }

  // ── Auth redirect — check httpOnly access token cookie ────────────────────
  const isProtected = PROTECTED_ROUTES.some((r) => pathname.startsWith(r));
  if (isProtected) {
    // Read the real access token cookie (set by /api/auth/login, httpOnly)
    const hasAuth = !!req.cookies.get('raiv_at')?.value;
    if (!hasAuth) {
      const signInUrl = new URL('/sign-in', req.url);
      signInUrl.searchParams.set('redirect_url', pathname);
      return NextResponse.redirect(signInUrl);
    }
  }

  // ── Attach security headers to all page / API responses ───────────────────
  // Forward x-r16-mode on the *request* so server components can read it via headers()
  const requestHeaders = new Headers(req.headers);
  if (isR16) requestHeaders.set('x-r16-mode', '1');

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  Object.entries(SECURITY_HEADERS).forEach(([k, v]) => response.headers.set(k, v));

  // HSTS: only in production (would break local dev on HTTP)
  if (process.env.NODE_ENV === 'production') {
    response.headers.set(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains; preload'
    );
  }

  return response;
}

export const config = {
  // Apply to all routes except Next.js internals and static assets
  matcher: [
    '/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml)$).*)',
  ],
};
