// src/app/api/swing-candidates/run/route.ts — v1.9
//
// v1.10: NEWS MOVED FROM BENZINGA WIIM TO POLYGON.
//
//   The Benzinga news endpoint returns an empty JSON array for a key without
//   the news product, and fetchBenzingaWiims swallowed errors, so a dead
//   credential was indistinguishable from a quiet news day. Both tables this
//   route feeds — Reversal/Swing and 10/21 Consolidation — showed no
//   catalyst on any row, and on a pullback scan that looked entirely
//   plausible.
//
//   THE BATCH SHAPE CHANGES. WIIM took many tickers per request, so one call
//   covered both final lists. Polygon's news endpoint is per-ticker, so this
//   is now a concurrent fan-out — but only across the FINAL lists, a few
//   dozen names, not the shortlist and certainly not the universe. Fetching
//   during per-ticker enrichment would have meant a news call for every name
//   that gets analysed and discarded.
//
//   DISPLAY ONLY. Neither analyze() nor analyzeConsolidation() takes a
//   catalyst term, so no score moves and no row appears or disappears. That
//   is deliberate on a pullback scan: the setup is the ABSENCE of a move, so
//   a headline published during the base is not evidence for the setup. It
//   is context you want before sizing — an upgrade mid-pullback is support,
//   a dilutive offering mid-pullback is why the pullback will not hold — and
//   the row cannot tell you which, which is exactly why it should not score.
//
// v1.9: rsVsSpy REPLACED by the market-wide RS RATING from /api/rs/run, on
//       BOTH analyzers.
//
//   THIS ONE IS NOT A COSMETIC SWAP, unlike the same change in the scanner
//   and ep9m routes where rsVsSpy was display-only. Here it did two jobs:
//
//       if (rsVsSpy == null || rsVsSpy <= 0) return null;   // hard gate
//       const rsScore = Math.min(rsVsSpy / 20, 1) * 35;     // 35 of 100 pts
//
//   so the unit change moves both WHICH names appear and WHAT they score.
//   The mapping below is chosen to preserve current behaviour rather than to
//   adopt Minervini's stricter floor, and that is deliberate — swapping the
//   measure and tightening the scan in one commit would make any change in
//   the candidate count impossible to attribute.
//
//   THE GATE: rsVsSpy > 0 means "beat SPY over the lookback, by any amount",
//   which is a WEAK gate — a stock outperforming by 0.3 points cleared it.
//   Its percentile equivalent is roughly the median, so RS >= 50. Minervini
//   gates at 70 and that is the more defensible number for a leadership
//   scan, but it is a materially stricter screen and belongs in its own
//   change once there is a week of data showing what it costs. Moving
//   RS_GATE below to 70 is the entire edit when that day comes.
//
//   THE SCORE: the old curve ran 0 at parity with SPY and saturated at +20
//   points of outperformance. The new one runs 0 at RS 50 and saturates at
//   RS 90 — the level at which Minervini calls a stock a genuine leader.
//   Same shape, same weights, expressed in ranks instead of spreads.
//
//   spyReturn is gone with it: pctReturn against SPY existed only to derive
//   rsVsSpy, and the rating arrives pre-ranked. That also removes a 450-day
//   SPY history fetch from every scan.
// v1.1: + RMV(15) on Swing and 10/21; + batched Benzinga WIIM catalysts
// v1.2: RMV imported from lib/indicators/rmv
// v1.3: Weinstein sub-stages via lib/indicators/stage
// v1.4: + Money Flow (21); + T2108 market breadth from the grouped series
// v1.5: thresholds moved to lib/scanConfig and shipped in the payload
// v1.6: maxDuration 60 -> 300; + ?bg=true background wrapper
// v1.7: write-guard symmetry — each table gates on its own results so an
//       empty run never destroys a good previous snapshot
// v1.8: + TRADE PLAN on both tables, matching scanner v6.15.
//
//       Both analyzers already computed ema10, ema21, ATR and ADR and threw
//       the EMA VALUES away, keeping only the percentage distances. Fine for
//       ranking, useless for planning: you cannot place a stop relative to
//       "3.2% below the 21 EMA". The raw levels are now retained and shipped.
//
//       TRIGGER DIFFERS BY TABLE, which is the whole point of passing
//       setupName rather than letting the planner guess:
//
//       SWING is a pullback into a rising trend. Price has already come back
//       to the 10/21 and the question is when it turns. Trigger is today's
//       high — the first level that says the pullback is over. Tagged
//       'EMA PB', which resolves to the first-touch family.
//
//       CONSOLIDATION is a coil. The actionable level is the top of the
//       10-day range, not today's high, because a tight base can print
//       several inside days before it resolves. Tagged 'Coil' and passed
//       rangeHigh explicitly.
//
//       NOTE ON BLUE DOTS: a consolidation row with blueDot true is still
//       tagged 'Coil', not 'Blue Dot Rev'. Tagging it as a reversal would
//       route it to the reversal family, which triggers off the 10 or 21
//       EMA — both of which sit BELOW price on a coil that is holding its
//       averages, producing a trigger already passed. The dot is a signal
//       about condition; the range high is still the entry.
//
// v1.9: + PER-TICKER CHOPPINESS INDEX (chop14) on BOTH tables — but it means
//       opposite things on each, and only one of them should ever filter on
//       it.
//
//           CHOP = 100 x log10( sum TR(n) / (maxHigh(n) - minLow(n)) ) / log10(n)
//
//       distance travelled over ground covered. Above 61.8 the name churns;
//       below 38.2 it trends.
//
//       ON SWING IT IS A GENUINE FILTER. A pullback into a trending name and
//       a pullback inside a range look identical on the EMAs — same distance
//       to the 10, same distance to the 21, same stochastic — and behave
//       nothing alike. The first resumes; the second reverses at the range
//       edge it has already reversed at four times. Nothing else on that
//       table separates them.
//
//       ON CONSOLIDATION IT IS EXPECTED TO BE HIGH AND MUST NOT FILTER.
//       A coil IS churn by construction. Fourteen days of oscillation inside
//       a range roughly twice the daily range gives sum(TR)/range around 7,
//       which scores near 74 — solidly "choppy". That is not a warning about
//       the row, it is a restatement of why the row qualified. Filtering the
//       consolidation table on chop would reject every good base on the
//       board, and coilRatio already measures tightness directly and better
//       (it normalises the 10-day range by ATR rather than inferring it).
//
//       So chop is emitted on both — it costs nothing, dailyBars is already
//       in hand — and Consolidation1021 gets no CHOP filter. The asymmetry
//       is the point, and consolidationChopNote in the response says so on
//       the wire rather than only in this comment.

