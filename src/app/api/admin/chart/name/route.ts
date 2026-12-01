// app/api/admin/chart/name/route.ts — a ticker's company / fund name for the CTT chart's watermark
// ("SOXL, 5 · Direxion Daily Semiconductor Bull 3X ETF", owner 1 Dec 2026). Admin cookie only.
// Polygon reference data, one call per new symbol; the browser keeps the answer a week. No KV.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const CRYPTO: Record<string, string> = { BTCUSD: 'Bitcoin / U.S. Dollar', ETHUSD: 'Ethereum / U.S. Dollar', BTC: 'Bitcoin', ETH: 'Ethereum' };

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  const week = { 'Cache-Control': 'private, max-age=604800' };
  if (CRYPTO[s]) return NextResponse.json({ s, name: CRYPTO[s] }, { headers: week });
  const key = process.env.POLYGON_API_KEY;
  if (!key) return NextResponse.json({ s, name: null }, { headers: { 'Cache-Control': 'no-store' } });
  const r = await fetch(`https://api.polygon.io/v3/reference/tickers/${encodeURIComponent(s)}?apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(6000) }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  const name = typeof j?.results?.name === 'string' ? j.results.name : null;
  // A miss (unknown or a hiccup) is cached briefly, so a retry comes soon.
  return NextResponse.json({ s, name }, { headers: name ? week : { 'Cache-Control': 'private, max-age=600' } });
}
