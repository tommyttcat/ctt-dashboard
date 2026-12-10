// app/api/admin/broker/history/route.ts — the paper account's value over time, for the small chart in the Trade panel
// (owner, 2 Dec 2026). GET ?range=1D|1W|1M|3M|YTD|1Y|ALL → { points: [[ms, equity], …], base }.
// Admin cookie. One Alpaca call, read only, no KV. Asked once a minute on 1D, every 10 minutes otherwise.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { alpaca, alpacaConfig } from '@/lib/alpaca';
import { tsConfigured } from '@/lib/broker/tradestation';
import { tsHistory } from '@/lib/broker/tsBroker';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const DAY = 86_400_000;
type History = { timestamp?: number[]; equity?: (number | null)[]; base_value?: number };

export async function GET(req: NextRequest) {
  const s = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!s?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  if (req.nextUrl.searchParams.get('b') === 'wb') return NextResponse.json({ points: [], base: null }, { headers: NO_STORE });   // Webull: no value history kept yet (10 Dec 2026)
  if (tsConfigured()) {
    try { return NextResponse.json(await tsHistory(req.nextUrl.searchParams.get('range') ?? '1D'), { headers: NO_STORE }); }
    catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 502, headers: NO_STORE }); }
  }
  if (!alpacaConfig()) return NextResponse.json({ error: 'Alpaca paper is not set up' }, { status: 503, headers: NO_STORE });

  const now = Date.now();
  const jan1 = Date.parse(`${new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric' }).format(now)}-01-01T05:00:00Z`);
  const ASK: Record<string, string> = {
    '1D': 'period=1D&timeframe=5Min&intraday_reporting=extended_hours',
    '1W': 'period=1W&timeframe=1H',
    '1M': 'period=1M&timeframe=1D',
    '3M': 'period=3M&timeframe=1D',
    YTD: `period=${Math.max(2, Math.ceil((now - jan1) / DAY))}D&timeframe=1D`,
    '1Y': 'period=1A&timeframe=1D',
    ALL: 'period=all&timeframe=1D',
  };
  const range = req.nextUrl.searchParams.get('range') ?? '1D';
  if (!ASK[range]) return NextResponse.json({ error: 'unknown range' }, { status: 400, headers: NO_STORE });

  const r = await alpaca<History>(`account/portfolio/history?${ASK[range]}`);
  if (!r.ok) {
    const why = (r.data as { message?: string })?.message;
    return NextResponse.json({ error: why || 'Alpaca did not answer' }, { status: 502, headers: NO_STORE });
  }
  const h = r.data as History;
  // Before the account existed Alpaca reports 0 or nothing: not part of its history.
  const points = (h.timestamp ?? []).flatMap((t, i): [number, number][] => {
    const v = Number(h.equity?.[i]);
    return Number.isFinite(v) && v > 0 && (range !== 'YTD' || t * 1000 >= jan1) ? [[t * 1000, Math.round(v * 100) / 100]] : [];
  });
  const base = Number(h.base_value) > 0 && range !== 'YTD' ? Number(h.base_value) : points[0]?.[1] ?? null;
  return NextResponse.json({ points, base }, { headers: NO_STORE });
}