import { scanSnapshot } from '@/lib/liveQuotes';
import { NextResponse } from 'next/server';
import { swingPrecheck, WIDE_MIN_DOLLAR_VOL, WIDE_MAX_EXTRA } from '@/lib/scans/swingWide';
import { kv } from '@vercel/kv';
import { CHOP_CHOP_MIN, CHOP_TREND_MAX } from '@/lib/indicators/chop';
import { SWING, CONSOL, SWING_META, CONSOL_META } from '@/lib/scanConfig';
import { enrichWithFundamentals } from '@/lib/indicators/fundamentals';
import { loadRsRatings, type RsLookup } from '@/lib/indicators/rs';
import { pickBestNews, polygonNewsPath, type NewsItem } from '@/lib/indicators/news';
import { fetchFreeNewsIndex } from '@/lib/indicators/newsAlt';
/* The consolidation analyser, and the helpers both analysers share, live in
   lib/scans/consolidation so the backtest replays the identical rules. */
import {
  analyze, analyzeConsolidation, GROUPED, shortlistConsolidation, UR_KEEP,
  type Bar, type SnapInfo, type Candidate, type LiteBar,
} from '@/lib/scans/consolidation';

export const dynamic = 'force-dynamic';
export const revalidate = 0;
export const maxDuration = 300;

const POLYGON_KEY = process.env.POLYGON_API_KEY || '';
const FMP_KEY = (process.env.FMP_API_KEY || '').trim();
const BENZINGA_KEY = process.env.NEXT_PUBLIC_BENZINGA_API_KEY || process.env.BENZINGA_API_KEY || '';
const BASE = "https://api.polygon.io";

// Grouped-history windows. Not scan gates — these are fetch mechanics, so they
// stay local rather than living in scanConfig. 45 trading days because T2108
// needs a 40-day MA per symbol.

// Prior swing high window. 63 sessions back, EXCLUDING the most recent five —
// without that exclusion a name that just ran becomes its own resistance and
// every fresh mover reports a trigger already blocked.
// ADR level at which a name is "wide" for the chop-trap read. Reporting only
// on these tables — neither scan has an ADR floor that this would reinforce.

/* Fan-out width for the news pass. Higher than the enrichment concurrency
   because these are single small responses with no downstream computation —
   the limit is politeness rather than memory or CPU. */
const NEWS_CONCURRENCY = 10;

