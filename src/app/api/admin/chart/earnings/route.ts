// app/api/admin/chart/earnings/route.ts — one ticker's earnings reports for the chart's E markers (owner, 2 Dec 2026).
// Admin cookie only, no KV. GET ?s=SNOW → { s, reports } (lib/chart/earnings).
//
// COST, measured 2 Dec 2026 on SNOW: FMP `earnings` ~2.5 KB (kept 2 minutes), FMP `profile` for the SEC number (kept 30
// days), SEC submissions 159 KB, free (reduced to a few KB, kept 10 minutes). One call per ticker charted; the browser
// keeps it 10 minutes, and asks every 2 minutes only on a report day until the result and its time are in.
// Admin only, so it does not grow with users.
//
// GET ?out=CRM,SNOW → { out: { SNOW: { epsActual, … } } }: which of today's names have reported, for the Earnings tab (the
// dashboard's list is kept 4 hours in KV, so SNOW read "Not out yet" 30+ minutes after its report). One FMP call, 100 KB
// for 600 reporters on 2 Dec, reduced and kept 2 minutes; asked every 2 minutes only while the tab is open and a listed
// name is still waiting: at most ~3 MB an hour of the 150 GB plan. No KV.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { unstable_cache } from 'next/cache';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etDateString } from '@/lib/marketCalendar';
import { mergeReports, readFilings, type Filings } from '@/lib/chart/earnings';

export const dynamic = 'force-dynamic';

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const SEC_UA = 'ConfluenceTradingTools/1.0 noreply@confluencetradingtools.com';   // as lib/indicators/newsAlt
const NONE: Filings = { results: [], periods: [] };

// A failed call throws, so a hiccup is never cached as "no reports".
const fmp = async (path: string) => {
  const r = await fetch(`https://financialmodelingprep.com/stable/${path}&apikey=${process.env.FMP_API_KEY}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`FMP ${r.status}`);
  const j = await r.json();
  return Array.isArray(j) ? (j as Record<string, unknown>[]) : [];
};
const rowsOf = (s: string) => unstable_cache(async () => (await fmp(`earnings?symbol=${encodeURIComponent(s)}&limit=14`)).map(r => ({ date: r.date, epsActual: r.epsActual, epsEstimated: r.epsEstimated, revenueActual: r.revenueActual, revenueEstimated: r.revenueEstimated })), ['chart-earn-rows-v1', s], { revalidate: 120 })();
const cikOf = (s: string) => unstable_cache(async () => String((await fmp(`profile?symbol=${encodeURIComponent(s)}`))[0]?.cik ?? ''), ['chart-earn-cik-v1', s], { revalidate: 2_592_000 })();
const filingsOf = (cik: string) => unstable_cache(async () => {
  const r = await fetch(`https://data.sec.gov/submissions/CIK${cik.padStart(10, '0')}.json`, { cache: 'no-store', headers: { 'User-Agent': SEC_UA, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`SEC ${r.status}`);
  return readFilings((await r.json())?.filings?.recent);
}, ['chart-earn-sec-v1', cik], { revalidate: 600 })();

type Out = Record<string, { epsActual: number; epsEstimated: number | null; revenueActual: number | null; revenueEstimated: number | null }>;
const outOn = (day: string) => unstable_cache(async () => {
  const out: Out = {}, n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  for (const r of await fmp(`earnings-calendar?from=${day}&to=${day}`)) { const e = n(r.epsActual); if (e != null && typeof r.symbol === 'string') out[r.symbol] = { epsActual: e, epsEstimated: n(r.epsEstimated), revenueActual: n(r.revenueActual), revenueEstimated: n(r.revenueEstimated) }; }
  return out;
}, ['chart-earn-out-v1', day], { revalidate: 120 })();

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  const no = { 'Cache-Control': 'no-store' };
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: no });
  const ask = req.nextUrl.searchParams.get('out');
  if (ask) {
    const want = [...new Set(ask.toUpperCase().split(',').map(x => x.trim()).filter(x => TICKER.test(x)))].slice(0, 80);
    if (!process.env.FMP_API_KEY) return NextResponse.json({ error: 'FMP is not set up' }, { status: 503, headers: no });
    try {
      const all = await outOn(etDateString());
      return NextResponse.json({ out: Object.fromEntries(want.flatMap(t => (all[t] ? [[t, all[t]]] : []))) }, { headers: no });
    } catch (e) {
      console.error('CHART_EARNINGS_OUT', String((e as Error)?.message || e).slice(0, 160));
      return NextResponse.json({ error: 'Could not load earnings' }, { status: 502, headers: no });
    }
  }
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400, headers: no });
  if (!process.env.FMP_API_KEY) return NextResponse.json({ error: 'FMP is not set up' }, { status: 503, headers: no });
  try {
    const [rows, filings] = await Promise.all([
      rowsOf(s),
      // Without the filings the markers still show, just with no time of day.
      cikOf(s).then(c => (/^\d{1,10}$/.test(c) ? filingsOf(c) : NONE)).catch(e => { console.error('CHART_EARNINGS_SEC', s, String(e?.message || e).slice(0, 120)); return NONE; }),
    ]);
    return NextResponse.json({ s, reports: mergeReports(rows, filings) }, { headers: no });
  } catch (e) {
    console.error('CHART_EARNINGS', s, String((e as Error)?.message || e).slice(0, 160));
    return NextResponse.json({ error: 'Could not load earnings' }, { status: 502, headers: no });
  }
}
