/* lib/chart/bdrd.ts — CTT - BDRD Full V1.4 (CTT/pinescripts/CTT_BDRD_Full.pine), ported.
 *
 * Dynamic Buy Dot / Red Dot with a multi-timeframe cluster. Pure: imports only the Pine
 * primitives in ./indicators, no I/O. scripts/bdrd.test.mts pins it.
 *
 * The rule (Pine get_signal): Stoch %K(10) smoothed by SMA(4), with Bollinger Bands (SMA 10,
 * 1.0 population stdev) drawn ON the stochastic.
 *   BD (buy)  = %K crosses OVER  the lower band  -> support level = that bar's LOW
 *   RD (sell) = %K crosses UNDER the upper band  -> resistance    = that bar's HIGH
 * (optional EMA / VWAP / volume / candle-colour filters, all off by default).
 * A BD is broken once a CLOSED bar closes below it; an RD once a closed bar closes above it.
 * Companion output (for VPCI): signal = +1 after a BD, -1 after an RD (holds), and the active
 * BD / RD levels (Pine plots nz(level, close)).
 *
 * Cluster (default equities: 2, 3, 5, 15, 45, 65 min, D, W):
 *   - higher TF than the chart: the last CLOSED bar of that TF only (Pine: security(sig[1],
 *     lookahead_on)). A still-forming higher-TF bar never shows. The event lands on the first
 *     chart bar after that TF bar closes.
 *   - lower TF: every lower-TF bar inside the chart bar is read (Pine: security_lower_tf); the
 *     level is the low/high of the LAST lower-TF bar that signalled.
 *   - the slot equal to the base TF is skipped, as in the Pine.
 *
 * Where this port cannot match TradingView exactly (read before trusting a value):
 *   1. Data depth. TradingView runs every TF over its full history; here each TF only sees what
 *      the caller passes (m1 ~1.25 sessions, m5 ~6 days, daily ~1,200 days). A TF needs
 *      periodK + smoothK + bbLen - 1 bars (23 at defaults) before it can signal, and a level
 *      set before the window began is simply not known: the W slot in TradingView can carry an
 *      RD from years ago that this port will not have. Slots that cannot be built at all are
 *      returned as unavailable (cluster row state 'n/a'), never guessed.
 *   2. Session alignment. 45 / 65 (any TF that does not divide 30) are built from REGULAR-hours
 *      bars only, anchored at 9:30 ET with the last bar cut at the close (45m: 9:30, 10:15 ...
 *      15:30 [30 min]; 65m: 9:30, 10:35 ... 14:55) — TradingView's layout with the RTH session.
 *      With extended hours ON, TradingView anchors them at 4:00 and includes pre/post bars, so
 *      the 45/65 values can differ on an ETH intraday chart. On an intraday chart 2 / 3 / 5 / 15
 *      include pre/post bars (opts.extendedHours, default true); those divide 30 so their bar
 *      edges are identical either way. On a D / W chart every intraday slot is regular hours
 *      only (see 4) — checked against TradingView's own NVDA bars, 30 Nov 2026.
 *   3. Holidays / half days follow the NYSE rules copied from lib/marketCalendar: the regular
 *      session ends at 13:00 on 3 Jul, the day after Thanksgiving and 24 Dec (the 13:00-16:00
 *      bars that day are after-hours), and full holidays are skipped when deciding whether the
 *      next higher-TF close can be known yet. Unscheduled closures are not known.
 *   4. Lower-TF intrabars are the built lower-TF bars whose OPEN falls inside the chart bar. A D /
 *      W chart uses the regular session, so its intrabars (and the lower-TF series they come
 *      from, warm-up included) are regular-hours bars only; reading pre/post bars there moved
 *      every 2-15m label on the daily chart. The label price is the high / low of the LAST
 *      intrabar that signalled inside the chart bar (Pine loop overwrites r_h / r_l). Only
 *      finished lower-TF bars are read (a still-forming aggregated bar is skipped; TradingView's
 *      realtime bar would read it and could repaint). Chart bars older than the finer data have
 *      no intrabars, so no lower-TF signal — on D / W charts the intraday slots therefore only
 *      cover the last day or so. A lower-TF bar that straddles two chart bars (45m on a 60m
 *      chart) counts for the chart bar it opened in.
 *   5. Sources are stitched: each TF bucket comes from the finest source that covers it whole
 *      (m1, then m5 / the chart's own intraday bars), so older buckets may come from m5 and
 *      recent ones from m1. Daily and weekly come from `daily` (Monday-start ET weeks, as
 *      lib/chart/feed toWeekly). If the last source bar is still forming, pass `now` so buckets
 *      ending after it are treated as unfinished.
 *   6. Higher-TF availability. A chart bar newer than the source data is marked unavailable
 *      instead of reusing a stale closed bar. D / W assume the daily feed is current through the
 *      prior session (a missing day is not detected).
 *   7. barstate.isconfirmed. The last chart bar is treated as still forming unless
 *      opts.lastBarClosed: a close through a level on it does not count as a break yet (same as
 *      TradingView realtime). The base BD/RD on that bar can still appear/disappear while it
 *      forms, exactly as in TradingView.
 *   8. A stochastic over a zero-range window (high == low for periodK bars, common in thin 1m
 *      pre-market) is na; ./indicators sma restarts after an na, which can delay the next signal
 *      compared with TradingView.
 *   9. format.mintick is unknown here: prices print to 0.01 (0.0001 under $1) unless
 *      opts.mintick is given.
 *  10. GLB (Dr Wish green line) uses the realtime value — highest high of the 52 completed weeks
 *      before the current week. On historical bars TradingView's lookahead_off shows the prior
 *      week's value until the last bar of each week.
 *  11. Drawing: colours are returned as tones ('buy' / 'sell'), label offsets in bars. Pine's
 *      plotshape dots have no hover; the `tip` on dots and history lines is added by the port.
 *      The Pine has no table — `cluster` rows summarise the per-slot arrays at the last bar.
 *      alertcondition()s are returned as events, not wired to anything.
 *  12. VWAP filter (off by default): anchored at the first bar of each ET date.
 */

import { sma, ema, atr, highest, lowest, etClock, type Bar, type Num } from './indicators';

// ---- options ----------------------------------------------------------------------------------

export type BdrdTf = number | 'D' | 'W';
export interface BdrdSlot { tf: BdrdTf; on: boolean }

