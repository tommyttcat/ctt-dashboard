// app/api/admin/chart/ticks/route.ts — real-time last prices for the CTT chart's stock panes (lib/chart/liveTicks),
// admin cookie only. FMP (Ultimate: real time, 3,000 calls / min), one call for up to 30 tickers: the batch quote in
// regular hours, the batch after-market trade before 9:30 and after 16:00 (owner, 1 Dec 2026 — pre / post candles
// tick too). The chart asks once a second 4:00-20:00 ET. No cache (each answer is a second old at most), no KV.

import { closeMinutes } from '@/lib/marketCalendar';
import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const syms = Array.from(new Set((req.nextUrl.searchParams.get('s') || '').toUpperCase().split(',').map(x => x.trim()).filter(x => TICKER.test(x)))).slice(0, 30);
  const key = process.env.FMP_API_KEY;
  const noStore = { 'Cache-Control': 'no-store' };
  if (!syms.length || !key) return NextResponse.json({ quotes: {} }, { headers: noStore });
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
  const m = (+p.hour % 24) * 60 + +p.minute, rth = m >= 570 && m < closeMinutes().close;
  // batch-quote's timestamp is seconds; batch-aftermarket-trade's is milliseconds (both checked 1 Dec 2026).
  const path = rth ? 'batch-quote' : 'batch-aftermarket-trade';
  const r = await fetch(`https://financialmodelingprep.com/stable/${path}?symbols=${syms.join(',')}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).catch(() => null);
  const j = r?.ok ? await r.json().catch(() => null) : null;
  const quotes: Record<string, { p: number; t: number }> = {};
  for (const q of Array.isArray(j) ? j : []) {
    const p = Number(q?.price), t = rth ? Number(q?.timestamp) * 1000 : Number(q?.timestamp);
    if (q?.symbol && p > 0 && t > 0) quotes[String(q.symbol)] = { p, t };
  }
  return NextResponse.json({ quotes }, { headers: noStore });
}
