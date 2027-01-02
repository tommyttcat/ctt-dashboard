import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifySession, createSessionToken, adminRenewDue, sessionMaxAge, SESSION_COOKIE } from './lib/auth';
import { getUserByEmail } from './lib/users';
import { FREE_ACCESS } from './lib/freeAccess';
import { SIGNUPS_CLOSED, SIGNUP_PAGES } from './lib/signups';

const TRIAL_TIERS = ['trial_7', 'trial_14', 'trial_30'];
const FULL_ACCESS_TIERS = ['pro', ...TRIAL_TIERS];

const ROUTE_TIERS: [string, string[]][] = [
  ['/admin', ['__admin__']],
  ['/tapedeck', ['__admin__']],
  ['/baxtor', ['__admin__']],
  ['/dashboard', [...FULL_ACCESS_TIERS, 'core']],
  ['/analyst', [...FULL_ACCESS_TIERS, 'core']],
  /* Built entirely from the scan pool the dashboard already shows core, so
     it is gated the same way rather than one tier tighter. */
  ['/news', [...FULL_ACCESS_TIERS, 'core']],
  ['/confluence', [...FULL_ACCESS_TIERS]],
  /* The track record is the credibility surface — every paying tier sees it,
     including core, the same as the dashboard and the briefing. */
  ['/track', [...FULL_ACCESS_TIERS, 'core']],
  ['/scanners', [...FULL_ACCESS_TIERS]],
];

const EXACT_ROUTES: [string, string[]][] = [
  ['/', [...FULL_ACCESS_TIERS, 'core']],
];

const ALLOWED_HOST = 'app.confluencetradingtools.com';

/* Let the page through, and restart an admin's 90-day sign-in if a day has gone. */
async function passAndRenew(session: { exp: number }, user: Parameters<typeof createSessionToken>[0]) {
  const res = NextResponse.next();
  if (user.isAdmin && adminRenewDue(session.exp)) {
    res.cookies.set(SESSION_COOKIE, await createSessionToken(user), {
      httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: sessionMaxAge(true),
    });
  }
  return res;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const host = request.nextUrl.hostname;

  if (host !== 'localhost' && host !== ALLOWED_HOST) {
    const url = new URL(pathname + request.nextUrl.search, `https://${ALLOWED_HOST}`);
    return NextResponse.redirect(url, 301);
  }

  // TEMP local debug bypass — remove before deploy (inert in production: host is never localhost there)
  if (host === 'localhost') return NextResponse.next();

  const EMAIL_ONLY_TIERS = ['starter'];

  /* No price list while everything is free. The page still exists — nothing
     was deleted and nothing about Stripe changed — it simply is not reachable
     while the flag is on, so a visitor cannot land on a plan table that
     contradicts the free account they were just offered. Sends them to the
     sign-up instead of a dead end. Restores itself when FREE_ACCESS goes. */
  /* Sign-ups closed (lib/signups): every sign-up page goes to the sign-in. */
  if (SIGNUPS_CLOSED && SIGNUP_PAGES.some(p => pathname === p || pathname.startsWith(p + '/'))) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  if (FREE_ACCESS && pathname === '/pricing') {
    return NextResponse.redirect(new URL('/invite?code=CTT-HCXFBF', request.url));
  }

  if (pathname === '/login') {
    const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value);
    if (session) {
      const loginUser = await getUserByEmail(session.email);
      /* Under free access every active account belongs on the dashboard, so
         an email-only tier or a spent trial no longer strands someone on the
         sign-in page they just came through. */
      if (loginUser?.active && (FREE_ACCESS || !EMAIL_ONLY_TIERS.includes(loginUser.tier))) {
        if (!FREE_ACCESS && loginUser.accessExpiresAt && new Date(loginUser.accessExpiresAt) < new Date()) {
          return NextResponse.next();
        }
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
    }
    return NextResponse.next();
  }

  const exactMatch = EXACT_ROUTES.find(([path]) => pathname === path);
  const match = exactMatch || ROUTE_TIERS.find(([path]) => pathname === path || pathname.startsWith(path + '/'));
  if (!match) return NextResponse.next();

  const ssToken = request.nextUrl.searchParams.get('_ss');
  const cronSecret = process.env.CRON_SECRET;
  if (ssToken && cronSecret && ssToken === cronSecret) return NextResponse.next();

  const session = await verifySession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) {
    return NextResponse.redirect(new URL(pathname === '/baxtor' ? '/login?to=baxtor' : '/login', request.url));
  }

  const user = await getUserByEmail(session.email);
  if (!user || !user.active) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  const tier = user.tier;
  const isAdmin = user.isAdmin;

  if (!FREE_ACCESS && user.accessExpiresAt && new Date(user.accessExpiresAt) < new Date()) {
    return NextResponse.redirect(new URL('/login?info=trial-expired', request.url));
  }

  const [, tiers] = match;
  if (tiers.includes('__admin__')) {
    if (!isAdmin) {
      return NextResponse.redirect(new URL('/login', request.url));
    }
    return passAndRenew(session, user);
  }

  /* The tier gate, and the one line free access turns off. It sits AFTER the
     admin branch above on purpose: the flag opens paid pages, never /admin. */
  if (!FREE_ACCESS && !tiers.includes(tier)) {
    if (EMAIL_ONLY_TIERS.includes(tier)) {
      return NextResponse.redirect(new URL('/login?info=email-only', request.url));
    }
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  return passAndRenew(session, user);
}

export const config = {
  matcher: ['/', '/login', '/pricing', '/dashboard', '/analyst', '/news', '/confluence', '/track', '/scanners', '/admin', '/tapedeck', '/tapedeck/phone', '/tapedeck/remote', '/baxtor', '/invite', '/subscribe', '/welcome'],
};
