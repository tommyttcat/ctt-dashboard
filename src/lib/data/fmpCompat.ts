/* lib/data/fmpCompat.ts — Polygon-shaped answers from FMP and FINRA (server only).
 *
 * Owner, 21 Dec 2026: "lets ditch POLY". Polygon (renamed Massive, still api.polygon.io) fed daily and
 * intraday bars, ticker details, news and short interest. compatFetch(path) takes the same Polygon path
 * the code used to send (no host, no apiKey) and returns a Response whose JSON has Polygon's shape, so a
 * route swaps one fetch line and nothing downstream changes.
 *
 *   /v2/aggs/ticker/{T}/range/{n}/{day|week}/{from}/{to}   FMP historical-price-eod/full (split-adjusted,
 *                                                           has VWAP, includes today's forming bar while open);
 *                                                           weeks folded from days, Polygon's Sunday-start weeks
 *   /v2/aggs/ticker/{T}/range/{n}/{minute|hour}/{from}/{to} FMP historical-chart (extended hours, 4:00-20:00 ET
 *                                                           like Polygon); sizes FMP lacks are folded from 1 or 5 min
 *   /v2/aggs/ticker/{T}/prev                               last finished session from the same daily call
 *   /v2/snapshot/locale/us/markets/stocks/tickers?tickers= FMP batch-quote (≤25 names also get yesterday's
 *                                                           full bar; longer lists get yesterday's close only)
 *   /v3/snapshot?ticker.any_of=I:XXX                       FMP quote ^XXX
 *   /v3/reference/tickers/{T}                              FMP profile + shares-float
 *   /v2/reference/news                                     FMP news/stock (one ticker) or news/stock-latest
 *   /stocks/v1/short-interest?ticker=                      FINRA consolidated short interest (free, no key,
 *                                                           the source Polygon resold; same numbers, measured)
 *
 * NOT here: the whole-market grouped bars and the whole-market snapshot — those need a store (FMP's bulk
 * file is 4.1 MB a day and rate-limited), see the hand-over note.
 *
 * Cost (FMP bills uncompressed bytes, 150 GB / 30 days; measured 21 Dec 2026): daily bars ≈ 61 KB a ticker-year,
 * 1-min extended day 136 KB, 5-min day 11 KB, profile+float 3.4 KB, 20 news 15 KB, quote ≈ 450 B a name.
 * FINRA is not on the FMP meter. No KV.
 */

const FMP = 'https://financialmodelingprep.com/stable';
const FINRA_SI = 'https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- FMP / FINRA JSON rows, read field by field through num() / String()
type Raw = any;

const key = () => (process.env.FMP_API_KEY || '').trim();

/** Polygon ticker → FMP symbol: BRK.B → BRK-B, I:VIX → ^VIX. */
export const toFmpSymbol = (t: string): string => (t.startsWith('I:') ? `^${t.slice(2)}` : t.replace(/\./g, '-'));
/** FMP symbol → Polygon ticker. */
export const fromFmpSymbol = (s: string): string => (s.startsWith('^') ? `I:${s.slice(1)}` : s.replace(/-/g, '.'));

const num = (v: unknown): number => (typeof v === 'number' ? v : Number(v));

/* ── New York clock ─────────────────────────────────────────────────────────────── */

const nyOffsetMs = (utcMs: number): number => {
  const d = new Date(utcMs);
  return Date.parse(d.toLocaleString('en-US', { timeZone: 'UTC' })) - Date.parse(d.toLocaleString('en-US', { timeZone: 'America/New_York' }));
};
/** "2026-12-18 15:59:00" or "2026-12-18" read as New York wall time → UTC ms. */
export function nyWallToMs(s: string): number {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return NaN;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return guess + nyOffsetMs(guess);
}
const nyDate = (ms: number): string => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
/** Polygon takes YYYY-MM-DD or ms for from/to; FMP takes dates. */
const toDate = (s: string): string => (/^\d{10,}$/.test(s) ? nyDate(+s) : s.slice(0, 10));

/* ── fetch helpers ──────────────────────────────────────────────────────────────── */

async function fmpJson<T = Raw>(path: string, timeoutMs = 15000): Promise<{ ok: boolean; status: number; data: T | null }> {
  const k = key();
  if (!k) return { ok: false, status: 401, data: null };
  const res = await fetch(`${FMP}${path}${path.includes('?') ? '&' : '?'}apikey=${k}`, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) }).catch(() => null);
  if (!res) return { ok: false, status: 504, data: null };
  if (!res.ok) return { ok: false, status: res.status, data: null };
  const data = (await res.json().catch(() => null)) as T | null;
  return { ok: data != null, status: data != null ? 200 : 502, data };
}

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/* ── bars ───────────────────────────────────────────────────────────────────────── */

