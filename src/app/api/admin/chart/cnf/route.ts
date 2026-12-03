// app/api/admin/chart/cnf/route.ts — CNF for watchlist names no scan lists (owner, 2 Dec 2026: "CNF isn't fully
// populating"; blank on 4 of 5 Favorites and 8 of 10 Top Catalysts). Same scorer as the scans (lib/leaders liveCnf →
// lib/indicators/confluence), with no points for news, streak, plan or sector, as on Liquid Leaders: a little low.
// Today's bar from one Polygon snapshot (15 minutes delayed); the history behind it from Polygon daily bars, one read
// per ticker per day kept in this instance's memory. Before today's first trade it scores the last finished session.
// Admin cookie only; no KV, no FMP. Asked every 5 minutes in market hours by an open chart, so flat in users.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { chkOf, liveCnf, type LeaderHist, type Quote } from '@/lib/leaders';
import { computeStageDetail } from '@/lib/indicators/stage';
import { etMinuteNow, paceOf } from '@/lib/scans/checklist';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const CONCURRENCY = 20;
interface Bar { o: number; h: number; l: number; c: number; v: number; vw?: number }
const memo = new Map<string, Bar[]>();   // `${ticker} ${last day asked}` → finished sessions, oldest first

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const key = (process.env.POLYGON_API_KEY || '').trim();
  const syms = [...new Set((req.nextUrl.searchParams.get('s') || '').toUpperCase().split(',').map(x => x.trim()).filter(x => TICKER.test(x)))].slice(0, 60);
  if (!key || !syms.length) return NextResponse.json({ cnf: {} }, { headers: { 'Cache-Control': 'no-store' } });

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const to = new Date(Date.parse(today + 'T12:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const from = new Date(Date.parse(to + 'T12:00:00Z') - 320 * 86_400_000).toISOString().slice(0, 10);   // ~220 sessions: the stage reads a 150-day average
  const all = [...new Set([...syms, 'SPY'])];
  const hist: Record<string, Bar[]> = {};
  const one = async (t: string) => {
    const id = `${t} ${to}`, had = memo.get(id);
    if (had) { hist[t] = had; return; }
    try {
      const r = await fetch(`https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(t)}/range/1/day/${from}/${to}?adjusted=true&sort=asc&limit=400&apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      if (!r.ok) return;
      const j = await r.json();
      const bars: Bar[] = (Array.isArray(j?.results) ? j.results : []).filter((b: Bar) => b.c > 0 && b.h > 0 && b.l > 0);
      if (memo.size > 500) memo.clear();
      memo.set(id, bars); hist[t] = bars;
    } catch { /* leave it out */ }
  };
  const snaps: Record<string, { day?: Partial<Bar>; prevDay?: Partial<Bar>; lastTrade?: { p?: number } }> = {};
  const snap = fetch(`https://api.polygon.io/v2/snapshot/locale/us/markets/stocks/tickers?tickers=${all.join(',')}&apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) })
    .then(r => (r.ok ? r.json() : null)).then(j => { for (const s of j?.tickers ?? []) snaps[s.ticker] = s; }).catch(() => {});
  for (let i = 0; i < all.length; i += CONCURRENCY) await Promise.all(all.slice(i, i + CONCURRENCY).map(one));
  await snap;

  const min = etMinuteNow();
  /* The session to score and the finished ones before it. */
  const view = (t: string): { q: Quote; bars: Bar[]; live: boolean } | null => {
    const s = snaps[t], bars = hist[t] ?? [], last = bars[bars.length - 1], d = s?.day;
    if (d?.c && d.v && d.o && s?.prevDay?.c) {
      // Overnight the snapshot still holds the session the history already ends on.
      const dup = last && Math.abs(last.c - d.c) < 1e-6 && Math.abs(last.o - d.o) < 1e-6;
      const prev = dup ? bars.slice(0, -1) : bars;
      return { q: { t, price: s.lastTrade?.p || d.c, prevClose: dup ? prev[prev.length - 1]?.c ?? s.prevDay.c : s.prevDay.c, vol: d.v, o: d.o, hi: d.h, lo: d.l, vw: d.vw }, bars: prev, live: !dup };
    }
    const prev = bars.slice(0, -1);
    if (!last || !prev.length) return null;
    return { q: { t, price: last.c, prevClose: prev[prev.length - 1].c, vol: last.v, o: last.o, hi: last.h, lo: last.l, vw: last.vw }, bars: prev, live: false };
  };
  const spy = view('SPY'), spyChg = spy ? (spy.q.price / spy.q.prevClose - 1) * 100 : null;
  const cnf: Record<string, number> = {};
  for (const t of syms) {
    const v = view(t);
    if (!v) continue;
    const vols = v.bars.slice(-20).map(b => b.v), adv = vols.length >= 10 ? vols.reduce((a, b) => a + b, 0) / vols.length : 0;
    const rvol = adv > 0 ? paceOf(v.q.vol / adv, v.live ? min : 0) : null;
    const h = { maxClose: 0, maxRs: 0, adv, prof: [], chk: chkOf(v.bars), stg: computeStageDetail(v.bars, { price: v.q.price }).short || undefined } as LeaderHist;
    const score = liveCnf(h, v.q, rvol == null ? null : (rvol - 1) * 100, spyChg);
    if (score != null) cnf[t] = Math.round(score);
  }
  return NextResponse.json({ cnf }, { headers: { 'Cache-Control': 'private, max-age=240' } });
}