/* ---- RS Rating mapping (v1.9) -------------------------------------------
   Both analyzers gate and score on the rating, so the numbers live in one
   place — two copies drifting apart would let the swing and consolidation
   tables disagree about what counts as strong.

   RS_GATE 50 preserves the strictness of the old `rsVsSpy > 0` test, which
   was satisfied by beating SPY by any margin at all. Raising it to 70 adopts
   Minervini's floor and makes this a leadership scan rather than a pullback
   scan; that is a real change in what the table is for, and it is one edit
   here when you want it.

   RS_SATURATE 90 is where the score stops improving — the old curve topped
   out at 20 points of outperformance, and 90 is the percentile at which
   Minervini stops calling a stock strong and starts calling it a leader. */




async function polygon<T = any>(path: string): Promise<T> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(`${BASE}${path}${sep}apiKey=${POLYGON_KEY}`);
  if (!res.ok) throw new Error(`Data ${res.status}: ${path.split("?")[0]}`);
  return res.json() as Promise<T>;
}

async function polygonSafe<T = any>(path: string, fallback: T): Promise<T> {
  try { return await polygon<T>(path); } catch { return fallback; }
}

function dateStr(daysAgo: number): string {
  return new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10);
}

async function getDailyBars(symbol: string): Promise<Bar[]> {
  const from = dateStr(450);
  const to = dateStr(0);
  const data = await polygon<{ results?: Bar[] }>(
    `/v2/aggs/ticker/${encodeURIComponent(symbol)}/range/1/day/${from}/${to}?adjusted=true&sort=asc&limit=5000`
  );
  return data.results ?? [];
}

async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R | null>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += size) {
    const results = await Promise.allSettled(items.slice(i, i + size).map(fn));
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) out.push(r.value);
    }
  }
  return out;
}








// Average Daily Range % — the Minervini definition: SMA(High/Low) - 1.
// Distinct from ATR: no gap component, so it measures how much intraday
// room the stock actually gives you on a typical session. This is also the
// stop basis in the trade plan, for exactly that reason.


/* Currently unused — its only caller was the SPY benchmark return behind
   rsVsSpy, which v1.9 replaced with the shared RS Rating. Kept because it is
   a correct generic helper and the next thing needing a trailing return
   should not have to rewrite it. */

async function getUniverse(): Promise<{ symbols: string[]; snapMap: Map<string, SnapInfo>; snapMapAll: Map<string, SnapInfo>; wide: string[] }> {
  const { tickers, lag } = await scanSnapshot<any>(async () => (await polygon<{ tickers?: any[] }>(`/v2/snapshot/locale/us/markets/stocks/tickers`)).tickers ?? []);   // shared real-time quotes in regular hours (lib/liveQuotes), else Polygon

  const filtered = tickers
    .filter(t => {
      const sym: string = t.ticker ?? "";
      if (!/^[A-Z]{1,5}$/.test(sym)) return false;
      const prev = t.prevDay;
      if (!prev || !prev.c || !prev.v) return false;
      if (prev.c < SWING.minPrice || prev.c > SWING.maxPrice) return false;
      if (prev.c * prev.v < SWING.minAvgDollarVol) return false;
      return true;
    })
    .sort((a, b) => (b.prevDay.c * b.prevDay.v) - (a.prevDay.c * a.prevDay.v))
    .slice(0, SWING.universeSize);

  const buildSnap = (t: any): SnapInfo => {
    const livePrice = t.lastTrade?.p || t.min?.c || t.day?.c || t.prevDay?.c || null;
    const prevClose = t.prevDay?.c || 0;
    const vwap = t.day?.vw || null;
    /* Today's volume only — never prevDay's (27 Oct 2026): before the open a row showed yesterday's
       volume, RVOL and $ volume as today's. Display / RVOL only; the gates use average $ volume. */
    const vol = t.day?.v || t.min?.av || 0;
    let changePct = 0;
    if (t.todaysChangePerc !== undefined && t.todaysChangePerc !== null && t.todaysChangePerc !== 0) {
      changePct = t.todaysChangePerc;
    } else if (prevClose > 0 && livePrice) {
      changePct = ((livePrice - prevClose) / prevClose) * 100;
    }
    return { lag, vwap, livePrice, changePct: Number.isNaN(changePct) ? 0 : changePct, vol };
  };

  const snapMap = new Map<string, SnapInfo>();
  for (const t of filtered) snapMap.set(t.ticker, buildSnap(t));

  const snapMapAll = new Map<string, SnapInfo>();
  for (const t of tickers) {
    const sym: string = t.ticker ?? "";
    if (!/^[A-Z]{1,5}$/.test(sym)) continue;
    const prev = t.prevDay;
    if (!prev || !prev.c) continue;
    if (prev.c < SWING.minPrice || prev.c > SWING.maxPrice) continue;
    snapMapAll.set(sym, buildSnap(t));
  }

  /* Every other $20M+ name, for the wider universe's pre-check (lib/scans/swingWide). */
  const top = new Set(filtered.map(t => t.ticker as string));
  const wide = tickers
    .filter(t => { const p = t.prevDay; return !top.has(t.ticker) && /^[A-Z]{1,5}$/.test(t.ticker ?? '') && p?.c >= SWING.minPrice && p.c <= SWING.maxPrice && p.c * p.v >= WIDE_MIN_DOLLAR_VOL; })
    .sort((a, b) => (b.prevDay.c * b.prevDay.v) - (a.prevDay.c * a.prevDay.v))
    .map(t => t.ticker as string);

  return { symbols: filtered.map(t => t.ticker as string), snapMap, snapMapAll, wide };
}


