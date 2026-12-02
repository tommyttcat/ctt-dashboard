// POST /api/admin/broker/ts/connect { url } — finishes the TradeStation sign-in (owner, 2 Dec 2026). TradeStation sends the
// browser to http://localhost:31022 (an address its keys allow by default); that page doesn't load, so the owner pastes its
// address here. Only the one-time code and the state are read from it; neither is logged. DELETE forgets the sign-in.
import { NextResponse, type NextRequest } from 'next/server';
import { brokerGuard, NO_STORE } from '@/lib/broker/guard';
import { disconnect, exchangeCode, TS_REDIRECT } from '@/lib/broker/tradestation';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const denied = await brokerGuard(req, true);
  if (denied) return denied;
  const b = await req.json().catch(() => null) as { url?: string } | null;
  const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: NO_STORE });
  let u: URL;
  try { u = new URL(String(b?.url ?? '').trim()); } catch { return bad('Paste the whole address, starting with http://localhost'); }
  if (u.origin !== TS_REDIRECT) return bad('That is not the address TradeStation sent you to');
  const code = u.searchParams.get('code'), state = u.searchParams.get('state');
  if (u.searchParams.get('error')) return bad(`TradeStation said: ${u.searchParams.get('error_description') || u.searchParams.get('error')}`);
  if (!code || !state) return bad('The sign-in code is missing from that address');
  if (state !== req.cookies.get('ts_oauth_state')?.value) return bad('That sign-in is too old. Press Connect TradeStation again');
  try { await exchangeCode(code, TS_REDIRECT); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 502, headers: NO_STORE }); }
  const res = NextResponse.json({ ok: true }, { headers: NO_STORE });
  res.cookies.delete({ name: 'ts_oauth_state', path: '/api/admin/broker' });
  return res;
}

export async function DELETE(req: NextRequest) {
  const denied = await brokerGuard(req, true);
  if (denied) return denied;
  await disconnect();
  return NextResponse.json({ ok: true }, { headers: NO_STORE });
}