export interface BdrdOptions {
  // Historical Dots
  showHistBase: boolean;      // true
  showHistMtf: boolean;       // false
  // Timeframe Selection
  lockBaseTf: boolean;        // false
  baseTf: BdrdTf;             // 15
  autoTf: boolean;            // true: slots use the equities cluster 2,3,5,15,45,65,D,W (on/off still from `slots`)
  slots: BdrdSlot[];          // 8 slots (manual TFs used when autoTf is false)
  // Stochastic
  periodK: number;            // 10
  smoothK: number;            // 4
  stochBBLen: number;         // 10
  stochBBMult: number;        // 1.0
  htfStochMult: number;       // 1.0 (scales periodK and BB length on D / W)
  /** Port-only (owner, 26 Dec 2026: "BDRD should be showing oversold / overbought"): a BD needs %K at or under this on the bar before
   *  the cross, an RD at or over 100 minus it. null = every cross, as in the Pine. The chart passes 20. */
  extreme: number | null;     // null
  // Accuracy filters
  useEmaFilter: boolean;      // false
  emaLenIntra: number;        // 21
  emaLenDaily: number;        // 50
  emaLenWeekly: number;       // 50
  useVwapFilter: boolean;     // false
  useVolFilter: boolean;      // false
  volLen: number;             // 20
  useCandleColor: boolean;    // false
  // Expiry & proximity
  useExpiry: boolean;         // false
  expiryBars: number;         // 200
  useProximity: boolean;      // true
  brokenMode: 'Mark' | 'Hide' | 'Keep'; // 'Mark'
  proxMultiple: number;       // 8 (× ATR14)
  // Price BB overlay
  showPriceBB: boolean;       // false
  priceBBLen: number;         // 10
  priceBBMult: number;        // 1.0
  // GLB
  showGreenLine: boolean;     // true
  wishLen: number;            // 52 weeks
  // Layout
  stdExt: number;             // 1 bar past the last bar
  lbOff: number;              // 6 bars (column 1, base labels)
  colSpacing: number;         // 4 bars (column 2 = lbOff + colSpacing; also BD/RD same-price stagger)
  // UI
  showMtf: boolean;           // true
  maxLvls: number;            // 2 nearest MTF levels above and below price
  groupThresh: number;        // 0.1 × ATR14 overlap grouping
  showTooltips: boolean;      // true
  // Alerts
  confMin: number;            // 2 aligned TFs for the confluence alerts
  // Port-only
  extendedHours: boolean;     // true: 2/3/5/15 cluster bars include pre/post (45/65 are always RTH)
  lastBarClosed: boolean;     // false: the last chart bar is still forming (no break on it)
  mintick: number | null;     // null: 0.01, or 0.0001 under $1
}

export const BDRD_CLUSTER: BdrdTf[] = [2, 3, 5, 15, 45, 65, 'D', 'W'];

export const BDRD_DEFAULTS: BdrdOptions = {
  showHistBase: true, showHistMtf: false,
  lockBaseTf: false, baseTf: 15, autoTf: true,
  slots: BDRD_CLUSTER.map(tf => ({ tf, on: true })),
  periodK: 10, smoothK: 4, stochBBLen: 10, stochBBMult: 1.0, htfStochMult: 1.0, extreme: null,
  useEmaFilter: false, emaLenIntra: 21, emaLenDaily: 50, emaLenWeekly: 50,
  useVwapFilter: false, useVolFilter: false, volLen: 20, useCandleColor: false,
  useExpiry: false, expiryBars: 200, useProximity: true, brokenMode: 'Mark', proxMultiple: 8,
  showPriceBB: false, priceBBLen: 10, priceBBMult: 1.0,
  showGreenLine: true, wishLen: 52,
  stdExt: 1, lbOff: 6, colSpacing: 4,
  showMtf: true, maxLvls: 2, groupThresh: 0.1, showTooltips: true,
  confMin: 2,
  extendedHours: true, lastBarClosed: false, mintick: null,
};

// ---- result types -----------------------------------------------------------------------------

export type BdrdKind = 'BD' | 'RD';
export type Tone = 'buy' | 'sell';

/** A base BD / RD dot (Pine plotshape; drawn when `visible`, i.e. showHistBase). */
export interface BdrdDot { t: number; kind: BdrdKind; price: number; aligned: string[]; tip: string; visible: boolean }

/** One chart bar on which at least one cluster slot fired (Pine draws one MTF dot per bar). */
export interface BdrdMtfDot {
  t: number; kind: BdrdKind;
  /** where to place it: the chart bar's low (BD, below bar) or high (RD, above bar) */
  price: number;
  tfs: string[]; levels: number[]; tip: string;
  visible: boolean;   // showMtf && showHistMtf
}

export interface BdrdLevel {
  scope: 'base' | 'mtf';
  tf: string;               // display name: '2', '15', '1H5', 'D', 'W' …
  kind: BdrdKind;
  price: number;
  fromT: number;            // signal bar time
  toT: number | null;       // history: the bar that broke / replaced it; active: null (runs to `extendT`)
  broken: boolean;
  active: boolean;          // true = the current level (drawn at the last bar)
  /** history: ended by a close through it ('broken') or a newer signal ('replaced') */
  endReason?: 'broken' | 'replaced';
  /** drawn on the chart under the Pine's rules (history toggles, proximity, expiry, Hide, MTF grouping/ranking) */
  visible: boolean;
  /** active only: label text ("● BD ✕", "15 • 45 BD"), label x offset in bars, line tone */
  label?: string;
  labelOffsetBars?: number;
  tone?: Tone;
  /** active MTF only: the slots merged into this label by overlap grouping (leader first) */
  group?: string[];
  ageBars?: number;
  tip: string;
}

export interface BdrdSlotSeries {
  tf: string;
  slotTf: BdrdTf;
  rel: 'same' | 'higher' | 'lower';
  /** the TF could be built from the data passed */
  built: boolean;
  /** number of bars of this TF that were built */
  depth: number;
  source: string;
  /** per chart bar: the slot's value is known on this bar */
  available: boolean[];
  /** per chart bar: aligned buy / sell (what feeds the "Aligned:" hover and confluence) */
  buy: boolean[];
  sell: boolean[];
  /** per chart bar: a NEW signal on this bar (higher TF: first bar only) */
  buyEvent: boolean[];
  sellEvent: boolean[];
  stochK: Num[];
}

export interface BdrdClusterRow {
  slot: number;             // 0..7
  tf: string;
  slotTf: BdrdTf;
  enabled: boolean;
  /** 'base' = same as the base TF (skipped, as in the Pine); 'off' = slot disabled */
  role: 'base' | 'off' | 'same' | 'higher' | 'lower';
  available: boolean;
  /** most recent event on this slot: 'BD' | 'RD' | 'none'; 'n/a' when it cannot be built */
  state: 'BD' | 'RD' | 'none' | 'n/a' | 'base' | 'off';
  /** level of the most recent event (null when none) */
  level: number | null;
  bdLevel: number | null; rdLevel: number | null;
  bdBroken: boolean; rdBroken: boolean;
  alignedBuy: boolean; alignedSell: boolean;
  stochK: Num;
  depth: number;
  tip: string;
}

export interface BdrdAlert { t: number; kind: 'BD' | 'BD_CONF' | 'RD' | 'RD_CONF'; message: string }