export interface PgBar { t: number; o: number; h: number; l: number; c: number; v: number; vw?: number }

/** Daily bars, oldest first, stamped midnight New York like Polygon's ticker aggregates. */
export async function fmpDaily(ticker: string, from: string, to: string): Promise<PgBar[] | null> {
  const r = await fmpJson<Raw[]>(`/historical-price-eod/full?symbol=${encodeURIComponent(toFmpSymbol(ticker))}&from=${from}&to=${to}`);
  if (!r.ok || !Array.isArray(r.data)) return null;
  const out: PgBar[] = [];
  for (const b of r.data) {
    const t = nyWallToMs(String(b?.date ?? ''));
    const c = num(b?.close);
    if (!Number.isFinite(t) || !(c > 0)) continue;
    out.push({ t, o: num(b.open), h: num(b.high), l: num(b.low), c, v: num(b.volume) || 0, ...(num(b.vwap) > 0 ? { vw: num(b.vwap) } : {}) });
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Fold bars into buckets keyed by bucketOf(t) (the bucket's start, ms). Input oldest first. */
function fold(bars: PgBar[], bucketOf: (t: number) => number): PgBar[] {
  const out: PgBar[] = [];
  let pv = 0, pvv = 0;
  for (const b of bars) {
    const t = bucketOf(b.t);
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v;
      pv += (b.vw ?? b.c) * b.v; pvv += b.v;
      if (pvv > 0) last.vw = pv / pvv;
    } else {
      out.push({ ...b, t });
      pv = (b.vw ?? b.c) * b.v; pvv = b.v;
    }
  }
  return out;
}

/** Polygon's weeks start Sunday midnight New York. */
const weekStart = (t: number): number => {
  const d = nyDate(t);
  const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
  return nyWallToMs(new Date(Date.parse(`${d}T12:00:00Z`) - dow * 86400000).toISOString().slice(0, 10));
};

const FMP_INTRADAY: Record<number, string> = { 1: '1min', 5: '5min', 15: '15min', 30: '30min', 60: '1hour', 240: '4hour' };

/** Intraday bars of `minutes` minutes, oldest first, opening-time stamps, 4:00-20:00 ET (Polygon's span);
    `extended: false` = regular hours only, ~40% of the bytes, for callers that drop extended hours anyway. */
export async function fmpIntraday(ticker: string, minutes: number, from: string, to: string, opts: { extended?: boolean } = {}): Promise<PgBar[] | null> {
  const native = FMP_INTRADAY[minutes];
  const base = native ? minutes : minutes % 5 === 0 ? 5 : 1;
  const r = await fmpJson<Raw[]>(`/historical-chart/${FMP_INTRADAY[base]}?symbol=${encodeURIComponent(toFmpSymbol(ticker))}&from=${from}&to=${to}${opts.extended === false ? '' : '&extended=true'}`, 20000);
  if (!r.ok || !Array.isArray(r.data)) return null;
  const bars: PgBar[] = [];
  for (const b of r.data) {
    const t = nyWallToMs(String(b?.date ?? ''));
    const c = num(b?.close);
    if (!Number.isFinite(t) || !(c > 0)) continue;
    bars.push({ t, o: num(b.open), h: num(b.high), l: num(b.low), c, v: num(b.volume) || 0 });
  }
  bars.sort((a, b) => a.t - b.t);
  if (native) return bars;
  // Polygon aligns n-minute bars to the clock from midnight New York.
  const step = minutes * 60000;
  return fold(bars, t => { const mid = nyWallToMs(nyDate(t)); return mid + Math.floor((t - mid) / step) * step; });
}

async function aggs(ticker: string, mult: number, span: string, from: string, to: string, q: URLSearchParams): Promise<Response> {
  const f = toDate(from), tt = toDate(to);
  let bars: PgBar[] | null;
  if (span === 'day' || span === 'week' || span === 'month') {
    // Weeks need the whole first week: start up to 6 days early, then drop buckets before `from`.
    const pad = span === 'week' ? 7 : span === 'month' ? 31 : 0;
    const f2 = pad ? new Date(Date.parse(`${f}T12:00:00Z`) - pad * 86400000).toISOString().slice(0, 10) : f;
    bars = await fmpDaily(ticker, f2, tt);
    if (bars && span === 'week') bars = fold(bars, weekStart).filter(b => nyDate(b.t + 7 * 86400000) > f);
    else if (bars && span === 'month') bars = fold(bars, t => nyWallToMs(`${nyDate(t).slice(0, 7)}-01`)).filter(b => nyDate(b.t).slice(0, 7) >= f.slice(0, 7));
    else if (bars && mult > 1) bars = null;   // multi-day bars: unused in this codebase
  } else if (span === 'minute' || span === 'hour') {
    bars = await fmpIntraday(ticker, span === 'hour' ? mult * 60 : mult, f, tt);
    // Polygon's ms bounds (the chart's scroll-back) are exact.
    if (bars && /^\d{10,}$/.test(from)) bars = bars.filter(b => b.t >= +from);
    if (bars && /^\d{10,}$/.test(to)) bars = bars.filter(b => b.t <= +to);
  } else {
    return json({ status: 'ERROR', error: `unsupported timespan ${span}` }, 400);
  }
  if (!bars) return json({ status: 'ERROR', error: 'fmp unavailable' }, 502);
  if (q.get('sort') === 'desc') bars.reverse();
  const limit = Number(q.get('limit')) || 50000;
  if (bars.length > limit) bars = bars.slice(0, limit);
  return json({ ticker, status: 'OK', adjusted: true, queryCount: bars.length, resultsCount: bars.length, ...(bars.length ? { results: bars } : {}) });
}

async function prev(ticker: string): Promise<Response> {
  const today = nyDate(Date.now());
  const from = new Date(Date.now() - 12 * 86400000).toISOString().slice(0, 10);
  const bars = await fmpDaily(ticker, from, today);
  if (!bars) return json({ status: 'ERROR', error: 'fmp unavailable' }, 502);
  const done = bars.filter(b => nyDate(b.t) < today);
  const b = done[done.length - 1];
  return json({ ticker, status: 'OK', adjusted: true, queryCount: b ? 1 : 0, resultsCount: b ? 1 : 0, ...(b ? { results: [{ T: ticker, ...b }] } : {}) });
}

/* ── snapshots ──────────────────────────────────────────────────────────────────── */

/** Polygon snapshot rows for a list of tickers from FMP batch-quote. */
export async function fmpSnapshotRows(tickers: string[]): Promise<Record<string, unknown>[] | null> {
  const syms = [...new Set(tickers.map(t => t.trim()).filter(Boolean))];
  if (!syms.length) return [];
  const chunks: string[][] = [];
  for (let i = 0; i < syms.length; i += 500) chunks.push(syms.slice(i, i + 500));
  const lists = await Promise.all(chunks.map(c => fmpJson<Raw[]>(`/batch-quote?symbols=${c.map(s => encodeURIComponent(toFmpSymbol(s))).join(',')}`, 20000)));
  if (lists.every(l => !l.ok)) return null;
  const quotes = lists.flatMap(l => (Array.isArray(l.data) ? l.data : []));
  // A short list also gets yesterday's whole bar (macro reads its high / low); one small daily call per name.
  const prevBars = new Map<string, PgBar>();
  if (syms.length <= 25) {
    const today = nyDate(Date.now()), from = new Date(Date.now() - 12 * 86400000).toISOString().slice(0, 10);
    await Promise.all(syms.map(async s => {
      const bars = await fmpDaily(s, from, today).catch(() => null);
      const done = (bars ?? []).filter(b => nyDate(b.t) < today);
      if (done.length) prevBars.set(s, done[done.length - 1]);
    }));
  }
  return quotes.map(q => {
    const ticker = fromFmpSymbol(String(q.symbol));
    const price = num(q.price) || 0, prevClose = num(q.previousClose) || 0;
    const chg = prevClose > 0 ? price - prevClose : 0;
    const pb = prevBars.get(ticker);
    return {
      ticker,
      day: { o: num(q.open) || 0, h: num(q.dayHigh) || 0, l: num(q.dayLow) || 0, c: price, v: num(q.volume) || 0 },
      prevDay: pb ? { o: pb.o, h: pb.h, l: pb.l, c: pb.c, v: pb.v, ...(pb.vw ? { vw: pb.vw } : {}) } : { c: prevClose },
      min: { c: price, av: num(q.volume) || 0 },
      lastTrade: { p: price },
      todaysChange: chg,
      todaysChangePerc: prevClose > 0 ? (chg / prevClose) * 100 : 0,
      updated: (num(q.timestamp) || 0) * 1e9,
    };
  });
}

async function indexSnapshot(tickers: string[]): Promise<Response> {
  const out: Record<string, unknown>[] = [];
  for (const t of tickers) {
    const r = await fmpJson<Raw[]>(`/quote?symbol=${encodeURIComponent(toFmpSymbol(t))}`);
    const q = Array.isArray(r.data) ? r.data[0] : null;
    if (!q) continue;
    const price = num(q.price);
    out.push({
      ticker: t, name: q.name, type: 'indices', market_status: 'open', value: price,
      session: { open: num(q.open), high: num(q.dayHigh), low: num(q.dayLow), close: price, previous_close: num(q.previousClose), change: num(q.change), change_percent: num(q.changePercentage) },
    });
  }
  return json({ status: 'OK', results: out });
}

/* ── reference ──────────────────────────────────────────────────────────────────── */

/* FMP sector names → the GICS words lib/sectors expects. */
const SECTOR: Record<string, string> = {
  'Consumer Cyclical': 'Consumer Discretionary', 'Consumer Defensive': 'Consumer Staples',
  'Basic Materials': 'Materials', 'Financial Services': 'Financials', Healthcare: 'Health Care',
};

/** Polygon ticker-details `results` from FMP profile + shares-float. `sic_description` carries FMP's
    industry (Polygon's SIC text no longer exists); `type` is CS / ADRC / ETF / FUND from FMP's flags. */
export async function fmpTickerDetails(ticker: string): Promise<Record<string, unknown> | null> {
  const s = encodeURIComponent(toFmpSymbol(ticker));
  const [p, f] = await Promise.all([fmpJson<Raw[]>(`/profile?symbol=${s}`), fmpJson<Raw[]>(`/shares-float?symbol=${s}`)]);
  const pr = Array.isArray(p.data) ? p.data[0] : null;
  if (!pr) return null;
  const fl = Array.isArray(f.data) ? f.data[0] : null;
  const shares = num(fl?.outstandingShares) || 0;
  const type = pr.isEtf ? 'ETF' : pr.isFund ? 'FUND' : pr.isAdr ? 'ADRC' : 'CS';
  return {
    ticker, name: pr.companyName, market: 'stocks', locale: 'us', type, active: pr.isActivelyTrading !== false,
    currency_name: String(pr.currency || 'usd').toLowerCase(), primary_exchange: pr.exchange, cik: pr.cik,
    market_cap: num(pr.marketCap) || undefined, description: pr.description, homepage_url: pr.website, list_date: pr.ipoDate,
    sic_description: pr.industry || undefined, sector: SECTOR[pr.sector] ?? pr.sector, industry: pr.industry,
    ...(shares > 0 ? { share_class_shares_outstanding: shares, weighted_shares_outstanding: shares } : {}),
    ...(num(fl?.floatShares) > 0 ? { float_shares: num(fl.floatShares) } : {}),
    branding: pr.image ? { icon_url: pr.image } : undefined,
  };
}

/* ── news ───────────────────────────────────────────────────────────────────────── */

const fmpNewsToPolygon = (it: Raw, fallbackTicker?: string) => ({
  id: `fmp-${it?.url ?? it?.title}`,
  title: it?.title || '',
  description: it?.text || '',
  article_url: it?.url || '',
  published_utc: Number.isFinite(nyWallToMs(String(it?.publishedDate ?? ''))) ? new Date(nyWallToMs(String(it.publishedDate))).toISOString() : '',
  tickers: it?.symbol ? [fromFmpSymbol(String(it.symbol))] : fallbackTicker ? [fallbackTicker] : [],
  publisher: { name: it?.publisher || it?.site || '' },
  ...(it?.image ? { image_url: it.image } : {}),
});

async function news(q: URLSearchParams): Promise<Response> {
  const t = q.get('ticker') || q.get('ticker.any_of')?.split(',')[0] || '';
  const limit = Math.min(Number(q.get('limit')) || 10, 250);
  const gte = q.get('published_utc.gte') || q.get('published_utc.gt') || '';
  const lte = q.get('published_utc.lte') || q.get('published_utc.lt') || '';
  const range = `${gte ? `&from=${gte.slice(0, 10)}` : ''}${lte ? `&to=${lte.slice(0, 10)}` : ''}`;
  const path = t
    ? `/news/stock?symbols=${encodeURIComponent(toFmpSymbol(t))}&limit=${limit}${range}`
    : `/news/stock-latest?page=0&limit=${limit}${range}`;
  const r = await fmpJson<Raw[]>(path);
  if (!r.ok || !Array.isArray(r.data)) return json({ status: 'ERROR', error: 'fmp unavailable' }, 502);
  let results = r.data.map(it => fmpNewsToPolygon(it, t || undefined));
  // FMP filters by date only; Polygon's bounds are timestamps.
  if (gte.length > 10) results = results.filter(x => !x.published_utc || x.published_utc >= new Date(gte).toISOString());
  if (lte.length > 10) results = results.filter(x => !x.published_utc || x.published_utc <= new Date(lte).toISOString());
  if (q.get('order') === 'asc') results.reverse();
  return json({ status: 'OK', count: results.length, results });
}

/* ── short interest (FINRA) ─────────────────────────────────────────────────────── */

/** Latest FINRA short-interest records for one ticker, newest first, in Polygon's shape. */
export async function finraShortInterest(ticker: string, limit = 1): Promise<Record<string, unknown>[] | null> {
  const end = new Date(), start = new Date(end.getTime() - 100 * 86400000);
  const body = {
    limit: 12,
    compareFilters: [{ compareType: 'EQUAL', fieldName: 'symbolCode', fieldValue: ticker.toUpperCase() }],
    dateRangeFilters: [{ fieldName: 'settlementDate', startDate: start.toISOString().slice(0, 10), endDate: end.toISOString().slice(0, 10) }],
  };
  const res = await fetch(FINRA_SI, {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000),
    headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body),
  }).catch(() => null);
  if (!res?.ok) return null;
  const rows = await res.json().catch(() => null);
  if (!Array.isArray(rows)) return res.status === 204 ? [] : null;
  return rows
    .map((r: Raw) => ({
      settlement_date: String(r.settlementDate ?? ''), ticker: String(r.symbolCode ?? ticker),
      short_interest: num(r.currentShortPositionQuantity) || 0, avg_daily_volume: num(r.averageDailyVolumeQuantity) || 0,
      days_to_cover: num(r.daysToCoverQuantity) || 0,
    }))
    .sort((a, b) => b.settlement_date.localeCompare(a.settlement_date))
    .slice(0, limit);
}

