/* lib/chart/feed.ts — where the CTT chart's bars come from (server only).
 *
 * One adapter per data source, tried in order; the first that returns bars wins. Adding a feed
 * (TradeStation is planned, 30 Nov 2026) means writing one `Feed` and putting it in FEEDS —
 * nothing else in the chart changes.
 *
 *   webull  — real-time (Nasdaq Basic, NON-DISPLAY licence: see the licence note in the
 *             chart route; the owner chose to use it here 30 Nov 2026, same as the dashboard's
 *             existing chart). Minute bars max 1,200 per call.
 *   polygon — 15-minute delayed on the current plan. Fallback.
 *
 * Bars are oldest first, stamped with their OPENING time in UTC ms. Intraday includes pre- and
 * post-market (4:00-20:00 ET). Weekly bars are built from daily bars (Monday-start ET weeks),
 * so both feeds agree on what a week is.
 */

import { webullConfigured, webullBars, webullDailyBarsWithToday, type WebullTimespan } from '@/lib/webull';
import { etClock, type Bar } from './indicators';
import { RESAMPLED, resampleIntraday, resampleClock, dropBadTicks } from './resample';

/* The chart offers 3m 5m 15m 45m 65m D W (owner, 30 Nov 2026). 1m is still served for the indicators
   that read 1-minute bars (BDRD, VPCI, the exact opening range); 1h for older saved layouts. */
export type ChartTf = '1m' | '3m' | '5m' | '15m' | '45m' | '65m' | '1h' | 'D' | 'W';
export const CHART_TFS: ChartTf[] = ['1m', '3m', '5m', '15m', '45m', '65m', '1h', 'D', 'W'];
export const isIntraday = (tf: ChartTf) => tf !== 'D' && tf !== 'W';

export interface FeedBars { bars: Bar[]; source: string; delayed: boolean }
interface Feed { name: string; delayed: boolean; ready: () => boolean; bars: (sym: string, tf: ChartTf, before?: number) => Promise<Bar[]>; pages?: boolean }

const WB_TF: Record<string, WebullTimespan> = { '1m': 'M1', '5m': 'M5', '15m': 'M15', '1h': 'M60' };