export interface BdrdResult {
  chartTf: string;
  baseTf: string;
  /** per-bar series, aligned to `chart` */
  series: {
    signal: number[];        // +1 last was BD, -1 last was RD, 0 before the first
    bdLevel: Num[];          // Pine plot: nz(active BD, close)
    rdLevel: Num[];          // Pine plot: nz(active RD, close)
    bd: boolean[];           // base BD fired on this bar
    rd: boolean[];
    buyAligned: number[];    // count of other TFs aligned buy on this bar
    sellAligned: number[];
    mtfBuy: boolean[];       // any cluster slot fired a BD on this bar
    mtfSell: boolean[];
    stochK: Num[];           // chart-TF smoothed %K
  };
  baseDots: BdrdDot[];
  mtfDots: BdrdMtfDot[];
  /** history lines + active levels (base and MTF). Draw those with visible = true. */
  levels: BdrdLevel[];
  glb: { price: number; fromT: number; label: string; labelOffsetBars: number; tip: string; visible: boolean } | null;
  cluster: BdrdClusterRow[];
  slots: BdrdSlotSeries[];
  alerts: BdrdAlert[];
  priceBB: { basis: Num[]; upper: Num[]; lower: Num[] } | null;
  /** latest companion values (VPCI): signal, and the Pine plots nz(level, close) */
  signal: number;
  bdLevel: number | null;
  rdLevel: number | null;
  /** the raw active levels (null when none) */
  bdActive: number | null;
  rdActive: number | null;
  /** where active lines end: last bar time + stdExt × bar duration */
  extendT: number | null;
}

export interface BdrdInput {
  chart: Bar[];
  chartTf: BdrdTf;
  m1?: Bar[];
  m5?: Bar[];
  daily?: Bar[];
  /** optional wall clock (ms): source bars ending after it count as still forming */
  now?: number;
  opts?: Partial<BdrdOptions>;
}

// ---- small helpers ----------------------------------------------------------------------------

export function tfMinutes(tf: BdrdTf): number { return tf === 'D' ? 1440 : tf === 'W' ? 10080 : tf; }

/** Pine format_tf: 65 -> "1H5", 60 -> "1H", 45 -> "45", D, W. */
export function fmtTf(tf: BdrdTf): string {
  if (tf === 'D' || tf === 'W') return tf;
  if (tf >= 60) { const h = Math.floor(tf / 60), r = tf % 60; return r === 0 ? `${h}H` : `${h}H${r}`; }
  return String(tf);
}

const dateKey = (t: number) => etClock(t).date;

/** Monday of the ET week (same rule as lib/chart/feed toWeekly). */
export function weekKey(t: number): string {
  const d = new Date(`${etClock(t).date}T12:00:00Z`);
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86400000).toISOString().slice(0, 10);
}

const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

// NYSE calendar: the same rules as lib/marketCalendar (copied, so this file stays pure on
// ./indicators). Full closures and the 13:00 early closes (3 Jul, day after Thanksgiving, 24 Dec).
const pad2 = (n: number) => String(n).padStart(2, '0');
function nthWeekday(y: number, m: number, dow: number, nth: number): string {
  const first = new Date(Date.UTC(y, m - 1, 1, 12)).getUTCDay();
  return `${y}-${pad2(m)}-${pad2(1 + ((dow - first + 7) % 7) + (nth - 1) * 7)}`;
}
function lastWeekday(y: number, m: number, dow: number): string {
  const last = new Date(Date.UTC(y, m, 0, 12)).getUTCDate();
  const lastDow = new Date(Date.UTC(y, m - 1, last, 12)).getUTCDay();
  return `${y}-${pad2(m)}-${pad2(last - ((lastDow - dow + 7) % 7))}`;
}
function observedDay(date: string): string { const d = weekdayOf(date); return d === 6 ? addDays(date, -1) : d === 0 ? addDays(date, 1) : date; }
function easter(y: number): string {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  return `${y}-${pad2(Math.floor((h + l - 7 * m + 114) / 31))}-${pad2(((h + l - 7 * m + 114) % 31) + 1)}`;
}
const calCache = new Map<number, { holidays: Set<string>; early: Set<string> }>();
function calendar(y: number) {
  let c = calCache.get(y);
  if (c) return c;
  const holidays = new Set([
    observedDay(`${y}-01-01`), nthWeekday(y, 1, 1, 3), nthWeekday(y, 2, 1, 3), addDays(easter(y), -2),
    lastWeekday(y, 5, 1), observedDay(`${y}-06-19`), observedDay(`${y}-07-04`), nthWeekday(y, 9, 1, 1),
    nthWeekday(y, 11, 4, 4), observedDay(`${y}-12-25`),
  ]);
  const early = new Set<string>();
  for (const d of [`${y}-07-03`, addDays(nthWeekday(y, 11, 4, 4), 1), `${y}-12-24`]) {
    const w = weekdayOf(d);
    if (!holidays.has(d) && w >= 1 && w <= 5) early.add(d);
  }
  c = { holidays, early };
  calCache.set(y, c);
  return c;
}
const isTradingDate = (date: string) => { const w = weekdayOf(date); return w >= 1 && w <= 5 && !calendar(+date.slice(0, 4)).holidays.has(date); };
/** Regular-session close (ET minutes) for a date: 13:00 on early-close days, else 16:00. */
export const rthCloseMins = (date: string) => (calendar(+date.slice(0, 4)).early.has(date) ? 780 : 960);

/** UTC ms of an ET wall-clock minute. */
function etMs(date: string, mins: number): number {
  const [y, m, d] = date.split('-').map(Number);
  for (const off of [4, 5]) {
    const g = Date.UTC(y, m - 1, d) + mins * 60000 + off * 3600000;
    const c = etClock(g);
    if (c.date === date && c.mins === mins) return g;
  }
  return Date.UTC(y, m - 1, d) + mins * 60000 + 5 * 3600000;
}

/** Pine ta.stdev (biased / population), na until a full window. */
function stdev(src: Num[], len: number): Num[] {
  const avg = sma(src, len);
  return src.map((_, i) => {
    const m = avg[i];
    if (m == null) return null;
    let s = 0;
    for (let j = i - len + 1; j <= i; j++) { const d = (src[j] as number) - m; s += d * d; }
    return Math.sqrt(s / len);
  });
}

/** Pine ta.vwap (hlc3), restarting at each ET date. */
function vwapSeries(bars: Bar[]): Num[] {
  let key = '', pv = 0, vv = 0;
  return bars.map(b => {
    const k = dateKey(b.t);
    if (k !== key) { key = k; pv = 0; vv = 0; }
    pv += ((b.h + b.l + b.c) / 3) * b.v; vv += b.v;
    return vv > 0 ? pv / vv : null;
  });
}

// ---- the core signal (Pine get_signal) --------------------------------------------------------

export interface SignalSeries { buy: boolean[]; sell: boolean[]; k: Num[]; upper: Num[]; lower: Num[] }

/** BD / RD on one series of bars of timeframe `tf` (the TF only matters for the D/W context:
 *  HTF stoch multiplier, EMA length, VWAP filter off). */
