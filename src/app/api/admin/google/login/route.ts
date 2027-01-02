// app/api/admin/google/login/route.ts — sends the owner to Google's own sign-in page for read-only Gmail and Calendar. Admin only. No KV.
import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { configured, signInUrl } from '@/lib/google/owner';

export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  if (!configured()) return NextResponse.json({ error: 'Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in Vercel, then redeploy.' }, { status: 503, headers: NO_STORE });
  const state = randomBytes(24).toString('hex'), res = NextResponse.redirect(signInUrl(`${req.nextUrl.origin}/api/admin/google/callback`, state));
  res.cookies.set('ctt_google_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/admin/google', maxAge: 600 });
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
