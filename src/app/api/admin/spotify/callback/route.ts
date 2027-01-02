// app/api/admin/spotify/callback/route.ts — Spotify sends the owner back here after signing in. Admin only, and only with the state this browser was given.
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard } from '@/lib/broker/guard';
import { finishSignIn } from '@/lib/spotify/owner';

export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  const q = req.nextUrl.searchParams, state = q.get('state'), want = req.cookies.get('ctt_spotify_state')?.value, code = q.get('code');
  let how = 'ok';
  if (!state || !want || state !== want) how = 'again';
  else if (!code) how = 'declined';
  else try { await finishSignIn(code, `${req.nextUrl.origin}/api/admin/spotify/callback`); } catch (e) { const m = String((e as Error)?.message); how = m === 'scopes' ? 'scopes' : 'failed'; console.warn('[admin/spotify/callback]', m.slice(0, 80)); }
  const res = NextResponse.redirect(`${req.nextUrl.origin}/tapedeck?spotify=${how}`);
  res.cookies.set('ctt_spotify_state', '', { path: '/api/admin/spotify', maxAge: 0 });
  return res;
}