export function bdrdSignals(bars: Bar[], tf: BdrdTf, opts: Partial<BdrdOptions> = {}): SignalSeries {
  const o = { ...BDRD_DEFAULTS, ...opts };
  const isD = tf === 'D', isW = tf === 'W', htf = isD || isW;
  const K = htf ? Math.round(o.periodK * o.htfStochMult) : o.periodK;
  const bbLen = htf ? Math.round(o.stochBBLen * o.htfStochMult) : o.stochBBLen;
  const hh = highest(bars.map(b => b.h), K), ll = lowest(bars.map(b => b.l), K);
  const raw: Num[] = bars.map((b, i) => {
    const H = hh[i], L = ll[i];
    if (H == null || L == null || H - L === 0) return null;   // Pine: x / 0 is na
    return (100 * (b.c - L)) / (H - L);
  });
  const k = sma(raw, o.smoothK);
  const basis = sma(k, bbLen), dev = stdev(k, bbLen);
  const upper: Num[] = basis.map((b, i) => (b == null || dev[i] == null ? null : b + o.stochBBMult * (dev[i] as number)));
  const lower: Num[] = basis.map((b, i) => (b == null || dev[i] == null ? null : b - o.stochBBMult * (dev[i] as number)));
  const closes = bars.map(b => b.c);
  const emaS = o.useEmaFilter ? ema(closes, isW ? o.emaLenWeekly : isD ? o.emaLenDaily : o.emaLenIntra) : null;
  const vw = o.useVwapFilter && !htf ? vwapSeries(bars) : null;
  const volS = o.useVolFilter ? sma(bars.map(b => b.v), o.volLen) : null;
  const buy: boolean[] = [], sell: boolean[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], c = b.c;
    const k0 = k[i], k1 = i > 0 ? k[i - 1] : null;
    const lo0 = lower[i], lo1 = i > 0 ? lower[i - 1] : null;
    const up0 = upper[i], up1 = i > 0 ? upper[i - 1] : null;
    const crossUp = k0 != null && k1 != null && lo0 != null && lo1 != null && k0 > lo0 && k1 <= lo1 && (o.extreme == null || k1 <= o.extreme);
    const crossDn = k0 != null && k1 != null && up0 != null && up1 != null && k0 < up0 && k1 >= up1 && (o.extreme == null || k1 >= 100 - o.extreme);
    const e = emaS ? emaS[i] : null, v = vw ? vw[i] : null, vs = volS ? volS[i] : null;
    const buyTrend = !emaS || (e != null && c > e), sellTrend = !emaS || (e != null && c < e);
    const buyVwap = !vw || (v != null && c > v), sellVwap = !vw || (v != null && c < v);
    const volOk = !volS || (vs != null && b.v > vs);
    const buyCandle = !o.useCandleColor || c > b.o, sellCandle = !o.useCandleColor || c < b.o;
    buy.push(crossUp && buyTrend && buyVwap && volOk && buyCandle);
    sell.push(crossDn && sellTrend && sellVwap && volOk && sellCandle);
  }
  return { buy, sell, k, upper, lower };
}

// ---- building timeframes ----------------------------------------------------------------------

/** A built bar of some timeframe. `end` = close time (ms) for intraday; `key` = ET date / week
 *  Monday for D / W ('' for intraday). */
export interface TfBar extends Bar { end: number; key: string }

const RTH_OPEN = 570, EXT_OPEN = 240, EXT_CLOSE = 1200;

/** The bucket of a `tf`-minute bar that a bar opening at `t` belongs to, or null when that time is
 *  outside the TF's session. RTH grid anchored at 9:30, cut at 16:00; with `extOk` (TF divides 30)
 *  4:00-20:00 on the same grid. */
function bucketOf(t: number, tf: number, extOk: boolean): { start: number; end: number } | null {
  const { date, mins } = etClock(t);
  const close = rthCloseMins(date);
  let s: number, e: number;
  if (mins >= RTH_OPEN && mins < close) { s = RTH_OPEN + Math.floor((mins - RTH_OPEN) / tf) * tf; e = Math.min(s + tf, close); }
  else if (extOk && mins >= EXT_OPEN && mins < EXT_CLOSE) { s = Math.floor(mins / tf) * tf; e = Math.min(s + tf, EXT_CLOSE); }
  else return null;
  const start = t - (((t % 60000) + 60000) % 60000) - (mins - s) * 60000;
  return { start, end: start + (e - s) * 60000 };
}

/** The earliest close time of a `tf` bar that is still unknown when data runs to `x`. */
function nextCloseAfter(x: number, tf: number, extOk: boolean): number {
  const c = etClock(x);
  const b = bucketOf(x, tf, extOk);
  if (b && isTradingDate(c.date)) return b.end;
  const open = extOk ? EXT_OPEN : RTH_OPEN;
  let date = c.date;
  for (let k = 0; k < 15; k++) {
    if (isTradingDate(date) && (k > 0 || c.mins < open)) {
      const bb = bucketOf(etMs(date, open), tf, extOk);
      return bb ? bb.end : Infinity;
    }
    date = addDays(date, 1);
  }
  return Infinity;
}

/** Fold `srcMin`-minute bars into session-anchored `tf`-minute bars. Only FINISHED bars are
 *  returned: the source must cover the whole bucket (from its open to its close, and not past
 *  `now`). 45 / 65 (TFs that do not divide 30) use regular hours only. */
export function aggregateIntraday(src: Bar[], srcMin: number, tf: number, o: { extendedHours?: boolean; now?: number } = {}): TfBar[] {
  if (!src.length || tf % srcMin !== 0 || RTH_OPEN % srcMin !== 0) return [];
  const extOk = (o.extendedHours ?? true) && 30 % tf === 0;
  const srcStart = src[0].t;
  const srcEnd = Math.min(src[src.length - 1].t + srcMin * 60000, o.now ?? Infinity);
  const out: TfBar[] = [];
  let cur: TfBar | null = null;
  for (const b of src) {
    const bk = bucketOf(b.t, tf, extOk);
    if (!bk) continue;
    if (cur && cur.t === bk.start) {
      cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c; cur.v += b.v;
    } else {
      if (cur) out.push(cur);
      cur = { t: bk.start, end: bk.end, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, key: '' };
    }
  }
  if (cur) out.push(cur);
  return out.filter(x => x.t >= srcStart && x.end <= srcEnd);
}

/** Daily bars folded into Monday-start ET weeks (key = Monday). */
export function weeklyFromDaily(daily: Bar[]): TfBar[] {
  const out: TfBar[] = [];
  for (const b of daily) {
    const key = weekKey(b.t);
    const last = out[out.length - 1];
    if (last && last.key === key) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v; }
    else out.push({ t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v, end: NaN, key });
  }
  return out;
}

interface Src { min: number; bars: Bar[]; name: string }
interface Built { bars: TfBar[]; kind: 'intraday' | 'D' | 'W'; coverStart: number; coverEnd: number; extOk: boolean; source: string }

