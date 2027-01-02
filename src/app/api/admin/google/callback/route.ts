// app/api/admin/google/callback/route.ts — Google sends the owner back here after signing in. Admin only, and only with the state this browser was given.
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard } from '@/lib/broker/guard';
import { finishSignIn } from '@/lib/google/owner';

export const dynamic = 'force-dynamic';
export async function GET(req: NextRequest) {
  const bad = await brokerGuard(req, false);
  if (bad) return bad;
  const q = req.nextUrl.searchParams, state = q.get('state'), want = req.cookies.get('ctt_google_state')?.value, code = q.get('code');
  let how = 'ok';
  if (!state || !want || state !== want) how = 'again';
  else if (!code) how = 'declined';
  else try { await finishSignIn(code, `${req.nextUrl.origin}/api/admin/google/callback`); } catch (e) { const m = String((e as Error)?.message); how = m === 'scopes' ? 'scopes' : 'failed'; console.warn('[admin/google/callback]', m.slice(0, 80)); }
  const res = NextResponse.redirect(`${req.nextUrl.origin}/tapedeck?google=${how}`);
  res.cookies.set('ctt_google_state', '', { path: '/api/admin/google', maxAge: 0 });
  return res;
}
