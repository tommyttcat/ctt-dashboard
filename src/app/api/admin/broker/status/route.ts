// GET /api/admin/broker/status?s=AAPL → { configured, connected, env, account, position } (admin only).
// DELETE → disconnect (forgets the refresh token).
//
// Cost: the chart asks every 10 s in market hours (60 s otherwise) while it is open and connected:
// one TradeStation positions call; KV only on a cold function (the token is kept in memory).
// Owner-only, so flat in subscribers.
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard, NO_STORE } from '@/lib/broker/guard';
import { tsConfigured, tsEnv, account, position, disconnect, NotConnected } from '@/lib/broker/tradestation';

export const dynamic = 'force-dynamic';
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const denied = await brokerGuard(req, false);
  if (denied) return denied;
  const s = (req.nextUrl.searchParams.get('s') || '').toUpperCase();
  const out = { configured: tsConfigured(), connected: false, env: tsEnv(), account: null as string | null, position: null as Awaited<ReturnType<typeof position>> | null, error: null as string | null };
  if (!out.configured) return NextResponse.json(out, { headers: NO_STORE });
  try {
    out.account = await account();
    out.connected = true;
    if (TICKER.test(s)) out.position = await position(s);
  } catch (e) {
    if (!(e instanceof NotConnected)) out.error = (e as Error).message;
  }
  return NextResponse.json(out, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  const denied = await brokerGuard(req, true);
  if (denied) return denied;
  await disconnect();
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