function buildTf(tf: BdrdTf, sources: Src[], daily: Bar[] | null, extendedHours: boolean, now?: number): Built | null {
  if (tf === 'D' || tf === 'W') {
    if (!daily || !daily.length) return null;
    const bars = tf === 'D' ? daily.map(b => ({ ...b, end: NaN, key: dateKey(b.t) })) : weeklyFromDaily(daily);
    return { bars, kind: tf, coverStart: daily[0].t, coverEnd: Infinity, extOk: false, source: 'daily' };
  }
  const cands = sources.filter(s => s.bars.length && tf % s.min === 0 && RTH_OPEN % s.min === 0).sort((a, b) => a.min - b.min);
  if (!cands.length) return null;
  const extOk = extendedHours && 30 % tf === 0;
  const byStart = new Map<number, TfBar>();
  const used: string[] = [];
  for (const s of cands) {          // finest first: a bucket comes from the finest source that has it whole
    let n = 0;
    for (const b of aggregateIntraday(s.bars, s.min, tf, { extendedHours, now })) {
      if (!byStart.has(b.t)) { byStart.set(b.t, b); n++; }
    }
    if (n) used.push(s.name);
  }
  const bars = [...byStart.values()].sort((a, b) => a.t - b.t);
  if (!bars.length) return null;
  const coverStart = Math.min(...cands.map(s => s.bars[0].t));
  const coverEnd = Math.min(Math.max(...cands.map(s => s.bars[s.bars.length - 1].t + s.min * 60000)), now ?? Infinity);
  return { bars, kind: 'intraday', coverStart, coverEnd, extOk, source: used.join('+') };
}

// ---- request_tf -------------------------------------------------------------------------------

interface Ctx {
  chart: Bar[]; chartTf: BdrdTf; chartMin: number; native: SignalSeries;
  sources: Src[]; daily: Bar[] | null; o: BdrdOptions; now?: number;
}

function requestTf(ctx: Ctx, tf: BdrdTf): BdrdSlotSeries {
  const { chart, o } = ctx;
  const n = chart.length;
  const tm = tfMinutes(tf);
  const rel: BdrdSlotSeries['rel'] = tm > ctx.chartMin ? 'higher' : tm < ctx.chartMin ? 'lower' : 'same';
  const s: BdrdSlotSeries & { rh: Num[]; rl: Num[] } = {
    tf: fmtTf(tf), slotTf: tf, rel, built: false, depth: 0, source: '',
    available: new Array(n).fill(false), buy: new Array(n).fill(false), sell: new Array(n).fill(false),
    buyEvent: new Array(n).fill(false), sellEvent: new Array(n).fill(false),
    stochK: new Array(n).fill(null), rh: new Array(n).fill(null), rl: new Array(n).fill(null),
  };
  if (rel === 'same') {
    for (let i = 0; i < n; i++) {
      s.available[i] = true;
      s.buy[i] = s.buyEvent[i] = ctx.native.buy[i];
      s.sell[i] = s.sellEvent[i] = ctx.native.sell[i];
      s.rh[i] = chart[i].h; s.rl[i] = chart[i].l; s.stochK[i] = ctx.native.k[i];
    }
    return { ...s, built: true, depth: n, source: 'chart' };
  }
  // A D / W chart runs on the regular session, so TradingView's intrabars for it are regular-hours
  // bars only (pre/post excluded from both the lower-TF series and the reads).
  const ext = o.extendedHours && ctx.chartTf !== 'D' && ctx.chartTf !== 'W';
  const built = buildTf(tf, ctx.sources, ctx.daily, ext, ctx.now);
  if (!built || !built.bars.length || n === 0) return s;
  s.built = true; s.depth = built.bars.length; s.source = built.source;
  const B = built.bars;
  const sig = bdrdSignals(B, tf, o);
  const set = (i: number, j: number) => {
    s.available[i] = true;
    s.buy[i] = sig.buy[j]; s.sell[i] = sig.sell[j];
    s.rh[i] = B[j].h; s.rl[i] = B[j].l; s.stochK[i] = sig.k[j];
  };

  if (rel === 'higher') {
    // Last CLOSED bar of the higher TF only (Pine: security(sig[1], lookahead_on)).
    let j = -1;
    if (built.kind === 'intraday') {
      const limit = nextCloseAfter(built.coverEnd, tm, built.extOk);
      for (let i = 0; i < n; i++) {
        const t = chart[i].t;
        while (j + 1 < B.length && B[j + 1].end <= t) j++;
        if (j >= 0 && t < limit) set(i, j);
      }
    } else {
      const keyOf = built.kind === 'D' ? dateKey : weekKey;
      for (let i = 0; i < n; i++) {
        const key = keyOf(chart[i].t);
        while (j + 1 < B.length && B[j + 1].key < key) j++;
        if (j >= 0) set(i, j);
      }
    }
    // Higher-TF values hold for the whole period: only the first chart bar is a new signal.
    for (let i = 0; i < n; i++) {
      s.buyEvent[i] = s.buy[i] && !(i > 0 && s.buy[i - 1]);
      s.sellEvent[i] = s.sell[i] && !(i > 0 && s.sell[i - 1]);
    }
    return s;
  }

  // Lower TF: read every finished lower-TF bar inside each chart bar (Pine security_lower_tf).
  const owner = new Array<number>(B.length).fill(-1);
  if (ctx.chartTf === 'D' || ctx.chartTf === 'W') {
    const keyOf = ctx.chartTf === 'D' ? dateKey : weekKey;
    const idx = new Map<string, number>();
    chart.forEach((b, i) => idx.set(keyOf(b.t), i));
    B.forEach((b, j) => { owner[j] = idx.get(keyOf(b.t)) ?? -1; });
  } else {
    const ms = ctx.chartMin * 60000;
    let i = -1;
    for (let j = 0; j < B.length; j++) {
      const t = B[j].t;
      while (i + 1 < n && chart[i + 1].t <= t) i++;
      if (i < 0) continue;
      const bound = Math.min(chart[i].t + ms, i + 1 < n ? chart[i + 1].t : Infinity);
      if (t < bound) owner[j] = i;
    }
  }
  const seen = new Array<boolean>(n).fill(false);
  for (let j = 0; j < B.length; j++) {
    const i = owner[j];
    if (i < 0) continue;
    seen[i] = true;
    if (sig.buy[j]) { s.buy[i] = true; s.rl[i] = B[j].l; }
    if (sig.sell[j]) { s.sell[i] = true; s.rh[i] = B[j].h; }
    s.stochK[i] = sig.k[j];
  }
  for (let i = 0; i < n; i++) {
    const t = chart[i].t;
    s.available[i] = seen[i] || (built.kind === 'intraday' && t >= built.coverStart && t < built.coverEnd);
    s.buyEvent[i] = s.buy[i];
    s.sellEvent[i] = s.sell[i];
  }
  return s;
}

// ---- formatting -------------------------------------------------------------------------------

function priceFmt(o: BdrdOptions) {
  return (x: number) => {
    const tick = o.mintick ?? (Math.abs(x) >= 1 ? 0.01 : 0.0001);
    const dec = Math.max(0, Math.round(-Math.log10(tick)));
    return (Math.round(x / tick) * tick).toFixed(dec);
  };
}

/** Pine str.tostring(x, "#.##"). */
const hash2 = (x: number) => String(Math.round(x * 100) / 100);