/* ── router ─────────────────────────────────────────────────────────────────────── */

/** Answer a Polygon path ("/v2/aggs/…", with or without host and apiKey) from FMP / FINRA. Never throws:
    failures come back as a non-OK Response, as Polygon's did. */
export async function compatFetch(pathOrUrl: string): Promise<Response> {
  try {
    const u = new URL(pathOrUrl.replace(/^https?:\/\/api\.polygon\.io/, ''), 'https://compat.local');
    u.searchParams.delete('apiKey');
    const p = decodeURIComponent(u.pathname), q = u.searchParams;
    let m: RegExpMatchArray | null;
    if ((m = p.match(/^\/v2\/aggs\/ticker\/([^/]+)\/range\/(\d+)\/(minute|hour|day|week|month)\/([^/]+)\/([^/]+)$/))) return await aggs(m[1], +m[2], m[3], m[4], m[5], q);
    if ((m = p.match(/^\/v2\/aggs\/ticker\/([^/]+)\/prev$/))) return await prev(m[1]);
    if (p === '/v2/snapshot/locale/us/markets/stocks/tickers' && q.get('tickers')) {
      const rows = await fmpSnapshotRows(q.get('tickers')!.split(','));
      return rows ? json({ status: 'OK', count: rows.length, tickers: rows }) : json({ status: 'ERROR', error: 'fmp unavailable' }, 502);
    }
    if (p === '/v3/snapshot' && q.get('ticker.any_of')) return await indexSnapshot(q.get('ticker.any_of')!.split(','));
    if ((m = p.match(/^\/v3\/reference\/tickers\/([^/]+)$/))) {
      const d = await fmpTickerDetails(m[1]);
      return d ? json({ status: 'OK', results: d }) : json({ status: 'NOT_FOUND', message: 'Ticker not found.' }, 404);
    }
    if (p === '/v2/reference/news') return await news(q);
    if (p === '/stocks/v1/short-interest' && q.get('ticker')) {
      const rows = await finraShortInterest(q.get('ticker')!, Number(q.get('limit')) || 1);
      return rows ? json({ status: 'OK', results: rows }) : json({ status: 'ERROR', error: 'finra unavailable' }, 502);
    }
    return json({ status: 'ERROR', error: `fmpCompat: no replacement for ${p}` }, 501);
  } catch (e) {
    return json({ status: 'ERROR', error: String(e) }, 500);
  }
}

/** compatFetch → parsed JSON, or `fallback` on any failure (the scans' polygonSafe contract). */
export async function compatJson<T = Raw>(pathOrUrl: string, fallback: T): Promise<T> {
  const r = await compatFetch(pathOrUrl);
  if (!r.ok) return fallback;
  return ((await r.json().catch(() => null)) as T) ?? fallback;
}
