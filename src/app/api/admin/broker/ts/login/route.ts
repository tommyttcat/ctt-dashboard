// GET /api/admin/broker/ts/login — sends the owner to TradeStation to sign in (admin only).
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard, redirectUri } from '@/lib/broker/guard';
import { authorizeUrl, tsConfigured } from '@/lib/broker/tradestation';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const denied = await brokerGuard(req, false);
  if (denied) return denied;
  if (!tsConfigured()) return NextResponse.json({ error: 'TS_CLIENT_ID / TS_CLIENT_SECRET are not set' }, { status: 500 });
  const state = crypto.randomUUID();
  const res = NextResponse.redirect(authorizeUrl(redirectUri(req), state));
  res.cookies.set('ts_oauth_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/admin/broker', maxAge: 600 });
  return res;
}
