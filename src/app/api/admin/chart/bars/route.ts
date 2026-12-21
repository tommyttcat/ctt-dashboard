// app/api/admin/chart/bars/route.ts — bars for the CTT chart (/admin/chart), admin cookie only.
//
// GET ?s=AAPL&tf=5m[&before=<ms>] → { bars, source, delayed, exact? }
//
// Cost (30 Nov 2026): 0 KV. Scroll-back pages (?before, 1 Dec): one FMP call each, daily / weekly only (Polygon,
// every timeframe, until 21 Dec 2026), only when the owner scrolls past the loaded history. One feed call
// (lib/chart/feed: Webull, else FMP daily / weekly), plus one
// 1-minute call on 3m / 15m / 45m / 65m charts for today's exact opening range (the OR Levels port).
// Private, browser-cached 10 s, never on the CDN: only the owner opens it, so it is flat in
// subscribers. Before this is opened to subscribers it needs a shared edge cache per
// (symbol, tf), or it is linear in users and can exhaust Webull's 60/min limit that
// /api/macro shares.
//
// Licence note: Webull's Nasdaq Basic entitlement is registered NON-DISPLAY (professional).
// The dashboard's existing chart already displays it; the owner chose the same here.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { feedBars, isCrypto, CHART_TFS, type ChartTf } from '@/lib/chart/feed';
import { sessionLevels, etClock } from '@/lib/chart/indicators';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  const tf = (req.nextUrl.searchParams.get('tf') || 'D') as ChartTf;
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });
  if (!CHART_TFS.includes(tf)) return NextResponse.json({ error: 'timeframe looks wrong' }, { status: 400 });

  // ?before=<ms>: one page of older history (scroll-back), FMP daily / weekly only, no exact OR levels.
  const beforeRaw = Number(req.nextUrl.searchParams.get('before'));
  const before = Number.isFinite(beforeRaw) && beforeRaw > 0 ? beforeRaw : undefined;
  const needExact = !before && !isCrypto(s) && tf !== '1m' && tf !== '5m' && tf !== 'D' && tf !== 'W';   // crypto has no opening range   // bars coarser than the 5-min opening range
  const [main, oneMin] = await Promise.all([feedBars(s, tf, before), needExact ? feedBars(s, '1m') : Promise.resolve(null)]);

  let exact = null;
  if (oneMin?.bars.length) {
    const lastDate = etClock(oneMin.bars[oneMin.bars.length - 1].t).date;
    const d = sessionLevels(oneMin.bars).get(lastDate);
    if (d) exact = { date: d.date, orh: d.orh, orl: d.orl, pmh: d.pmh, pml: d.pml, rthOpen: d.rthOpen };
  }

  if (!main.bars.length && before) {
    return NextResponse.json({ s, tf, bars: [], source: main.source, delayed: true, exact: null, end: true }, { headers: { 'Cache-Control': 'private, max-age=300' } });
  }
  if (!main.bars.length) {
    console.error('[admin/chart/bars] no bars', s, tf, main.errors.join(' | '));
    return NextResponse.json({ error: 'no bars', detail: main.errors }, { status: 502, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json(
    { s, tf, bars: main.bars.map(b => [b.t, b.o, b.h, b.l, b.c, b.v]), source: main.source, delayed: main.delayed, exact, fallbackFrom: main.errors },
    { headers: { 'Cache-Control': 'private, max-age=10' } },
  );
}
