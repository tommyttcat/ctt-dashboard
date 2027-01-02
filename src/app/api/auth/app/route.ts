// app/api/auth/app/route.ts — the Baxtor Mac app trades its token and secret for the owner's own sign-in (lib/appSignIn). Admins only. One user lookup.
import { NextResponse } from 'next/server';
import { SESSION_COOKIE, createSessionToken, sessionMaxAge } from '@/lib/auth';
import { appEmail } from '@/lib/appSignIn';
import { getUserByEmail } from '@/lib/users';

export const dynamic = 'force-dynamic';
export async function POST(req: Request) {
  const f = await req.formData().catch(() => null), email = f ? await appEmail(String(f.get('t') ?? ''), String(f.get('v') ?? '')) : null, user = email ? await getUserByEmail(email) : null;
  if (!user?.active || !user.isAdmin) return NextResponse.json({ error: 'That sign-in ran out. Try again from Baxtor.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  const res = NextResponse.redirect(new URL('/baxtor', req.url), 303);
  res.cookies.set(SESSION_COOKIE, await createSessionToken({ email: user.email, name: user.name, tier: user.tier, isAdmin: user.isAdmin, accessExpiresAt: user.accessExpiresAt }), { httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: sessionMaxAge(true) });
  return res;
}