// ---- main -------------------------------------------------------------------------------------

interface LvlState { lvl: number | null; t: number; bar: number; tip: string; broken: boolean; done: boolean }
const freshLvl = (): LvlState => ({ lvl: null, t: 0, bar: 0, tip: '', broken: false, done: true });

/** CTT - BDRD Full V1.4 over a chart. See the header for what cannot match TradingView. */
export function bdrd(input: BdrdInput): BdrdResult {
  const o: BdrdOptions = { ...BDRD_DEFAULTS, ...(input.opts ?? {}) };
  const chart = input.chart ?? [];
  const n = chart.length;
  const chartTf = input.chartTf;
  const chartMin = tfMinutes(chartTf);
  const fmt = priceFmt(o);
  const chartIntraday = chartTf !== 'D' && chartTf !== 'W';

  // Sources for the cluster: m1, m5, and the chart's own intraday bars.
  const sources: Src[] = [];
  if (input.m1?.length) sources.push({ min: 1, bars: input.m1, name: 'm1' });
  if (input.m5?.length) sources.push({ min: 5, bars: input.m5, name: 'm5' });
  // The chart goes last: at equal resolution m1/m5 win a bucket, the chart fills older history.
  if (chartIntraday && n) sources.push({ min: chartMin, bars: chart, name: 'chart' });
  const daily = input.daily?.length ? input.daily : chartTf === 'D' && n ? chart : null;

  const native = bdrdSignals(chart, chartTf, o);
  const ctx: Ctx = { chart, chartTf, chartMin, native, sources, daily, o, now: input.now };

  // Slots (Pine: tfN_eval = auto ? cluster : manual; tf_enabled from the slot toggles either way).
  const slotDefs: BdrdSlot[] = Array.from({ length: 8 }, (_, i) => {
    const manual = o.slots[i] ?? { tf: BDRD_CLUSTER[i], on: true };
    return { tf: o.autoTf ? BDRD_CLUSTER[i] : manual.tf, on: manual.on };
  });
  const names = slotDefs.map(s => fmtTf(s.tf));
  const baseTf: BdrdTf = o.lockBaseTf ? o.baseTf : chartTf;
  const baseName = fmtTf(baseTf);
  const slotSeries = slotDefs.map(s => requestTf(ctx, s.tf));
  const counted = slotDefs.map((s, i) => s.on && names[i] !== baseName);
  const baseSeries = tfMinutes(baseTf) === chartMin ? null : requestTf(ctx, baseTf) as BdrdSlotSeries & { rh: Num[]; rl: Num[] };

  const series: BdrdResult['series'] = {
    signal: [], bdLevel: [], rdLevel: [], bd: [], rd: [], buyAligned: [], sellAligned: [],
    mtfBuy: [], mtfSell: [], stochK: native.k.slice(),
  };
  const baseDots: BdrdDot[] = [];
  const mtfDots: BdrdMtfDot[] = [];
  const levels: BdrdLevel[] = [];
  const alerts: BdrdAlert[] = [];
  const histMtf = o.showMtf && o.showHistMtf;

  const bd = freshLvl(), rd = freshLvl();
  const mb = slotDefs.map(freshLvl), ms = slotDefs.map(freshLvl);
  const lastEvt: (BdrdKind | null)[] = new Array(8).fill(null);
  let signal = 0;

  const histLine = (scope: 'base' | 'mtf', tf: string, kind: BdrdKind, st: LvlState, toT: number, broken: boolean, visible: boolean) => {
    levels.push({
      scope, tf, kind, price: st.lvl as number, fromT: st.t, toT, broken, active: false, visible,
      endReason: broken ? 'broken' : 'replaced',
      tip: `${scope === 'base' ? 'Base' : tf} ${kind} ${fmt(st.lvl as number)} · ${broken ? 'broken (closed through)' : `replaced by a newer ${kind}`}`,
    });
  };

  for (let i = 0; i < n; i++) {
    const b = chart[i];
    const confirmed = i < n - 1 || o.lastBarClosed;
    // Base signal (native when base TF = chart TF).
    const bBuy = baseSeries ? baseSeries.buyEvent[i] : native.buy[i];
    const bSell = baseSeries ? baseSeries.sellEvent[i] : native.sell[i];
    const bHigh = baseSeries ? baseSeries.rh[i] : b.h;
    const bLow = baseSeries ? baseSeries.rl[i] : b.l;

    // get_conf: other enabled TFs aligned on this bar.
    const buyTfs: string[] = [], sellTfs: string[] = [];
    for (let k = 0; k < 8; k++) {
      if (!counted[k]) continue;
      if (slotSeries[k].buy[i]) buyTfs.push(names[k]);
      if (slotSeries[k].sell[i]) sellTfs.push(names[k]);
    }
    const buyTxt = buyTfs.length ? `Aligned: ${buyTfs.join(', ')}` : 'No extra alignment';
    const sellTxt = sellTfs.length ? `Aligned: ${sellTfs.join(', ')}` : 'No extra alignment';

    // Base BD: break check on closed bars, then a new signal replaces the level.
    if (bd.lvl != null && !bd.broken && confirmed && i > bd.bar && b.c < bd.lvl) {
      bd.broken = true;
      if (!bd.done) { histLine('base', baseName, 'BD', bd, b.t, true, o.showHistBase); bd.done = true; }
    }
    if (bBuy && bLow != null) {
      if (bd.lvl != null && !bd.done) histLine('base', baseName, 'BD', bd, b.t, false, o.showHistBase);
      Object.assign(bd, { lvl: bLow, t: b.t, bar: i, tip: buyTxt, broken: false, done: false });
      baseDots.push({ t: b.t, kind: 'BD', price: bLow, aligned: buyTfs, visible: o.showHistBase, tip: `Buy Dot (BD) · ${baseName} support ${fmt(bLow)}\n${buyTxt}` });
    }
    // Base RD.
    if (rd.lvl != null && !rd.broken && confirmed && i > rd.bar && b.c > rd.lvl) {
      rd.broken = true;
      if (!rd.done) { histLine('base', baseName, 'RD', rd, b.t, true, o.showHistBase); rd.done = true; }
    }
    if (bSell && bHigh != null) {
      if (rd.lvl != null && !rd.done) histLine('base', baseName, 'RD', rd, b.t, false, o.showHistBase);
      Object.assign(rd, { lvl: bHigh, t: b.t, bar: i, tip: sellTxt, broken: false, done: false });
      baseDots.push({ t: b.t, kind: 'RD', price: bHigh, aligned: sellTfs, visible: o.showHistBase, tip: `Red Dot (RD) · ${baseName} resistance ${fmt(bHigh)}\n${sellTxt}` });
    }

    // MTF slots.
    const firedB: string[] = [], firedS: string[] = [], lvB: number[] = [], lvS: number[] = [];
    for (let k = 0; k < 8; k++) {
      if (!counted[k]) continue;
      const ss = slotSeries[k] as BdrdSlotSeries & { rh: Num[]; rl: Num[] };
      const sb = mb[k], sl = ms[k];
      if (sb.lvl != null && !sb.broken && confirmed && i > sb.bar && b.c < sb.lvl) {
        sb.broken = true;
        if (!sb.done) { histLine('mtf', names[k], 'BD', sb, b.t, true, histMtf); sb.done = true; }
      }
      if (sl.lvl != null && !sl.broken && confirmed && i > sl.bar && b.c > sl.lvl) {
        sl.broken = true;
        if (!sl.done) { histLine('mtf', names[k], 'RD', sl, b.t, true, histMtf); sl.done = true; }
      }
      const lowK = ss.rl[i], highK = ss.rh[i];
      if (ss.buyEvent[i] && lowK != null) {
        if (sb.lvl != null && !sb.done) histLine('mtf', names[k], 'BD', sb, b.t, false, histMtf);
        Object.assign(sb, { lvl: lowK, t: b.t, bar: i, broken: false, done: false });
        firedB.push(names[k]); lvB.push(lowK); lastEvt[k] = 'BD';
      }
      if (ss.sellEvent[i] && highK != null) {
        if (sl.lvl != null && !sl.done) histLine('mtf', names[k], 'RD', sl, b.t, false, histMtf);
        Object.assign(sl, { lvl: highK, t: b.t, bar: i, broken: false, done: false });
        firedS.push(names[k]); lvS.push(highK); lastEvt[k] = 'RD';
      }
    }
    if (firedB.length) mtfDots.push({ t: b.t, kind: 'BD', price: b.l, tfs: firedB, levels: lvB, visible: histMtf, tip: `MTF BD: ${firedB.map((x, j) => `${x} ${fmt(lvB[j])}`).join(', ')}` });
    if (firedS.length) mtfDots.push({ t: b.t, kind: 'RD', price: b.h, tfs: firedS, levels: lvS, visible: histMtf, tip: `MTF RD: ${firedS.map((x, j) => `${x} ${fmt(lvS[j])}`).join(', ')}` });

    // Companion link + alerts.
    if (bBuy) signal = 1;
    if (bSell) signal = -1;
    series.signal.push(signal);
    series.bdLevel.push(bd.lvl ?? b.c);
    series.rdLevel.push(rd.lvl ?? b.c);
    series.bd.push(bBuy);
    series.rd.push(bSell);
    series.buyAligned.push(buyTfs.length);
    series.sellAligned.push(sellTfs.length);
    series.mtfBuy.push(firedB.length > 0);
    series.mtfSell.push(firedS.length > 0);
    if (bBuy) {
      alerts.push({ t: b.t, kind: 'BD', message: `BD (Buy) triggered — Low: ${fmt(b.l)}, Close: ${fmt(b.c)}` });
      if (buyTfs.length >= o.confMin) alerts.push({ t: b.t, kind: 'BD_CONF', message: `BD (Buy) with multi-timeframe confluence — Low: ${fmt(b.l)}, Close: ${fmt(b.c)}` });
    }
    if (bSell) {
      alerts.push({ t: b.t, kind: 'RD', message: `RD (Sell) triggered — High: ${fmt(b.h)}, Close: ${fmt(b.c)}` });
      if (sellTfs.length >= o.confMin) alerts.push({ t: b.t, kind: 'RD_CONF', message: `RD (Sell) with multi-timeframe confluence — High: ${fmt(b.h)}, Close: ${fmt(b.c)}` });
    }
  }

  // ---- GLB (weekly 52-week high of completed weeks) ----
  let glb: BdrdResult['glb'] = null;
  if (o.showGreenLine && daily && n) {
    const weeks = weeklyFromDaily(daily);
    let act: number | null = null, actT = 0, j = 0;
    for (let i = 0; i < n; i++) {
      const wk = weekKey(chart[i].t);
      while (j < weeks.length && weeks[j].key < wk) j++;      // j = completed weeks before this bar's week
      if (j < o.wishLen) continue;
      let hi = -Infinity;
      for (let w = j - o.wishLen; w < j; w++) hi = Math.max(hi, weeks[w].h);
      if (act == null || hi !== act) { act = hi; actT = chart[i].t; }
    }
    if (act != null) glb = { price: act, fromT: actT, label: '● GLB', labelOffsetBars: o.lbOff, tip: o.showTooltips ? 'GLB Weekly Breakout' : '', visible: true };
  }

  // ---- last-bar drawing engine ----
  let extendT: number | null = null;
  const cluster: BdrdClusterRow[] = [];
  if (n) {
    const last = n - 1, close = chart[last].c;
    const a14 = atr(chart, 14)[last];
    const proxThresh = a14 != null ? a14 * o.groupThresh : close * 0.0005;
    const proxMax = o.useProximity ? (a14 != null ? a14 * o.proxMultiple : close * 0.05) : 1e10;
    const tooFar = (l: number) => o.useProximity && Math.abs(l - close) > proxMax;
    const expired = (bar: number) => o.useExpiry && last - bar > o.expiryBars;
    const hide = o.brokenMode === 'Hide', mark = o.brokenMode === 'Mark';
    const lvlInfo = (l: number, bar: number, broken: boolean) => {
      const dist = ((l - close) / close) * 100;
      return `${fmt(l)} · ${last - bar} bars old · ${hash2(Math.abs(dist))}${dist >= 0 ? '% above price' : '% below price'}${broken ? ' · broken (closed through)' : ''}`;
    };
    let barMs = 0;
    for (let i = 1; i < n; i++) { const d = chart[i].t - chart[i - 1].t; if (d > 0 && (barMs === 0 || d < barMs)) barMs = d; }
    extendT = chart[last].t + o.stdExt * Math.max(barMs, 1);
    if (glb && tooFar(glb.price)) glb.visible = false;

    const bdActive = bd.lvl != null && !expired(bd.bar) && !tooFar(bd.lvl) && !(hide && bd.broken);
    const rdActive = rd.lvl != null && !expired(rd.bar) && !tooFar(rd.lvl) && !(hide && rd.broken);
    const overlap = bdActive && rdActive && Math.abs((bd.lvl as number) - (rd.lvl as number)) <= proxThresh;
    if (bd.lvl != null) {
      levels.push({
        scope: 'base', tf: baseName, kind: 'BD', price: bd.lvl, fromT: bd.t, toT: null, broken: bd.broken, active: true, visible: bdActive,
        label: `● BD${mark && bd.broken ? ' ✕' : ''}`, labelOffsetBars: o.lbOff, tone: close >= bd.lvl ? 'buy' : 'sell', ageBars: last - bd.bar,
        tip: o.showTooltips ? `Base Support (BD)\n${lvlInfo(bd.lvl, bd.bar, bd.broken)}\n${bd.tip}` : '',
      });
    }
    if (rd.lvl != null) {
      levels.push({
        scope: 'base', tf: baseName, kind: 'RD', price: rd.lvl, fromT: rd.t, toT: null, broken: rd.broken, active: true, visible: rdActive,
        label: `● RD${mark && rd.broken ? ' ✕' : ''}`, labelOffsetBars: o.lbOff + (overlap ? o.colSpacing : 0), tone: close <= rd.lvl ? 'sell' : 'buy', ageBars: last - rd.bar,
        tip: o.showTooltips ? `Base Resistance (RD)\n${lvlInfo(rd.lvl, rd.bar, rd.broken)}\n${rd.tip}` : '',
      });
    }

    // Pass 1: proximity grouping.
    const forGroup = (st: LvlState[]) => st.map(x => (x.lvl != null && !expired(x.bar) && !tooFar(x.lvl) && !(hide && x.broken) ? x.lvl : null));
    const mbG = forGroup(mb), msG = forGroup(ms);
    const group = (lv: (number | null)[]) => {
      const out: (number | null)[] = new Array(8).fill(null);
      const members: string[][] = Array.from({ length: 8 }, () => []);
      for (let i = 0; i < 8; i++) {
        const l = lv[i];
        if (l == null) continue;
        let first = true;
        for (let j = 0; j < i; j++) if (lv[j] != null && Math.abs(l - (lv[j] as number)) <= proxThresh) { first = false; break; }
        if (!first) continue;
        for (let j = i; j < 8; j++) if (lv[j] != null && Math.abs((lv[j] as number) - l) <= proxThresh) members[i].push(names[j]);
        out[i] = l;
      }
      return { lv: out, members };
    };
    const gB = group(mbG), gS = group(msG);
    // Pass 2: show only the nearest maxLvls levels above and below price.
    const rank = (l: number, selfB: number, selfS: number) => {
      const above = l >= close;
      let r = 0;
      for (let j = 0; j < 8; j++) {
        for (const [arr, self] of [[gB.lv, selfB], [gS.lv, selfS]] as const) {
          const x = arr[j];
          if (x == null || j === self) continue;
          if (above && x >= close && x < l) r++;
          if (!above && x < close && x > l) r++;
        }
      }
      return r;
    };
    for (let k = 0; k < 8; k++) {
      if (!counted[k]) continue;
      for (const kind of ['BD', 'RD'] as const) {
        const st = kind === 'BD' ? mb[k] : ms[k];
        if (st.lvl == null) continue;
        const g = kind === 'BD' ? gB : gS;
        const leader = g.lv[k] != null;
        const vis = leader && o.showMtf && rank(g.lv[k] as number, kind === 'BD' ? k : -1, kind === 'RD' ? k : -1) < o.maxLvls;
        const raw = g.members[k].join(' • ');
        let stag = 0;
        if (kind === 'RD' && leader) for (let j = 0; j < 8; j++) { const cb = mbG[j]; if (cb != null && Math.abs(st.lvl - cb) <= proxThresh) { stag = o.colSpacing; break; } }
        const tone: Tone = kind === 'BD' ? (close >= st.lvl ? 'buy' : 'sell') : (close <= st.lvl ? 'sell' : 'buy');
        levels.push({
          scope: 'mtf', tf: names[k], kind, price: st.lvl, fromT: st.t, toT: null, broken: st.broken, active: true, visible: vis,
          label: leader ? `${raw} ${kind}${mark && st.broken ? ' ✕' : ''}` : '', labelOffsetBars: o.lbOff + o.colSpacing + stag, tone,
          group: leader ? g.members[k] : undefined, ageBars: last - st.bar,
          tip: o.showTooltips ? `${kind === 'BD' ? 'Support' : 'Resistance'} from ${leader ? raw : names[k]} ${kind}\n${lvlInfo(st.lvl, st.bar, st.broken)}` : '',
        });
      }
    }
  }

  // ---- cluster rows (no table in the Pine: a summary of the per-slot state at the last bar) ----
  const last = n - 1;
  for (let k = 0; k < 8; k++) {
    const ss = slotSeries[k];
    const isBase = names[k] === baseName;
    const role: BdrdClusterRow['role'] = isBase ? 'base' : !slotDefs[k].on ? 'off' : ss.rel;
    const available = n > 0 && ss.available[last];
    const ev = lastEvt[k];
    const state: BdrdClusterRow['state'] = isBase ? 'base' : !slotDefs[k].on ? 'off' : !ss.built ? 'n/a' : ev ?? 'none';
    const bdL = counted[k] ? mb[k].lvl : null, rdL = counted[k] ? ms[k].lvl : null;
    const level = ev === 'BD' ? bdL : ev === 'RD' ? rdL : null;
    const parts: string[] = [];
    if (state === 'base') parts.push('base timeframe (shown as the main BD/RD)');
    else if (state === 'off') parts.push('slot off');
    else if (state === 'n/a') parts.push('not enough data to build this timeframe');
    else {
      if (bdL != null) parts.push(`BD ${fmt(bdL)}, ${last - mb[k].bar} bars ago${mb[k].broken ? ' (broken)' : ''}`);
      if (rdL != null) parts.push(`RD ${fmt(rdL)}, ${last - ms[k].bar} bars ago${ms[k].broken ? ' (broken)' : ''}`);
      if (!parts.length) parts.push(`no signal in the ${ss.depth} ${names[k]} bars available`);
      if (!available) parts.push('no data for the latest bar');
      else if (ss.buy[last]) parts.push('aligned buy now');
      else if (ss.sell[last]) parts.push('aligned sell now');
    }
    cluster.push({
      slot: k, tf: names[k], slotTf: slotDefs[k].tf, enabled: slotDefs[k].on, role, available, state, level,
      bdLevel: bdL, rdLevel: rdL, bdBroken: counted[k] && mb[k].broken, rdBroken: counted[k] && ms[k].broken,
      alignedBuy: n > 0 && ss.buy[last], alignedSell: n > 0 && ss.sell[last],
      stochK: n > 0 ? ss.stochK[last] : null, depth: ss.depth,
      tip: `${names[k]}: ${parts.join(' · ')}`,
    });
  }

  let priceBB: BdrdResult['priceBB'] = null;
  if (o.showPriceBB) {
    const closes = chart.map(b => b.c);
    const basis = sma(closes, o.priceBBLen), dev = stdev(closes, o.priceBBLen);
    priceBB = {
      basis,
      upper: basis.map((v, i) => (v == null || dev[i] == null ? null : v + o.priceBBMult * (dev[i] as number))),
      lower: basis.map((v, i) => (v == null || dev[i] == null ? null : v - o.priceBBMult * (dev[i] as number))),
    };
  }

  const slots: BdrdSlotSeries[] = slotSeries.map(({ tf, slotTf, rel, built, depth, source, available, buy, sell, buyEvent, sellEvent, stochK }) =>
    ({ tf, slotTf, rel, built, depth, source, available, buy, sell, buyEvent, sellEvent, stochK }));

  return {
    chartTf: fmtTf(chartTf), baseTf: baseName, series, baseDots, mtfDots, levels, glb, cluster, slots, alerts, priceBB,
    signal, bdLevel: n ? (bd.lvl ?? chart[n - 1].c) : null, rdLevel: n ? (rd.lvl ?? chart[n - 1].c) : null,
    bdActive: bd.lvl, rdActive: rd.lvl, extendT,
  };
}
