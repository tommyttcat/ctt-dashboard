// app/api/admin/spotify/login/route.ts — sends the owner to Spotify's own sign-in page, so Baxtor can play on a named speaker. Admin only. No KV.
import { randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { NO_STORE, brokerGuard } from '@/lib/broker/guard';
import { configured, signInUrl } from '@/lib/spotify/owner';

export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  if (!configured()) return NextResponse.json({ error: 'Add SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in Vercel, then redeploy.' }, { status: 503, headers: NO_STORE });
  const state = randomBytes(24).toString('hex'), res = NextResponse.redirect(signInUrl(`${req.nextUrl.origin}/api/admin/spotify/callback`, state));
  res.cookies.set('ctt_spotify_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/admin/spotify', maxAge: 600 });
  res.headers.set('Cache-Control', 'no-store');
  return res;
}