const webull: Feed = {
  name: 'webull', delayed: false, ready: webullConfigured,
  async bars(sym, tf) {
    if (tf === 'D' || tf === 'W') {
      const d = await webullDailyBarsWithToday(sym, 1200);
      return d.map(b => ({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));
    }
    const b = await webullBars(sym, WB_TF[RESAMPLED[tf]?.base ?? tf], 1200, { sessions: ['PRE', 'RTH', 'ATH'], includeForming: true });
    return b.map(x => ({ t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }));
  },
};

const POLY: Record<string, { mult: number; span: string; days: number }> = {
  '1m': { mult: 1, span: 'minute', days: 4 }, '5m': { mult: 5, span: 'minute', days: 12 },
  '15m': { mult: 15, span: 'minute', days: 30 }, '1h': { mult: 1, span: 'hour', days: 90 },
  D: { mult: 1, span: 'day', days: 365 * 5 }, W: { mult: 1, span: 'day', days: 365 * 5 },
  // Resampled timeframes: the base bar size, over a span giving a similar bar count once folded.
  '3m': { mult: 1, span: 'minute', days: 8 }, '45m': { mult: 15, span: 'minute', days: 90 }, '65m': { mult: 5, span: 'minute', days: 90 },
};

const polygon: Feed = {
  name: 'polygon', delayed: true, ready: () => !!process.env.POLYGON_API_KEY, pages: true,
  async bars(sym, tf, before) {
    const p = POLY[tf];
    /* `before` (ms): one page of older history ending just before it (scroll-back). Polygon takes
       millisecond timestamps for from / to. */
    const toMs = before ? before - 1 : Date.now(), fromMs = toMs - p.days * 86400000;
    const range = before ? `${fromMs}/${toMs}` : `${new Date(fromMs).toISOString().slice(0, 10)}/${new Date(toMs).toISOString().slice(0, 10)}`;
    const url = `https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(sym)}/range/${p.mult}/${p.span}/${range}?adjusted=true&sort=asc&limit=50000&apiKey=${process.env.POLYGON_API_KEY}`;
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(`polygon ${res.status}`);
    const j = await res.json();
    return ((j.results ?? []) as any[]).map(r => ({ t: r.t, o: r.o, h: r.h, l: r.l, c: r.c, v: r.v ?? 0 }));
  },
};

/* Crypto (owner, 1 Dec 2026: "live price for ETH / BTC"): Coinbase Exchange's public candles —
   real time, no key, 300 candles a call (paged back for more). Symbols like ETHUSD / BTCUSD. The
   request carries only the product id. Cost: 1-4 calls per chart refresh, server side, no KV. */
export const isCrypto = (sym: string) => /^(BTC|ETH|SOL|XRP|DOGE|LTC|AVAX|LINK|ADA)USD$/.test(sym);
const CB_GRAN: Record<string, number> = { '1m': 60, '3m': 60, '5m': 300, '15m': 900, '45m': 900, '65m': 300, '1h': 3600, D: 86400, W: 86400 };
const CB_PAGES: Record<string, number> = { '1m': 3, '3m': 4, '5m': 3, '15m': 3, '45m': 4, '65m': 4, '1h': 3, D: 3, W: 5 };
async function coinbaseBars(sym: string, tf: ChartTf, before?: number): Promise<Bar[]> {
  const product = `${sym.slice(0, -3)}-USD`, g = CB_GRAN[tf], pages = before ? 2 : CB_PAGES[tf];
  let end = before ? before - 1 : Date.now();
  const all: Bar[] = [];
  for (let i = 0; i < pages; i++) {
    const start = end - 300 * g * 1000;
    const url = `https://api.exchange.coinbase.com/products/${product}/candles?granularity=${g}&start=${new Date(start).toISOString()}&end=${new Date(end).toISOString()}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'ctt-chart' }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`coinbase ${res.status}`);
    const rows = (await res.json()) as [number, number, number, number, number, number][];
    if (!Array.isArray(rows) || !rows.length) break;
    for (const [t, l, h, o, c, v] of rows) all.push({ t: t * 1000, o, h, l, c, v });
    end = start - 1;
  }
  const bars = Array.from(new Map(all.map(b => [b.t, b])).values()).sort((a, b) => a.t - b.t);
  if (tf === '3m') return resampleClock(bars, 3);
  if (tf === '45m') return resampleClock(bars, 45);
  if (tf === '65m') return resampleClock(bars, 65);
  return bars;
}

/* TradeStation goes here when the owner connects it: a Feed with ready() checking its token. */
const FEEDS: Feed[] = [webull, polygon];

/** Daily bars folded into Monday-start ET weeks. */
export function toWeekly(daily: Bar[]): Bar[] {
  const out: Bar[] = [];
  let key = '';
  for (const b of daily) {
    const { date } = etClock(b.t);
    const d = new Date(`${date}T12:00:00Z`);
    const monday = new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
    const last = out[out.length - 1];
    if (last && key === monday) {
      last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v;
    } else {
      out.push({ ...b }); key = monday;
    }
  }
  return out;
}

/** Bars for a chart. With `before` (ms), one page of older history from a feed that can page
 *  backwards (Polygon; Webull's bar API only serves the latest N). */
export async function feedBars(sym: string, tf: ChartTf, before?: number): Promise<FeedBars & { errors: string[] }> {
  const errors: string[] = [];
  if (isCrypto(sym)) {
    try {
      let bars = await coinbaseBars(sym, tf, before);
      if (tf === 'W') bars = toWeekly(bars);
      if (bars.length) return { bars, source: 'coinbase', delayed: false, errors };
      errors.push('coinbase: no bars');
    } catch (e) { errors.push(`coinbase: ${(e as Error)?.message ?? e}`); }
    return { bars: [], source: 'none', delayed: true, errors };
  }
  for (const f of FEEDS) {
    if (!f.ready() || (before && !f.pages)) continue;
    try {
      let bars = await f.bars(sym, tf, before);
      if (tf === 'W') bars = toWeekly(bars);
      if (isIntraday(tf)) bars = dropBadTicks(bars);   // before resampling, so a bad print can't enter a 45 / 65m bar
      if (RESAMPLED[tf]) bars = resampleIntraday(bars, RESAMPLED[tf].n);
      if (bars.length) return { bars, source: f.name, delayed: f.delayed, errors };
      errors.push(`${f.name}: no bars`);
    } catch (e) {
      errors.push(`${f.name}: ${(e as Error)?.message ?? e}`);
    }
  }
  return { bars: [], source: 'none', delayed: true, errors };
}