async function getGroupedSeries(validSymbols: Set<string>): Promise<{ series: Map<string, LiteBar[]>; dates: string[] }> {
  const dates: string[] = [];
  for (let d = GROUPED.maxCalendarDays; d >= 1; d--) {
    const dt = new Date(Date.now() - d * 86400000);
    const day = dt.getUTCDay();
    if (day === 0 || day === 6) continue;
    dates.push(dt.toISOString().slice(0, 10));
  }

  const series = new Map<string, LiteBar[]>();
  const dayResults: { date: string; results: any[] }[] = [];

  const BATCH = 7;
  for (let i = 0; i < dates.length; i += BATCH) {
    const chunk = dates.slice(i, i + BATCH);
    const settled = await Promise.allSettled(chunk.map(async (date) => {
      const data = await polygonSafe<{ results?: any[] }>(
        `/v2/aggs/grouped/locale/us/market/stocks/${date}?adjusted=true`,
        { results: [] }
      );
      return { date, results: data.results ?? [] };
    }));
    for (const r of settled) {
      if (r.status === 'fulfilled' && r.value.results.length > 0) dayResults.push(r.value);
    }
  }

  dayResults.sort((a, b) => a.date.localeCompare(b.date));
  const kept = dayResults.slice(-GROUPED.days);

  for (const day of kept) {
    for (const t of day.results) {
      const sym = t.T;
      if (!validSymbols.has(sym)) continue;
      let arr = series.get(sym);
      if (!arr) { arr = []; series.set(sym, arr); }
      arr.push({ c: t.c, h: t.h, l: t.l, v: t.v });
    }
  }
  return { series, dates: kept.map(d => d.date) };
}

// ---------------------------------------------------------------
// T2108 — percentage of stocks trading above their own 40-day MA.
//
// Bonde's primary regime gauge. Below 20 the market is washed out and he
// hunts reversals aggressively; below 10 he considers a bounce close to
// guaranteed. Above 80 is the mirror — froth, and breakouts start failing.
//
// Classically NYSE-only. This computes it across the full scanned universe,
// which is a broader base and runs a few points off the official print. The
// LEVELS still work; don't expect an exact match to a TradingView chart.
//
// Free: reuses the grouped series already fetched for the 10/21 shortlist.
// ---------------------------------------------------------------
// `back` = sessions before the latest (0 = latest). Used to rebuild the last
// few days for the "bounced from" low; same approximation as the latest
// reading (each name's own last bars, not date-aligned).
function computeT2108(series: Map<string, LiteBar[]>, back = 0): {
  value: number | null;
  above: number;
  total: number;
  zone: string;
} {
  let above = 0;
  let total = 0;

  series.forEach((all) => {
    const bars = back > 0 ? all.slice(0, all.length - back) : all;
    if (bars.length < 41) return;
    const closes = bars.map(b => b.c).filter(c => c > 0);
    if (closes.length < 41) return;

    const window = closes.slice(-40);
    const ma40 = window.reduce((a, b) => a + b, 0) / 40;
    if (!isFinite(ma40) || ma40 <= 0) return;

    total++;
    if (closes[closes.length - 1] > ma40) above++;
  });

  // Too thin a sample is worse than no reading — a breadth number built on
  // 40 names says nothing about the market.
  if (total < 100) return { value: null, above, total, zone: 'unknown' };

  const value = (above / total) * 100;
  const zone =
    value <= 10 ? 'washed out' :
    value <= 20 ? 'deeply oversold' :
    value <= 35 ? 'oversold' :
    value <= 65 ? 'neutral' :
    value <= 80 ? 'extended' : 'frothy';

  return { value: Math.round(value * 10) / 10, above, total, zone };
}


/* Earnings blackout (12 Oct 2026): FMP's calendar through the site's own /api/earnings/upcoming
   (edge-cached 6 h), so 64 runs a day cost FMP nothing extra; FMP direct only if that read
   fails. Benzinga's calendar returned 5 names for the week of 12 Oct and missed TSM and ASML.
   Polygon's calendar is not on the plan. */
async function getEarningsBlackout(): Promise<Set<string>> {
  const today = dateStr(0), until = dateStr(-SWING.earningsBlackoutDays);
  const inWindow = (m: Record<string, string>) => new Set(Object.entries(m).filter(([, d]) => d >= today && d <= until).map(([t]) => t));
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  if (host) {
    try {
      const r = await fetch(`https://${host}/api/earnings/upcoming`, { signal: AbortSignal.timeout(10000) });
      const j = r.ok ? await r.json() : null;
      if (j?.ok && j.dates) return inWindow(j.dates);
    } catch { /* fall through */ }
  }
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) return new Set();
  try {
    const r = await fetch(`https://financialmodelingprep.com/stable/earnings-calendar?from=${today}&to=${until}&apikey=${key}`, { signal: AbortSignal.timeout(15000) });
    const rows = r.ok ? await r.json() : [];
    const m: Record<string, string> = {};
    for (const x of Array.isArray(rows) ? rows : []) { const t = String(x?.symbol || '').toUpperCase(), d = String(x?.date || '').slice(0, 10); if (t && d && (!m[t] || d < m[t])) m[t] = d; }
    return inWindow(m);
  } catch {
    return new Set();
  }
}

// Matches scanner v6.8. At pageSize=100 a 50-ticker batch truncates — the
// first few tickers consume the item budget and the rest come back empty.

/* fetchBenzingaWiims and classifyWiim used to live here. Their rejection
   cases — law-firm solicitations, over-broad baskets, stale items — are all
   covered inside @/lib/indicators/news, and keeping a local copy as a second
   opinion is how two classifiers drift apart on the same headline.

   BENZINGA_KEY survives only for fetchEarningsCalendar above, which powers
   the earnings blackout. That endpoint is on the same credential and is
   probably also dead — worth a direct check, since a blackout that never
   fires means earnings-week names are reaching both tables unflagged. */


// ---------------------------------------------------------------------------
// SCAN BODY
// ---------------------------------------------------------------------------
async function runSwingScan() {
  try {
    if (!POLYGON_KEY) {
      return NextResponse.json({ success: false, error: 'Missing data API key' }, { status: 500 });
    }

    const startedAt = Date.now();

    /* One lookup for the whole scan, replacing the SPY benchmark return.

       THIS ALSO REMOVED A POLYGON CALL. rsVsSpy needed a full SPY history
       fetch on every scan just to compute one benchmark number; the rating
       arrives pre-ranked, so the fetch is gone entirely.

       Loading it here rather than inside the analyzers matters: those run
       once per shortlisted name across concurrent batches, and a KV read per
       ticker would be hundreds of requests for a map that cannot change
       mid-scan. The analyzers take it as a parameter. */
    const rsLookup: RsLookup = await loadRsRatings();

    const [{ symbols: universe, snapMap, snapMapAll, wide }, earningsBlackout] = await Promise.all([getUniverse(), getEarningsBlackout()]);
    let toScan = universe.filter(sym => !earningsBlackout.has(sym));

    const { series: groupedSeries, dates: groupedDates } = await getGroupedSeries(new Set(snapMapAll.keys()));
    /* Wider universe (12 Oct 2026): up to 150 more $20M+ names that the whole-market bars
       already in hand say are near the 21 EMA and oversold. Each costs the same 3 per-name
       calls as the top 120, so a run is ~270 names, not 120. */
    const wideExtra = wide.filter(sym => !earningsBlackout.has(sym) && swingPrecheck(groupedSeries.get(sym))).slice(0, WIDE_MAX_EXTRA);
    toScan = [...toScan, ...wideExtra];

    // T2108 — market-wide breadth from the same grouped data. Persisted
    // independently so the Scorecard can read it without touching the
    // swing payload. Guarded: a null value means the sample was too thin to
    // mean anything, so keep the previous reading rather than blanking it.
    const t2108 = computeT2108(groupedSeries);
    if (t2108.value != null) {
      try {
        /* Daily history (25 Nov 2026) for the Scorecard's "from X%" low and
           its up/down colour. The last 5 sessions are rebuilt from the bars
           in hand each run; older days come from the stored history, kept to
           30 sessions. One extra KV read per run, flat in users. */
        const recent: [string, number][] = [];
        for (let back = 0; back <= 4; back++) {
          const d = groupedDates[groupedDates.length - 1 - back];
          const r = back === 0 ? t2108 : computeT2108(groupedSeries, back);
          if (d && r.value != null) recent.push([d, r.value]);
        }
        const stored = await kv.get<{ hist?: unknown }>('t2108_v1').catch(() => null);
        const byDate = new Map<string, number>(
          (Array.isArray(stored?.hist) ? stored!.hist as unknown[] : [])
            .filter((h): h is [string, number] => Array.isArray(h) && typeof h[0] === 'string' && Number.isFinite(h[1]))
        );
        for (const [d, v] of recent) byDate.set(d, v);
        const hist = [...byDate].sort((a, b) => a[0].localeCompare(b[0])).slice(-30);
        await kv.set('t2108_v1', {
          ...t2108,
          hist,
          updatedAt: new Date().toISOString(),
        });
      } catch (e) { console.error('t2108 persist failed', e); }
    } else {
      console.warn(`T2108 sample too thin (${t2108.total} names); preserving previous reading.`);
    }

    const consolShortlist = shortlistConsolidation(groupedSeries)
      .filter(sym => !earningsBlackout.has(sym));
    const swingSet = new Set(toScan);
    const consolExtra = consolShortlist.filter(sym => !swingSet.has(sym));

    const results = await inBatches(toScan, 10, async (sym) => {
      const [bars, details, shortData] = await Promise.all([
        getDailyBars(sym),
        polygonSafe<any>(`/v3/reference/tickers/${sym}`, {}),
        // Polygon defaults to oldest-first; without the sort, results[0] is the 2017 record.
        polygonSafe<any>(`/stocks/v1/short-interest?ticker=${sym}&sort=settlement_date.desc&limit=1`, { results: [] }),
      ]);
      const snap = snapMap.get(sym) ?? snapMapAll.get(sym);
      const swing = analyze(sym, bars, rsLookup, details, shortData, snap);
      const consol = analyzeConsolidation(sym, bars, rsLookup, details, shortData, snap);
      if (!swing && !consol) return null;
      return { swing, consol };
    });

    const extraConsols = await inBatches(consolExtra, 10, async (sym) => {
      const [bars, details, shortData] = await Promise.all([
        getDailyBars(sym),
        polygonSafe<any>(`/v3/reference/tickers/${sym}`, {}),
        // Polygon defaults to oldest-first; without the sort, results[0] is the 2017 record.
        polygonSafe<any>(`/stocks/v1/short-interest?ticker=${sym}&sort=settlement_date.desc&limit=1`, { results: [] }),
      ]);
      return analyzeConsolidation(sym, bars, rsLookup, details, shortData, snapMapAll.get(sym));
    });

    const candidates = results.map(r => r.swing).filter((c): c is Candidate => !!c);
    const consols = [
      ...results.map(r => r.consol).filter((c): c is Candidate => !!c),
      ...extraConsols,
    ];

    candidates.sort((a, b) => b.score - a.score);
    consols.sort((a, b) => b.score - a.score);

    /* --- Catalysts: Polygon news across both final lists ------------------

       ONLY THE FINAL LISTS. Polygon's news endpoint is per-ticker, so this
       is a fan-out where WIIM was a batch — and the cost is bounded by
       running it here rather than during enrichment. Enrichment analyses the
       whole shortlist and discards most of it; a news call there would be
       spent on names that never reach a table.

       The symbol set is deduped because a name can qualify as both a swing
       pullback and a coil, and fetching its news twice would be two
       identical requests and two chances to disagree. */
    /* Coils keep their score order and CONSOL.finalSize; undercut & rally
       rows (27 Sep 2026) are ranked separately — the coil score rewards
       tightness, which a shakeout never has — strongest RS first. */
    const consolKeep = [
      ...consols.filter(c => c.setupName !== 'U&R').slice(0, CONSOL.finalSize),
      ...consols.filter(c => c.setupName === 'U&R').sort((a, b) => (b.rsRating ?? 0) - (a.rsRating ?? 0)).slice(0, UR_KEEP),
    ];
    const newsSymbols = Array.from(new Set([
      ...candidates.map(c => c.symbol),
      ...consolKeep.map(c => c.symbol),
    ]));

    /* SEC 8-Ks + FMP stock news lead, Polygon backs them up — Polygon's per-ticker feed is
       Motley Fool wall-to-wall on this plan and pickBestNews blocks that publisher.
       (lib/indicators/newsAlt; Benzinga until 26 Oct 2026.) */
    const newsIndex = await fetchFreeNewsIndex(newsSymbols, FMP_KEY);

    const newsMap = new Map<string, NewsItem | null>();
    await inBatches(newsSymbols, NEWS_CONCURRENCY, async (sym) => {
      const res = await polygonSafe<any>(polygonNewsPath(sym, 20), { results: [] });
      newsMap.set(sym, pickBestNews([...(newsIndex.get(sym) ?? []), ...(res?.results ?? [])], sym));
      return sym;
    });

    /* Age at which the chip gains "(Delayed)". Thirty-six hours is a long
       time on a momentum table and almost nothing on a base that has been
       building for weeks — but the label describes the READER's expectation
       of freshness, not the pattern's timescale, so it stays consistent with
       every other table. */
    const DELAYED_AGE_HOURS = 36;

    const attachCatalyst = (c: Candidate) => {
      const n = newsMap.get(c.symbol) ?? null;
      if (!n) {
        c.catalyst = null;
        c.thesis = null;
        c.catalystUrl = null;
        c.newsPublisher = null;
        c.newsAge = null;
        c.newsSentiment = null;
        (c as any).newsCausal = null;
        return;
      }
      c.catalyst = n.ageHours >= DELAYED_AGE_HOURS ? `${n.tag} (Delayed)` : n.tag;
      c.thesis = n.title;
      c.catalystUrl = n.url;
      c.newsPublisher = n.publisher;
      c.newsAge = n.ageLabel;
      c.newsSentiment = n.sentiment;
      (c as any).newsCausal = n.causal;
    };
    candidates.forEach(attachCatalyst);
    consolKeep.forEach(attachCatalyst);

    const scanTime = Date.now();

    // --- WRITE GUARDS (v1.7) -------------------------------------------------
    // Each table is gated on ITS OWN results. Previously the swing keys used
    // `universe.length > 0 && candidates.length > 0` while consolidation used
    // only `universe.length > 0`, so a run with zero coils would preserve
    // stale swing data and simultaneously wipe a perfectly good consolidation
    // list. Symmetric now: an empty result never destroys a good snapshot.
    //
    // A truly empty market IS possible on both tables — the swing scan
    // returned 2 of 120 names on 2026-07-29 — so preserving beats blanking.
    const universeOk = universe.length > 0;
    const swingPersisted = universeOk && candidates.length > 0;
    const consolPersisted = universeOk && consolKeep.length > 0;

    // Enrich with fundamentals — cross-reference multibagger KV first, Polygon for the rest
    try {
      const mbData = await kv.get<any[]>('multibagger_v1');
      const allCands = [...candidates, ...consolKeep];
      const fundInput = allCands
        .filter(c => c.symbol && c.price > 0)
        .map(c => ({ ticker: c.symbol, price: c.price, marketCap: c.mktCap || undefined }));
      if (fundInput.length > 0) {
        const fundMap = await enrichWithFundamentals(fundInput, POLYGON_KEY, mbData ?? undefined);
        for (const c of allCands) {
          const f = fundMap.get((c.symbol ?? '').toUpperCase());
          if (f) (c as any)._fund = f;
        }
      }
    } catch (e) { console.error('[swing] fundamental enrichment failed:', e); }

    if (swingPersisted) {
      await kv.set('swing_candidates_v1', candidates);
      await kv.set('swing_meta_v1', {
        /* spyReturn3M is gone — it existed only to derive rsVsSpy. What
           replaces it is the RS map's own provenance, which is what you
           actually need when a column of ratings looks wrong: whether the
           map loaded, how old it is, and how many names were ranked. */
        rsAvailable: rsLookup.available,
        rsAsOf: rsLookup.asOf,
        rsAgeDays: rsLookup.ageDays,
        rsRankedUniverse: rsLookup.ranked,
        rsReason: rsLookup.reason,
        universeSize: toScan.length,
        topByDollarVol: universe.length,
        wideAdded: wideExtra.length,
        excludedForEarnings: universe.filter(sym => earningsBlackout.has(sym)).length,
        count: candidates.length,
        // Gate metadata for the on-screen key — the config this run enforced.
        scanMeta: SWING_META,
      });
      await kv.set('swing_last_scan_v1', scanTime);
    } else {
      console.warn('Swing scan produced no candidates; preserving previous KV snapshot.');
    }

    if (consolPersisted) {
      await kv.set('consol_1021_v1', consolKeep);
      await kv.set('consol_1021_meta_v1', {
        count: consols.length,
        scanMeta: CONSOL_META,
      });
      await kv.set('consol_1021_last_scan_v1', scanTime);
    } else {
      console.warn('Consolidation scan produced no candidates; preserving previous KV snapshot.');
    }

    // Plan diagnostics. If `planned` sits far below the row count, the stop
    // basis is failing — most likely ADR missing on short-history names.
    const planStats = (list: Candidate[]) => ({
      planned: list.filter(c => c.plan?.tradeable).length,
      clear: list.filter(c => c.plan?.tradeable && c.plan.clear).length,
      overextended: list.filter(c => c.plan?.overextended).length,
      triggerPassed: list.filter(c => c.plan?.note === 'trigger already passed').length,
    });

    return NextResponse.json({
      success: true,
      lastScanTime: scanTime,
      elapsedMs: scanTime - startedAt,
      count: candidates.length,
      consolCount: consols.length,
      consolShortlisted: consolShortlist.length,
      universeSize: toScan.length,
      topByDollarVol: universe.length,
      wideAdded: wideExtra.length,
      excludedForEarnings: universe.filter(sym => earningsBlackout.has(sym)).length,
      /* Renamed from catalystsFound, which counted WIIM matches and had been
         reporting zero for weeks without being read as a fault. Split by
         table because the two mean different things: a swing pullback with
         news is a name to read before sizing, while a coil with news is
         rarer and more interesting — most bases form in silence. */
      newsFound: {
        swing: candidates.filter(c => c.thesis != null).length,
        consolidation: consolKeep.filter(c => c.thesis != null).length,
      },
      t2108: t2108.value,
      t2108Zone: t2108.zone,
      t2108Sample: t2108.total,
      scanMeta: { swing: SWING_META, consol: CONSOL_META },
      planCoverage: {
        swing: planStats(candidates),
        consolidation: planStats(consolKeep),
      },
      /* v1.9 CHOP DISTRIBUTION. Reported unwired so a future gate on the
         SWING table can be sized before it is applied.

         READ THE TWO BLOCKS DIFFERENTLY. On swing, `choppy` counts pullbacks
         that will resolve back into a range rather than a trend — the number
         a gate would remove, and the one worth watching. On consolidation the
         same field is expected to be high, because a coil is churn by
         construction; a LOW count there would be the surprising result and
         would suggest the coil gate is admitting names that are not actually
         basing. */
      chopStats: {
        swing: {
          scored: candidates.filter(c => c.chop14 != null).length,
          trending: candidates.filter(c => c.chop14 != null && c.chop14 <= CHOP_TREND_MAX).length,
          choppy: candidates.filter(c => c.chop14 != null && c.chop14 >= CHOP_CHOP_MIN).length,
          trap: candidates.filter(c => c.chopTrap === true).length,
        },
        consolidation: {
          scored: consolKeep.filter(c => c.chop14 != null).length,
          // Expected to be most of the list. See the note above.
          choppy: consolKeep.filter(c => c.chop14 != null && c.chop14 >= CHOP_CHOP_MIN).length,
          trending: consolKeep.filter(c => c.chop14 != null && c.chop14 <= CHOP_TREND_MAX).length,
        },
      },
      consolidationChopNote:
        'chop14 is descriptive on the consolidation table, not a quality signal — a coil scores high by construction. Filter on coilRatio (STAT) instead.',
      // Per-table write outcome. `false` means the previous snapshot was kept
      // because this run found nothing — not that the run failed.
      dataPersisted: {
        swing: swingPersisted,
        consolidation: consolPersisted,
        t2108: t2108.value != null,
      },
    });
  } catch (error: any) {
    console.error("SWING_RUN_ERROR:", error);
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

// ---------------------------------------------------------------------------
// BACKGROUND WRAPPER
// ---------------------------------------------------------------------------
// Mirrors scanner v6.7. A plain GET is unchanged — it runs the scan and
// returns the full payload, so the dashboard and manual browser runs behave
// exactly as before.
//
// ?bg=true replies in ~50ms and lets the scan continue via Next's after(),
// so cron-job.org's 30s ceiling never fires.
//
//   cron-job.org URL:  /api/swing-candidates/run?bg=true
//   browser / manual:  /api/swing-candidates/run

const bgHeaders = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
};

// Keeps the function alive after the response is sent. Uses Next's after(),
// which needs no extra package. Returns false if this Next version lacks it.
async function scheduleAfterResponse(work: () => Promise<any>): Promise<boolean> {
  try {
    const nx: any = await import('next/server');
    const after = nx.after || nx.unstable_after;
    if (typeof after === 'function') {
      after(() => work());
      return true;
    }
  } catch {
    // fall through
  }
  return false;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const background = searchParams.get('bg') === 'true';

  if (!background) return runSwingScan();

  const work = async () => {
    const started = Date.now();
    try {
      const res = await runSwingScan();
      console.log(`[swing] background run finished ${res.status} in ${Date.now() - started}ms`);
    } catch (err: any) {
      console.error(`[swing] background run failed after ${Date.now() - started}ms:`, err?.message || err);
    }
  };

  const scheduled = await scheduleAfterResponse(work);

  if (!scheduled) {
    // after() unavailable on this runtime — replying now would freeze the
    // function and kill the scan, so run it inline instead.
    await work();
    return NextResponse.json(
      { success: true, mode: 'inline-fallback', startedAt: new Date().toISOString() },
      { headers: bgHeaders }
    );
  }

  return NextResponse.json(
    { success: true, mode: 'background', startedAt: new Date().toISOString() },
    { headers: bgHeaders }
  );
}

export async function POST(request: Request) {
  return GET(request);
}