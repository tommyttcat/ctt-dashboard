/* lib/chart/vpci.ts — CTT - VPCI V12.3 (Volume Price Confluence Indicator), ported from
 * CTT/pinescripts/CTT_VPCI_V12.3.pine for the CTT chart. Pure: no I/O. Pinned by scripts/vpci.test.mts.
 *
 * WHAT VPCI V12.3 DRAWS ON TRADINGVIEW (and so what this returns)
 *   VPCI is an overlay with no oscillator line. With the default "Custom" profile it draws:
 *     - barcolor: 3-bar coils (light green / light red)          -> result.barColor
 *     - two tables: RVOL VOL $VOL CNF TRD VM MST RHY | CHG% VTR MF -> result.cells (last bar)
 *   FVG boxes and volume-anchor lines are off by default and not ported. V12.0 removed the GO / STP
 *   `*` chart markers; result.markers still lists every bar where MST fired (word, engine, hover
 *   text) so the chart can draw the V9.8-V11.9 `*` if it wants — TradingView V12.3 does not.
 *   result.series carries the internal lines the cells are built from (VWAP, EMAs, CNF, VTR, MF,
 *   stochastic and its bands, dots, RMV/RME, squeeze) and result.perBar the cell text/tone per bar.
 *
 * INPUTS AND FALLBACKS (VPCI has no input.source link to BDRD or OR Levels: it recomputes both)
 *   bars     chart bars, oldest first, stamped at bar open (UTC ms). Extended hours included if the
 *            chart shows them (detected: any bar before 9:30 ET), which also sets the 4:00 anchor
 *            for 15/30/45/65-minute buckets.
 *   daily    daily bars, needed on intraday charts for: PDH/PDL and the ±ATR key levels, the macro
 *            trend (50/200 EMA of completed days), the D and W RD/BD lines, the 52-week GLB line,
 *            RVOL / VOL / $VOL / CHG%, the $5M dollar-volume gate, the HV rank and RHY. Absent ->
 *            those read na exactly as Pine does with no data: macro trend 0 (CNF ±15 term = 0),
 *            the dollar-volume gate passes, the levels and lines do not exist.
 *            On a daily chart the chart bars are used (VPCI's "D" requests are the chart itself).
 *   m1       1-minute bars (extended hours) for ORH/ORL/PMH/PML/open, which Pine always builds from
 *            1-minute data. Absent -> built from the chart's own bars (exact on a 1m chart; on 5m
 *            and up the OR is the whole first chart bar, e.g. a 15m chart's OR = 9:30-9:45).
 *   m5       5-minute bars for the 5m RD/BD line on charts under 5 minutes. Absent -> the chart
 *            bars are bucketed into 5 minutes.
 *   qqq      RS benchmark daily bars. VTR's RS term is request.security("TICKER / QQQ", "D",
 *            ta.rsi(close, 14)[1]) — the 14-day RSI of the price ratio, last completed day.
 *            Absent -> rsValue na -> the ±10 RS term is 0 (VTR can then read up to 10 high/low).
 *   vix      CBOE:VIX daily (+ 5m for today's live value) for the VIX gate. It only moves the
 *            signal star count (marker.stars), never a cell. Absent -> no adjustment.
 *   bdrd     accepted for API symmetry and IGNORED: VPCI V12.3 never reads BDRD's plots; it runs
 *            the same stochastic dot rule itself on the chart and on 5/15/45/65/D/W bars.
 *
 * PLACES THIS CANNOT MATCH TRADINGVIEW EXACTLY
 *   1. Profiles: "Day Trader" (the owner's chart, the default) and "Custom" only. Day Trader
 *      forces what the Pine's profile engine derives: MF length 5, VLT on 65m, VTR on 15m, macro
 *      on D, RS "Ratio RSI" vs QQQ, $5M gate, bar-close + volume confirm, open/close time filter,
 *      VIX gate on, chop filters on, ORB + key levels on. MKM (shown by Day Trader) is not ported.
 *   2. RS needs `qqq.daily`; the ratio series uses only days both feeds have (as a TV spread).
 *   3. Higher-timeframe buckets: 15/30/45/65-minute bars are built by grouping chart bars from the
 *      session anchor (4:00 ET extended, 9:30 regular). Exact when the chart timeframe divides the
 *      bucket and no bars are missing; TradingView's own HTF bars can differ on short days.
 *   4. lookahead_off daily data (RVOL, VOL, CHG%, dollar-volume gate, HV rank): on past days TV
 *      returns yesterday's daily bar for every bar except the session's last; here every bar of a
 *      past day uses yesterday's bar, and the dataset's last day uses today's bar (the daily feed's
 *      if it has one, else built from today's regular-hours chart bars). The same rule is used for
 *      the 52-week GLB line on weeks.
 *   5. Weekly charts: daily-timeframe requests use the last daily bar inside each week (TV's
 *      lower-timeframe rule); intraday engines are off there anyway.
 *   6. Forming bar: Pine re-runs the last bar on every tick and rolls back `var` state. Here the
 *      last bar is evaluated once; pass opts.lastBarForming = true to evaluate it as unconfirmed
 *      (barstate.isconfirmed = false), which is what gates "Fire Signals Before Bar Close".
 *   7. Pivots (divergence, legs) use strict extremes; TradingView's tie-breaking on equal highs /
 *      lows is not documented, so a bar equal to its neighbour is not a pivot here.
 *   8. ta.rising / ta.falling follow the Pine reference ("greater / less than every one of the
 *      previous `length` values").
 *   9. Number formatting: format.mintick = opts.priceDecimals (2); format.volume is approximated
 *      as K / M / B with up to 3 decimals.
 *  10. FVG boxes, volume anchors (both off by default), MKT/MKM breadth, STG, RS, RMV,
 *      ATR, ADR, ATRx, RSI and the index/crypto cells (all off by default) are not ported; the
 *      FVG/anchor "✧" confluence therefore never shows, as with the defaults on TradingView.
 *  11. Alerts are not ported (the markers carry what the alert() message says).
 *  12. VLT (HV rank) on 65m buckets built from the chart bars, shown from each bucket's last chart
 *      bar (lookahead_off on history). It only gates ignition / PA setups.
 * Checked against the owner's TradingView chart (NVDA, 30 Nov 2026, TV's own bars): every ported
 * cell on the last bar of the 5m and daily charts matches (scripts/vpci.test.mts, when the
 * comparison JSON is present).
 * Pine behaviour kept on purpose, even where it looks odd:
 *   - marketJustOpened is "this bar is in 9:30-16:00 and the previous bar was not". On a
 *     regular-hours-only chart the previous bar (yesterday 15:55) is in session, so the per-day
 *     resets (OR, ORB, key levels, day high/low) happen only on the first bar of the chart.
 *   - warm-up: RMV reads 0 until 29 bars exist, so VM shows a squeeze and the first real reading
 *     can fire SQZ! / GO! / STP! around bar 29, as on TradingView.
 */

import { inRth, rthClose } from '../marketCalendar';
import { atr, trueRange, etClock, rmvSeries, type Bar, type Num } from './indicators';
import {
  type S, isNa, nz, toS, toNum, get, smaS, emaS, sumS, highestS, lowestS, stdevS, linregS, rocS,
  percentrankS, stochS, rsiS, crossover, crossunder, barssinceS, valuewhenS, pivotS, fallingAt, risingAt,
} from './vpci/pine';
import { dayKey, weekKey, intraKey, aggregate, lastBelow, lastAtOrBelow } from './vpci/htf';

// ---- public types ---------------------------------------------------------------------------

export interface VpciOptions {
  /** "Day Trader" (the owner's chart, default) locks the eff_* settings the Pine derives for it;
   *  "Custom" uses the fields below as given. */
  profile: 'Day Trader' | 'Market' | 'Custom';
  /** HV rank timeframe (VLT). Day Trader forces "65". */
  vltTimeframe: '65' | '120' | '240' | 'D';
  /** VIX gate: a calm VIX takes a star off a signal, an elevated one adds one. Day Trader forces on. */
  useVIXGate: boolean; vixComplacent: number; vixElevated: number;
  rvolMode: '1 Day' | '5 Day' | '10 Day' | '5+10 Day' | '21 Day';
  floLen: number;
  showORB: boolean; orbPeriod: number;
  showKL: boolean; ortMins: number; keyAtrLen: number; keyAtrMult: number; klRearmAtr: number;
  showEMAX: boolean; emaXFast: number; emaXSlow: number;
  rhyAtrLen: number;
  showLiveMarkers: boolean; sigGapBars: number;
  showCoils: boolean; coilMaxATR: number;
  useDivGate: boolean; useLocGate: boolean; useBarCloseConfirm: boolean; useVolConfirm: boolean;
  minDvol: number; useTimeFilter: boolean; divExpiryBars: number; minCLV: number; dedupCooldown: number;
  atrPeriod: number; vltPeriod: number; atrExpansionMult: number;
  periodK: number; smoothK: number; stochBBLen: number; stochBBMult: number; srLevelMaxAge: number;
  /** Port-only (owner, 26 Dec 2026: "make VPCI follow the same new BDRD"): a blue dot needs %K at or under this on the bar before the cross,
   *  a red dot at or over 100 minus it. 100 = every cross, as in the Pine. */
  dotExtreme: number;
  useRTHVWAP: boolean; useChop: boolean; chopPeriod: number; useVWAPChop: boolean; vwapChopDist: number;
  useMAChop: boolean; useVWAPDance: boolean; useERChop: boolean; useEMAXChop: boolean;
  chopFastLen: number; erChopMax: number; emaXChopCount: number; chopHoldBars: number; chopBreakATR: number;
  squeezeLookback: number; bbMult: number; kcMult: number;
  useMTFSignals: boolean; mtfTfs: string[];
  volSpikeFactor: number; useMacroFilter: boolean; macroFast: number; macroSlow: number;
  vpaVolMult: number; useDivergence: boolean; divLookback: number;
  macdFast: number; macdSlow: number; macdSig: number;
  absSpreadRatio: number; absVolMult: number; failBoWindow: number; failBoExpiry: number;
  /** Evaluate the last bar as still forming (barstate.isconfirmed = false). */
  lastBarForming: boolean;
  /** Decimals for prices in hover text (Pine format.mintick). */
  priceDecimals: number;
  /** Override extended-hours detection (anchor for intraday buckets, VWAP pre-market reset). */
  extendedSession?: boolean;
}

/** The Pine defaults ("Custom" profile). MTF slots: 15/30/45/65 on, D/W off. */
export const VPCI_DEFAULTS: VpciOptions = {
  profile: 'Day Trader', vltTimeframe: 'D', useVIXGate: false, vixComplacent: 15, vixElevated: 25,
  rvolMode: '5 Day', floLen: 10,
  showORB: true, orbPeriod: 15,
  showKL: true, ortMins: 5, keyAtrLen: 10, keyAtrMult: 0.5, klRearmAtr: 1.0,
  showEMAX: true, emaXFast: 10, emaXSlow: 21,
  rhyAtrLen: 10,
  showLiveMarkers: true, sigGapBars: 10,
  showCoils: true, coilMaxATR: 1.2,
  useDivGate: false, useLocGate: false, useBarCloseConfirm: true, useVolConfirm: true,
  minDvol: 5.0, useTimeFilter: true, divExpiryBars: 15, minCLV: 0.6, dedupCooldown: 5,
  atrPeriod: 14, vltPeriod: 10, atrExpansionMult: 1.3,
  periodK: 10, smoothK: 4, stochBBLen: 10, stochBBMult: 1.0, srLevelMaxAge: 50, dotExtreme: 20,
  useRTHVWAP: false, useChop: true, chopPeriod: 14, useVWAPChop: true, vwapChopDist: 0.5,
  useMAChop: true, useVWAPDance: true, useERChop: true, useEMAXChop: true,
  chopFastLen: 10, erChopMax: 0.25, emaXChopCount: 3, chopHoldBars: 3, chopBreakATR: 0.25,
  squeezeLookback: 20, bbMult: 2.0, kcMult: 1.5,
  useMTFSignals: true, mtfTfs: ['15', '30', '45', '65'],
  volSpikeFactor: 2.0, useMacroFilter: true, macroFast: 50, macroSlow: 200,
  vpaVolMult: 1.5, useDivergence: true, divLookback: 5,
  macdFast: 3, macdSlow: 9, macdSig: 5,
  absSpreadRatio: 0.5, absVolMult: 2.0, failBoWindow: 3, failBoExpiry: 5,
  lastBarForming: false, priceDecimals: 2,
};

/** One colour scheme (V9.3): bright / normal / dim green, the same in red, gray. */
export type Tone = 'brightUp' | 'up' | 'dimUp' | 'brightDown' | 'down' | 'dimDown' | 'neutral';
export const VPCI_TONE_COLOR: Record<Tone, string> = {
  brightUp: '#00E676', up: '#4CAF50', dimUp: 'rgba(76,175,80,0.5)',
  brightDown: '#FF1744', down: '#EF5350', dimDown: 'rgba(239,83,80,0.5)',
  neutral: '#787B86',
};

export type VpciCellKey = 'RVOL' | 'VOL' | '$VOL' | 'CNF' | 'TRD' | 'VM' | 'MST' | 'RHY' | 'CHG%' | 'VTR' | 'MF';
export interface VpciCell { key: VpciCellKey; table: 'volume' | 'metrics'; text: string; tone: Tone; tip: string }
export interface VpciCellLite { text: string; tone: Tone }

/** Where MST fired. `strength` 0 = GO / STP, 1 = GO! / STP!, 2 = GO!!. */
export interface VpciMarker {
  t: number; position: 'above' | 'below'; shape: 'star'; color: string; text: string; tip: string;
  side: 1 | -1; engine: string; strength: 0 | 1 | 2; stars: number;
}

export interface VpciLevel {
  name: string; price: number;
  kind: 'or' | 'pd' | 'pm' | 'atr' | 'day' | 'dot' | 'mtf' | 'glb' | 'vwap';
}

export interface VpciSeries {
  vwap: Num[]; ema10: Num[]; ema21: Num[]; ema50: Num[];
  cnf: Num[]; vtr: Num[]; mf: Num[];
  stochK: Num[]; stochUpper: Num[]; stochLower: Num[];
  blueDot: boolean[]; redDot: boolean[];
  rmv: Num[]; rme: Num[]; ttmSqueeze: boolean[]; chop: boolean[];
  /** basics read direction (1 / -1 / 0) and how many of the 4 (3 on daily+) agree up / down. */
  basicsDir: number[]; basicsUp: number[]; basicsDown: number[];
}

export interface VpciResult {
  series: VpciSeries;
  barColor: (string | null)[];
  markers: VpciMarker[];
  /** Levels VPCI reads on the last bar (it does not draw them): next level up / down included. */
  levels: VpciLevel[];
  nextUp: number | null; nextDown: number | null;
  /** Table cells on the last bar, in the Pine's column order. */
  cells: VpciCell[];
  perBar: { mst: VpciCellLite[]; trd: VpciCellLite[]; vm: VpciCellLite[]; cnf: VpciCellLite[] };
}

export interface VpciBdrdInput {
  signal: (number | null)[];
  levels?: { tf: string; kind: 'BD' | 'RD'; price: number; fromT: number; toT: number | null }[];
  bdLevel?: number | null; rdLevel?: number | null;
}

export interface VpciInput {
  bars: Bar[];
  chartTf: number | 'D' | 'W';
  daily?: Bar[];
  m1?: Bar[];
  m5?: Bar[];
  /** Ignored: VPCI V12.3 recomputes BDRD's dots and lines itself (see the header). */
  bdrd?: VpciBdrdInput | null;
  /** RS benchmark (Pine default QQQ): daily bars for the "TICKER / QQQ" Ratio RSI that feeds VTR. */
  qqq?: { m5?: Bar[]; daily?: Bar[] } | null;
  /** CBOE:VIX for the VIX gate (stars only): daily bars, plus 5m bars for today's live value. */
  vix?: { m5?: Bar[]; daily?: Bar[] } | null;
  opts?: Partial<VpciOptions>;
}

// ---- helpers --------------------------------------------------------------------------------

const C_COIL_UP = '#66BB6A', C_COIL_DN = '#EF5350';

const fOrd = (n: number) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const fHash = (x: number, d: number) => (isNa(x) || !Number.isFinite(x) ? 'NaN' : String(Number(x.toFixed(d))));
function fVolume(x: number): string {
  if (isNa(x)) return 'NaN';
  const a = Math.abs(x);
  const t = (v: number, s: string) => String(Number(v.toFixed(3))) + s;
  return a >= 1e9 ? t(x / 1e9, 'B') : a >= 1e6 ? t(x / 1e6, 'M') : a >= 1e3 ? t(x / 1e3, 'K') : String(Math.round(x));
}
function formatNum(x: number): string {
  if (isNa(x)) return '-';
  return x >= 1e9 ? fHash(x / 1e9, 2) + 'B' : x >= 1e6 ? fHash(x / 1e6, 2) + 'M' : x >= 1e3 ? fHash(x / 1e3, 2) + 'K' : fHash(x, 2);
}
const smMinus = (s: string) => s.replace(/-/g, '⁻');

interface Dots { k: S; upper: S; lower: S; blue: boolean[]; red: boolean[]; bullSt: boolean[]; bearSt: boolean[] }

/** BDRD's dot rule as VPCI runs it: %K(10, 4) crossing its own Bollinger band (10, 1.0), from past 20 / 80. */
function dotsOf(bars: Bar[], o: VpciOptions): Dots {
  const C = bars.map(b => b.c), H = bars.map(b => b.h), L = bars.map(b => b.l);
  const k = smaS(stochS(C, H, L, o.periodK), o.smoothK);
  const basis = smaS(k, o.stochBBLen);
  const dev = stdevS(k, o.stochBBLen).map(d => d * o.stochBBMult);
  const upper = basis.map((b, i) => b + dev[i]), lower = basis.map((b, i) => b - dev[i]);
  const blue = k.map((_, i) => crossover(k, lower, i) && get(k, i, 1) <= o.dotExtreme);
  const red = k.map((_, i) => crossunder(k, upper, i) && get(k, i, 1) >= 100 - o.dotExtreme);
  const bsB = barssinceS(blue), bsR = barssinceS(red);
  const bullSt = k.map((v, i) => nz(bsB[i], 999) <= 3 && v > get(k, i, 1));
  const bearSt = k.map((v, i) => nz(bsR[i], 999) <= 3 && v < get(k, i, 1));
  return { k, upper, lower, blue, red, bullSt, bearSt };
}

const tfSec = (spec: string): number => (spec === 'D' ? 86400 : spec === 'W' ? 604800 : Number(spec) * 60);

function emptyResult(): VpciResult {
  return {
    series: {
      vwap: [], ema10: [], ema21: [], ema50: [], cnf: [], vtr: [], mf: [], stochK: [], stochUpper: [], stochLower: [],
      blueDot: [], redDot: [], rmv: [], rme: [], ttmSqueeze: [], chop: [], basicsDir: [], basicsUp: [], basicsDown: [],
    },
    barColor: [], markers: [], levels: [], nextUp: null, nextDown: null, cells: [],
    perBar: { mst: [], trd: [], vm: [], cnf: [] },
  };
}

// ---- the port -------------------------------------------------------------------------------

export function vpci(input: VpciInput): VpciResult {
  const bars = (input.bars ?? []).filter(b => b && Number.isFinite(b.t));
  const n = bars.length;
  if (n === 0) return emptyResult();
  const o: VpciOptions = { ...VPCI_DEFAULTS, ...(input.opts ?? {}) };
  if (o.profile === 'Market') {
    // isMarket: no opening-range or level signals, no VIX gate, no volume / time / bar-close conditions (Pine 270-327)
    Object.assign(o, {
      showORB: false, showKL: false, useVIXGate: false,
      useBarCloseConfirm: false, useVolConfirm: false, minDvol: 0, useTimeFilter: false,
      vltTimeframe: '65', floLen: 5,
    });
  } else if (o.profile !== 'Custom') {
    // PROFILE ENGINE, isDay: the named profile locks these (Pine lines 270-327)
    Object.assign(o, {
      showORB: true, showKL: true, useVIXGate: true,
      useBarCloseConfirm: true, useVolConfirm: true, minDvol: 5.0, useTimeFilter: true,
      vltTimeframe: '65', floLen: 5,
    });
  }
  const tf = input.chartTf;
  const intraday = typeof tf === 'number';
  const chartMin = intraday ? (tf as number) : 1440;
  const chartTfSec = intraday ? chartMin * 60 : tf === 'D' ? 86400 : 604800;
  const chartIsW = tf === 'W';
  const liveFire = o.showLiveMarkers && intraday && chartTfSec < 900;
  const dec = o.priceDecimals;
  const px = (x: number) => (isNa(x) ? 'NaN' : x.toFixed(dec));

  const O = bars.map(b => b.o), H = bars.map(b => b.h), L = bars.map(b => b.l), C = bars.map(b => b.c), V = bars.map(b => b.v);
  const HLC3 = bars.map(b => (b.h + b.l + b.c) / 3);
  const clock = bars.map(b => etClock(b.t));
  const mins = clock.map(c => c.mins);
  const dKeyC = bars.map(b => dayKey(b.t));
  const wKeyC = bars.map(b => weekKey(b.t));
  const lastDayKeyC = dKeyC[n - 1], lastWeekKeyC = wKeyC[n - 1];
  const extended = o.extendedSession ?? (intraday && mins.some(m => m < 570));
  const anchor = extended ? 240 : 570;

  const isPre = mins.map(m => intraday && m >= 240 && m < 569);
  const isRTH = clock.map(k => intraday && inRth(k.date, k.mins));
  const newDay = bars.map((_, i) => !intraday || i === 0 || dKeyC[i] !== dKeyC[i - 1]);
  const mjo = bars.map((_, i) => isRTH[i] && !(i > 0 && isRTH[i - 1]));
  const firstRegular = bars.map((_, i) => isRTH[i] && (i === 0 || newDay[i] || !isRTH[i - 1]));
  const confirmedAt = (i: number) => i < n - 1 || !o.lastBarForming;
  const barConfirmedAt = (i: number) => !o.useBarCloseConfirm || confirmedAt(i) || liveFire;
  const msOpen = mins.map(m => m - 570);

  // ---- daily data (request.security "D") ----
  const dser: Bar[] = tf === 'D' ? bars : (input.daily ?? []).filter(b => b && Number.isFinite(b.t)).slice().sort((a, b) => a.t - b.t);
  const dKeys = dser.map(b => dayKey(b.t));
  const dWeekKeys = dser.map(b => weekKey(b.t));
  // lookahead_off copy: today's forming daily bar when the feed has not stamped it yet
  const dOff: Bar[] = dser.slice();
  if (intraday && dser.length > 0 && dKeys[dKeys.length - 1] < lastDayKeyC) {
    const today = bars.filter((_, i) => dKeyC[i] === lastDayKeyC && isRTH[i]);
    if (today.length) dOff.push({ t: today[0].t, o: today[0].o, h: Math.max(...today.map(b => b.h)), l: Math.min(...today.map(b => b.l)), c: today[today.length - 1].c, v: today.reduce((s, b) => s + b.v, 0) });
  }
  const dOffKeys = dOff.map(b => dayKey(b.t));
  const dOffWeekKeys = dOff.map(b => weekKey(b.t));
  /** expr[1] with lookahead_on: the last completed daily bar. */
  const closedD = bars.map((_, i) => (tf === 'D' ? i - 1 : chartIsW ? lastAtOrBelow(dWeekKeys, wKeyC[i]) - 1 : lastBelow(dKeys, dKeyC[i])));
  /** lookahead_off, no [1]: see deviation 4. */
  const offD = bars.map((_, i) => {
    if (tf === 'D') return i;
    if (chartIsW) return lastAtOrBelow(dOffWeekKeys, wKeyC[i]);
    return dKeyC[i] === lastDayKeyC ? lastAtOrBelow(dOffKeys, dKeyC[i]) : lastBelow(dOffKeys, dKeyC[i]);
  });
  const dC = dser.map(b => b.c);
  const ema50D = emaS(dC, o.macroFast), ema200D = emaS(dC, o.macroSlow);
  const atrKeyD = toS(atr(dser, o.keyAtrLen)), atrRhyD = toS(atr(dser, o.rhyAtrLen));
  const dOffV = dOff.map(b => b.v);
  const dAvg5 = smaS(dOffV, 5), dAvg10 = smaS(dOffV, 10), dAvg21 = smaS(dOffV, 21);
  // HV rank on the daily bars (vltTimeframe "D")
  const gk = dOff.map(b => {
    const h = Math.max(b.h, 1e-5), l = Math.max(b.l, 1e-5), c = Math.max(b.c, 1e-5), op = Math.max(b.o, 1e-5);
    const hl = Math.log(h / l), co = Math.log(c / op);
    return Math.max(0, 0.5 * hl * hl - (2 * Math.log(2) - 1) * co * co);
  });
  const vltD = percentrankS(sumS(gk, o.vltPeriod).map(s => Math.sqrt(s / o.vltPeriod) * Math.sqrt(252) * 100), 252);
  const dAt = (arr: S, k: number) => (k >= 0 && k < arr.length ? arr[k] : NaN);
  const macroTrend = bars.map((_, i) => {
    if (!o.useMacroFilter) return 0;
    const k = closedD[i]; const f = dAt(ema50D, k), s = dAt(ema200D, k);
    return f > s ? 1 : f < s ? -1 : 0;
  });
  // f_calc_vlt_enhanced on the VLT timeframe (lookahead_off): Garman-Klass HV, annualised, ranked over 252 bars
  const vltOf = (src: Bar[], annual: number): S => {
    const g = src.map(b => {
      const hh = Math.max(b.h, 1e-5), ll = Math.max(b.l, 1e-5), cc = Math.max(b.c, 1e-5), oo = Math.max(b.o, 1e-5);
      const hl = Math.log(hh / ll), co = Math.log(cc / oo);
      return Math.max(0, 0.5 * hl * hl - (2 * Math.log(2) - 1) * co * co);
    });
    return percentrankS(sumS(g, o.vltPeriod).map(x => Math.sqrt(x / o.vltPeriod) * Math.sqrt(annual) * 100), 252);
  };
  let vltValue: S;
  if (o.vltTimeframe === 'D') vltValue = bars.map((_, i) => dAt(vltD, offD[i]));
  else {
    const vm = Number(o.vltTimeframe);
    if (intraday && vm * 60 > chartTfSec) {
      // a higher intraday timeframe: on history the value of a bucket shows from its last chart bar,
      // earlier bars of the bucket see the previous bucket (lookahead_off)
      const keyOf = (t: number) => intraKey(t, vm, anchor);
      const agg = aggregate(bars, keyOf);
      const vv = vltOf(agg.bars, (252 * 390) / vm);
      const kc = bars.map(x => keyOf(x.t));
      vltValue = bars.map((_, i) => { const k = lastAtOrBelow(agg.keys, kc[i]); const lastOfBucket = i === n - 1 || kc[i + 1] !== kc[i]; return dAt(vv, lastOfBucket ? k : k - 1); });
    } else {
      // f_noLowerTf: never below the chart -> the chart's own bars
      const vv = vltOf(bars, intraday ? (252 * 390) / chartMin : 252);
      vltValue = chartIsW ? bars.map(() => NaN) : vv;
    }
  }
  // RS (Ratio RSI): request.security("TICKER / QQQ", "D", ta.rsi(close, 14)[1], lookahead_on)
  const rsValue: S = (() => {
    const q = (input.qqq?.daily ?? []).filter(x => x && Number.isFinite(x.t));
    if (!q.length || !dser.length) return bars.map(() => NaN);
    const qc = new Map(q.map(x => [dayKey(x.t), x.c]));
    const idx: number[] = [], ratio: number[] = [];
    dser.forEach((x, k) => { const qv = qc.get(dKeys[k]); if (qv != null && qv !== 0) { idx.push(k); ratio.push(x.c / qv); } });
    const rsi = rsiS(ratio, 14);
    const byD: S = dser.map(() => NaN);
    idx.forEach((k, j) => { byD[k] = rsi[j]; });
    return bars.map((_, i) => Math.round(dAt(byD, closedD[i])));
  })();
  // VIX (CBOE:VIX, extended session, "D", close, lookahead_off) -> regime 1 calm .. 4 crisis
  const vixPrice: S = (() => {
    const vd = (input.vix?.daily ?? []).filter(x => x && Number.isFinite(x.t)).slice().sort((a, b) => a.t - b.t);
    const v5 = (input.vix?.m5 ?? []).filter(x => x && Number.isFinite(x.t)).slice().sort((a, b) => a.t - b.t);
    const vk = vd.map(x => dayKey(x.t));
    const v5t = v5.map(x => x.t);
    return bars.map((x, i) => {
      if (tf === 'D') { const k = lastAtOrBelow(vk, dKeyC[i]); return k >= 0 && vk[k] === dKeyC[i] ? vd[k].c : NaN; }
      if (chartIsW) { const k = lastAtOrBelow(vd.map(y => weekKey(y.t)), wKeyC[i]); return k >= 0 ? vd[k].c : NaN; }
      if (dKeyC[i] === lastDayKeyC) {
        if (v5.length) { const k = lastBelow(v5t, x.t + chartTfSec * 1000); if (k >= 0 && dayKey(v5[k].t) === dKeyC[i]) return v5[k].c; }
        const k = lastAtOrBelow(vk, dKeyC[i]); return k >= 0 ? vd[k].c : NaN;
      }
      const k = lastBelow(vk, dKeyC[i]); return k >= 0 ? vd[k].c : NaN;
    });
  })();
  const dvolPass = bars.map((_, i) => {
    const k = offD[i];
    const prev = k - 1 >= 0 && k - 1 < dOff.length ? dOff[k - 1] : null;
    const sessionDvol = prev ? prev.v * prev.c : NaN;
    return o.minDvol <= 0 || isNa(sessionDvol) || sessionDvol >= o.minDvol * 1e6;
  });

  // ---- weekly (from the daily bars) ----
  const wAgg = aggregate(dser, weekKey);
  const wH = wAgg.bars.map(b => b.h);
  const hh52W = chartIsW ? highestS(H, 52) : [];
  const glb = bars.map((_, i) => {
    if (chartIsW) return get(hh52W, i, 1);
    let j = lastBelow(wAgg.keys, wKeyC[i]) + 1;
    if (wKeyC[i] !== lastWeekKeyC) j -= 1;
    if (j - 52 < 0) return NaN;
    let m = -Infinity; for (let q = j - 52; q < j; q++) m = Math.max(m, wH[q]);
    return m;
  });

  // ---- higher-timeframe dot series (5/15/30/45/65/D/W) ----
  interface Htf { dots: Dots; hb: Bar[]; ref: number[] }
  const htfCache = new Map<string, Htf | null>();
  const htf = (spec: string): Htf | null => {
    if (htfCache.has(spec)) return htfCache.get(spec)!;
    let res: Htf | null = null;
    if (tfSec(spec) > chartTfSec) {
      if (spec === 'D' || spec === 'W') {
        if (dser.length && tf !== 'W') {
          const keyOf = spec === 'D' ? dayKey : weekKey;
          const agg = aggregate(dser, keyOf);
          const ck = spec === 'D' ? dKeyC : wKeyC;
          res = { dots: dotsOf(agg.bars, o), hb: agg.bars, ref: bars.map((_, i) => lastBelow(agg.keys, ck[i])) };
        }
      } else if (intraday) {
        const nmin = Number(spec);
        const src = nmin === 5 && input.m5 && input.m5.length ? input.m5.slice().sort((a, b) => a.t - b.t) : bars;
        const keyOf = (t: number) => intraKey(t, nmin, anchor);
        const agg = aggregate(src, keyOf);
        res = { dots: dotsOf(agg.bars, o), hb: agg.bars, ref: bars.map(b => lastBelow(agg.keys, keyOf(b.t))) };
      }
    }
    htfCache.set(spec, res);
    return res;
  };

  // ---- chart-timeframe series ----
  const sma20V = smaS(V, 20);
  const emaF = emaS(C, 10), emaSl = emaS(C, 21), ema50 = emaS(C, 50), ema200 = emaS(C, 200);
  const localATR = toS(atr(bars, o.chopPeriod));
  const baselineATR = toS(atr(bars, 14));
  const microATR = toS(atr(bars, 3));
  const rsi14 = o.useDivergence ? rsiS(C, 14) : C.map(() => NaN);
  const mfVol = bars.map(b => { const r = b.h - b.l; return (r <= 0 ? 0 : ((b.c - b.l) - (b.h - b.c)) / r) * b.v; });
  const sumVflo = sumS(V, o.floLen), sumMfV = sumS(mfVol, o.floLen);
  const mfScore = bars.map((_, i) => { const mf = sumVflo[i] > 0 ? sumMfV[i] / sumVflo[i] : 0; return Math.max(0, Math.min(100, 50 + mf * 100)); });

  // session VWAP
  const vwap: S = new Array(n).fill(NaN);
  {
    let cv = 0, cpv = 0;
    for (let i = 0; i < n; i++) {
      const reset = o.useRTHVWAP ? mjo[i] : (newDay[i] || (isPre[i] && !(i > 0 && isPre[i - 1])));
      if (reset) { cv = 0; cpv = 0; }
      if (!o.useRTHVWAP || isRTH[i]) { cv += V[i]; cpv += HLC3[i] * V[i]; }
      vwap[i] = cv > 0 ? cpv / cv : C[i];
    }
  }

  // MACD (main 3/9/5; VTR's own call is fixed at 3/9/5)
  const macdOf = (f: number, s: number, g: number) => {
    const ef = emaS(C, f), es = emaS(C, s);
    const line = ef.map((v, i) => v - es[i]);
    const sig = emaS(line, g);
    return { line, sig, hist: line.map((v, i) => v - sig[i]) };
  };
  const macd = macdOf(o.macdFast, o.macdSlow, o.macdSig);
  const macdV = macdOf(3, 9, 5);

  // VTR (Volume Trend Rating). vtrTimeframe "15": the last completed 15m bar's volume.
  let vtrVolume: S;
  if (intraday && chartMin < 15) {
    const keyOf = (t: number) => intraKey(t, 15, anchor);
    const agg = aggregate(bars, keyOf);
    vtrVolume = bars.map(b => { const k = lastBelow(agg.keys, keyOf(b.t)); return k >= 0 ? agg.bars[k].v : NaN; });
  } else vtrVolume = V.map((_, i) => get(V, i, 1));
  const strongBull = bars.map(b => b.c > b.o && (b.c - b.o) > (b.h - b.l) * 0.5);
  const strongBear = bars.map(b => b.c < b.o && (b.o - b.c) > (b.h - b.l) * 0.5);
  const vtrValue: S = (() => {
    const volMA20 = smaS(vtrVolume, 20);
    const dVol = vtrVolume.map((v, i) => v * C[i]);
    const dVolMA20 = smaS(dVol, 20);
    const volMA50 = smaS(vtrVolume, 50);
    const roc = rocS(emaS(HLC3, 3), 5);
    return bars.map((_, i) => {
      if (isNa(vtrVolume[i])) return 50;
      const volRatio = isNa(volMA20[i]) || volMA20[i] <= 0 ? 1 : vtrVolume[i] / volMA20[i];
      const volScore = Math.min(35, volRatio * 15);
      const dRatio = isNa(dVolMA20[i]) || dVolMA20[i] <= 0 ? 1 : dVol[i] / dVolMA20[i];
      const dScore = Math.min(35, dRatio * 15);
      const avgScore = (volScore + dScore) / 2;
      const volSpike = vtrVolume[i] > volMA50[i] * o.volSpikeFactor;
      const mom = isNa(roc[i]) ? 0 : Math.min(25, Math.abs(roc[i]) * 5) * Math.sign(roc[i]);
      const bullTrend = C[i] > emaF[i] && emaF[i] > emaSl[i] && emaSl[i] > ema50[i];
      const bearTrend = C[i] < emaF[i] && emaF[i] < emaSl[i] && emaSl[i] < ema50[i];
      const trend = bullTrend ? 20 : bearTrend ? -20 : 0;
      const ml = macdV.line[i], ms = macdV.sig[i];
      const macdScore = isNa(ml) || isNa(ms) ? 0 : ml > ms ? 5 : -5;
      const rs = rsValue[i];
      const rsConfirm = isNa(rs) ? 0 : rs >= 80 ? 10 : rs >= 65 ? 5 : rs <= 25 ? -10 : rs <= 40 ? -5 : 0;
      const pa = strongBull[i] ? 10 : strongBear[i] ? -10 : 0;
      const spike = volSpike && strongBull[i] ? 15 : volSpike && strongBear[i] ? -15 : 0;
      const htfS = macroTrend[i] === 1 && bullTrend ? 5 : macroTrend[i] === -1 && bearTrend ? -5 : 0;
      const vtr = 50 + nz(avgScore) + nz(mom) + trend + macdScore + rsConfirm + pa + spike + htfS;
      return Math.round(Math.max(0, Math.min(100, vtr)));
    });
  })();

  // VM: standalone RMV + RME
  const rmv: S = toS(rmvSeries(bars, 15, [5, 10, 15])).map(v => (isNa(v) ? 0 : v));
  const rme: S = (() => {
    const ma = smaS(C, 50);
    const ext = C.map((c, i) => (ma[i] !== 0 && !isNa(ma[i]) ? ((c - ma[i]) / ma[i]) * 100 : 0));
    const mx = highestS(ext.map(e => Math.max(e, 0)), 250), mn = lowestS(ext.map(e => Math.min(e, 0)), 250);
    return ext.map((e, i) => (e > 0 ? (mx[i] > 0 ? (e / mx[i]) * 100 : 0) : e < 0 ? (mn[i] < 0 ? (e / Math.abs(mn[i])) * 100 : 0) : 0));
  })();

  // stochastic dots on the chart
  const dots = dotsOf(bars, o);
  const blueDot = dots.blue, redDot = dots.red;
  const bsBlue = barssinceS(blueDot), bsRed = barssinceS(redDot);

  // MTF agreement (tf1..tf6)
  const mtfBlueCount = bars.map(() => 0), mtfRedCount = bars.map(() => 0);
  if (o.useMTFSignals) {
    for (const spec of o.mtfTfs) {
      if (tfSec(spec) < chartTfSec || tfSec(spec) === chartTfSec) continue;
      const h = htf(spec);
      if (!h) continue;
      for (let i = 0; i < n; i++) {
        const k = h.ref[i];
        if (k >= 0 && h.dots.bullSt[k]) mtfBlueCount[i]++;
        if (k >= 0 && h.dots.bearSt[k]) mtfRedCount[i]++;
      }
    }
  }

  // chop inputs
  const hhChop = highestS(H, o.chopPeriod), llChop = lowestS(L, o.chopPeriod);
  const chopSum = sumS(trueRange(bars), o.chopPeriod);
  const erPath = sumS(C.map((c, i) => Math.abs(c - get(C, i, 1))), o.chopFastLen);
  const xFast = C.map((c, i) => ((c - emaF[i]) * (get(C, i, 1) - get(emaF, i, 1)) < 0 ? 1 : 0));
  const emaXCount = sumS(xFast, o.chopFastLen);
  const xVWAPArr = C.map((_, i) => (crossover(C, vwap, i) || crossunder(C, vwap, i) ? 1 : 0));
  const xCount = sumS(xVWAPArr, 15);
  const push5Hi = highestS(H, 5), push5Lo = lowestS(L, 5);

  // TTM squeeze
  const sqBasis = smaS(C, o.squeezeLookback);
  const sqDev = stdevS(C, o.squeezeLookback).map(d => d * o.bbMult);
  const trNa = trueRange(bars).map((v, i) => (i === 0 ? NaN : v)); // ta.tr without handle_na
  const sqRangeMa = smaS(trNa, o.squeezeLookback);
  const isSqueeze = bars.map((_, i) => (sqBasis[i] - sqDev[i]) > (sqBasis[i] - sqRangeMa[i] * o.kcMult) && (sqBasis[i] + sqDev[i]) < (sqBasis[i] + sqRangeMa[i] * o.kcMult));
  const sqHi = highestS(H, o.squeezeLookback), sqLo = lowestS(L, o.squeezeLookback);
  const sqzMom = linregS(C.map((c, i) => c - ((sqHi[i] + sqLo[i]) / 2 + sqBasis[i]) / 2), o.squeezeLookback);

  // swing / range windows
  const hh10 = highestS(H, 10), ll10 = lowestS(L, 10);
  const hh20 = highestS(H, 20), ll20 = lowestS(L, 20);
  const spread = bars.map(b => b.h - b.l);
  const hhSpread5 = highestS(spread, 5);
  const volSMA5 = smaS(V, 5);
  const vwapStdev = stdevS(C, 20);
  const pivLow = pivotS(L, o.divLookback, 1, false), pivHigh = pivotS(H, o.divLookback, 1, true);
  const legPivHigh = pivotS(H, 3, 1, true), legPivLow = pivotS(L, 3, 1, false);
  const hh5 = highestS(H, 5), ll5 = lowestS(L, 5);
  const hhC20 = highestS(C, 20), llC20 = lowestS(C, 20);
  const hhC3 = highestS(C, 3), llC3 = lowestS(C, 3);
  const hh3 = highestS(H, 3), ll3 = lowestS(L, 3);
  const hh30 = highestS(H, 30), ll30 = lowestS(L, 30);
  const hhV6 = highestS(V, 6);
  const hhC10 = highestS(C, 10);
  const upVolSum = sumS(bars.map(b => (b.c > b.o ? b.v : 0)), 10), upCnt = sumS(bars.map(b => (b.c > b.o ? 1 : 0)), 10);
  const dnVolSum = sumS(bars.map(b => (b.c < b.o ? b.v : 0)), 10), dnCnt = sumS(bars.map(b => (b.c < b.o ? 1 : 0)), 10);
  const sma10C = smaS(C, 10);
  const orFast = smaS(C, 3).map((v, i) => v - sma10C[i]);
  const emaXF = o.emaXFast === 10 ? emaF : emaS(C, o.emaXFast);
  const emaXS = o.emaXSlow === 21 ? emaSl : emaS(C, o.emaXSlow);
  const orSlow = smaS(orFast, 16);

  // ---- key levels from 1-minute (or chart) bars: ORH ORL PMH PML open ----
  const klORH: S = new Array(n).fill(NaN), klORL: S = new Array(n).fill(NaN), klPMH: S = new Array(n).fill(NaN), klPML: S = new Array(n).fill(NaN), klOpen: S = new Array(n).fill(NaN);
  if (intraday) {
    // f_klLevels: running pre-market / opening-range state, reset each ET day
    const run = (src: Bar[], ends: number[], out: Map<number, number[]>) => {
      let st = [NaN, NaN, NaN, NaN, NaN]; // orh orl pmh pml open
      let curDay = -1, j = 0;
      ends.forEach((end, i) => {
        while (j < src.length && src[j].t < end) {
          const b = src[j++];
          const dk = dayKey(b.t);
          if (dk !== curDay) { st = [NaN, NaN, NaN, NaN, NaN]; curDay = dk; }
          const m = etClock(b.t).mins;
          if (m >= 240 && m < 570) { st[2] = Math.max(isNa(st[2]) ? b.h : st[2], b.h); st[3] = Math.min(isNa(st[3]) ? b.l : st[3], b.l); }
          if (m >= 570 && m < 570 + o.ortMins) {
            if (isNa(st[4])) st[4] = b.o;
            st[0] = Math.max(isNa(st[0]) ? b.h : st[0], b.h); st[1] = Math.min(isNa(st[1]) ? b.l : st[1], b.l);
          }
        }
        if (curDay === dKeyC[i]) out.set(i, st.slice());
      });
    };
    const ends = bars.map(b => b.t + chartTfSec * 1000);
    const fromChart = new Map<number, number[]>();
    run(bars, bars.map(b => b.t + 1), fromChart);
    const fromM1 = new Map<number, number[]>();
    if (input.m1 && input.m1.length && chartMin > 1) {
      const m1 = input.m1.slice().sort((a, b) => a.t - b.t);
      const m1Days = new Set(m1.map(b => dayKey(b.t)));
      run(m1, ends, fromM1);
      // a day the 1-minute feed does not cover falls back to the chart's own bars
      for (let i = 0; i < n; i++) if (!m1Days.has(dKeyC[i])) fromM1.delete(i);
    }
    for (let i = 0; i < n; i++) {
      const st = fromM1.get(i) ?? fromChart.get(i);
      if (!st) continue;
      [klORH[i], klORL[i], klPMH[i], klPML[i], klOpen[i]] = st;
    }
  }
  const klPDH = bars.map((_, i) => (closedD[i] >= 0 && closedD[i] < dser.length ? dser[closedD[i]].h : NaN));
  const klPDL = bars.map((_, i) => (closedD[i] >= 0 && closedD[i] < dser.length ? dser[closedD[i]].l : NaN));
  const klATR = bars.map((_, i) => dAt(atrKeyD, closedD[i]));
  const klATRUp = bars.map((_, i) => klOpen[i] + klATR[i] * o.keyAtrMult);
  const klATRDn = bars.map((_, i) => klOpen[i] - klATR[i] * o.keyAtrMult);
  const atrDnName = `-${o.keyAtrMult} ATR`, atrUpName = `+${o.keyAtrMult} ATR`;

  // ---- output arrays ----
  const cnfArr: S = new Array(n).fill(NaN);
  const barColor: (string | null)[] = new Array(n).fill(null);
  const chopArr: boolean[] = new Array(n).fill(false);
  const bsDirArr: number[] = new Array(n).fill(0), bsUpArr: number[] = new Array(n).fill(0), bsDnArr: number[] = new Array(n).fill(0);
  const mstCells: VpciCellLite[] = [], trdCells: VpciCellLite[] = [], vmCells: VpciCellLite[] = [], cnfCells: VpciCellLite[] = [];
  const markers: VpciMarker[] = [];

  // ---- `var` state ----
  let orbHigh = NaN, orbLow = NaN, orbLocked = false, orbBullFired = false, orbBearFired = false;
  let pushDir = 0, pushBar = NaN, chopHoldLeft = 0;
  let sqzBarsVm = 0, prevSqzVm = false, prevSqzBarsVm = 0, vmSqzHi = NaN, vmSqzLo = NaN;
  let prevPivLowPrice = NaN, prevPivLowRsi = NaN, currPivLowPrice = NaN, currPivLowRsi = NaN;
  let prevPivHighPrice = NaN, prevPivHighRsi = NaN, currPivHighPrice = NaN, currPivHighRsi = NaN;
  let lastBullDivBar = NaN, lastBearDivBar = NaN;
  let activeBlueY = NaN, activeRedY = NaN, blueSetBar = NaN, redSetBar = NaN;
  const kl = ['ORL', 'ORH', 'PDL', 'PDH', 'PML', 'PMH', atrDnName, atrUpName].map(name => ({
    name, tests: 0, touchBar: NaN, fired: false, armed: true, zonePrev: false,
    nUp: 0, nDn: 0, lastRejDn: NaN, lastRejUp: NaN,
  }));
  let e21b = 0, e21a = 0;
  let lastNotBelowVw = NaN, lastNotAboveVw = NaN;
  const vwBelowRun: S = new Array(n).fill(0), vwAboveRun: S = new Array(n).fill(0);
  let bullLegs = 0, lastBullSwingHigh = NaN, bearLegs = 0, lastBearSwingLow = NaN;
  let bsPA = 0, bsDir = 0, bsSigDir = 0;
  let breakoutRefHigh = NaN, breakoutRefLow = NaN, breakoutRefBar = NaN, breakoutRefDir = 0;
  let lastCoilHi = NaN, lastCoilLo = NaN, lastCoilBar = NaN, coilBreakLvl = NaN;
  let lastWashLo = NaN, lastWashHi = NaN;
  let rthLo = NaN, rthHi = NaN;
  const rthHiArr: S = new Array(n).fill(NaN), rthLoArr: S = new Array(n).fill(NaN);
  let lastHiChange = NaN, lastLoChange = NaN;
  const sinceHiArr: S = new Array(n).fill(NaN), sinceLoArr: S = new Array(n).fill(NaN);
  let rdLvl = NaN, bdLvl = NaN, rdOpen = false, bdOpen = false;
  const mtfSpecs = ['5', '15', '45', '65', 'D', 'W'];
  const mtfNames = ['5m', '15m', '45m', '65m', 'D', 'W'];
  const mtf = mtfSpecs.map(spec => ({ spec, h: htf(spec), rd: NaN, bd: NaN, rdOn: false, bdOn: false, rdUsed: false, bdUsed: false, hsPrev: false, hbPrev: false }));
  let orbU = false, orbD = false, momU = false, momD = false, failU = false, failD = false, lastSpr = NaN, lastRej = NaN;
  let lastDxrLo = NaN, lastDxrHi = NaN;
  const dayExt = [1, -1].map(sd => ({ sd, lvl: NaN, tests: 0, armed: false, fired: false, touchBar: NaN, beyond: 0, flush: NaN }));
  let flTop = NaN, flBase = NaN, flN = 0, flHi = NaN, flLo = NaN, flVol = 0, flDone = false, flBrkLvl = NaN;
  let bfBot = NaN, bfBase = NaN, bfN = 0, bfHi = NaN, bfLo = NaN, bfVol = 0, bfDone = false, bfBrkLvl = NaN;
  let lastMstDir = 0, mstFlipCount = 0, barsSinceLastFlip = 0;
  let lastPrintedEngine = '', lastPrintedBull = false, barsSincePrint = 0;
  let lastSigBar = NaN, lastSigDir = 0, lastSigStrong = false;
  let dotRead = 0;
  let heldText = '', heldTone: Tone = 'neutral', heldBar = NaN, heldTip = '', heldBull = false, heldClose = NaN;
  const pmVolumes: number[] = []; let curPmVol = 0, prevPmVol = 0;
  let rhyOpen = NaN, rhyHi = NaN, rhyLo = NaN;
  const cnfHistory: S = new Array(n).fill(NaN);
  const rdDotHi = valuewhenS(redDot, H), bdDotLo = valuewhenS(blueDot, L);

  // last-bar context for the cells
  let last: {
    cnf: number; cnfParts: string[]; trdText: string; trdTone: Tone; vmText: string; vmTone: Tone; vmTip: string;
    mstText: string; mstTone: Tone; mstTip: string; nextUp: number; nextDn: number; levels: VpciLevel[];
  } | null = null;

  for (let i = 0; i < n; i++) {
    const c = C[i], op = O[i], h = H[i], l = L[i], v = V[i];
    const isConfirmed = confirmedAt(i);
    const barConfirmed = barConfirmedAt(i);
    const dvol = dvolPass[i];
    const atrL = localATR[i];
    const srp = atrL * 0.5;
    const sma20 = sma20V[i];
    const rng = h - l;
    const clv = rng > 0 ? (c - l) / rng : 0.5;
    const bullCLV = clv >= o.minCLV, bearCLV = 1 - clv >= o.minCLV;
    const barRVOL = sma20 > 0 ? v / sma20 : 1.0;
    const barVolConfirm = !o.useVolConfirm || barRVOL >= 1.0;
    const isAuction = o.useTimeFilter && isRTH[i] && ((msOpen[i] >= 0 && msOpen[i] < 15) || (rthClose(clock[i].date) - mins[i] >= 0 && rthClose(clock[i].date) - mins[i] < 15));
    const baseQuality = barConfirmed && barVolConfirm && dvol;
    const bullQuality = baseQuality && bullCLV, bearQuality = baseQuality && bearCLV;
    const sBull = strongBull[i], sBear = strongBear[i];
    const body = Math.abs(c - op);
    const wickLo = Math.min(c, op) - l, wickUp = h - Math.max(c, op);
    const isHammer = rng > 0 && wickLo > body * 2 && wickUp < rng * 0.3;
    const isStar = rng > 0 && wickUp > body * 2 && wickLo < rng * 0.3;
    const vlt = vltValue[i];
    const macroT = macroTrend[i];
    const vtr = vtrValue[i];
    const mf = mfScore[i];
    const ef = emaF[i], es = emaSl[i];
    const vw = vwap[i];
    const C1 = get(C, i, 1), H1 = get(H, i, 1), L1 = get(L, i, 1), V1 = get(V, i, 1);

    // pre-market volume (RVOL in pre-market)
    if (newDay[i]) curPmVol = 0;
    if (isPre[i]) curPmVol += v;
    if (mjo[i]) { pmVolumes.push(prevPmVol); if (pmVolumes.length > 5) pmVolumes.shift(); }
    prevPmVol = curPmVol;

    // VM regime (RMV / RME)
    const isSqzVm = rmv[i] <= 20, isExp = rmv[i] >= 70, isOb = rme[i] >= 70, isOs = rme[i] <= -70;
    sqzBarsVm = isSqzVm ? sqzBarsVm + 1 : 0;
    const regBreakout = prevSqzBarsVm >= 3 && !isSqzVm && prevSqzVm;
    const sqHiPrev = vmSqzHi, sqLoPrev = vmSqzLo, sqBarsPrev = prevSqzBarsVm;
    if (isSqzVm && !prevSqzVm) { vmSqzHi = h; vmSqzLo = l; }
    else if (isSqzVm) { vmSqzHi = Math.max(nz(vmSqzHi, h), h); vmSqzLo = Math.min(nz(vmSqzLo, l), l); }
    const vmBrkDir = regBreakout ? (c > nz(sqHiPrev, h) ? 1 : c < nz(sqLoPrev, l) ? -1 : 0) : 0;
    prevSqzVm = isSqzVm; prevSqzBarsVm = sqzBarsVm;

    // ORB
    if (mjo[i]) { orbHigh = NaN; orbLow = NaN; orbLocked = false; orbBullFired = false; orbBearFired = false; }
    if (isRTH[i] && msOpen[i] >= 0 && msOpen[i] < o.orbPeriod) { orbHigh = isNa(orbHigh) ? h : Math.max(orbHigh, h); orbLow = isNa(orbLow) ? l : Math.min(orbLow, l); }
    else if (isRTH[i] && msOpen[i] >= o.orbPeriod && !orbLocked) orbLocked = true;
    const showORB = o.showORB && intraday && chartMin < o.orbPeriod;
    const isOrbBull = showORB && orbLocked && !orbBullFired && c > nz(orbHigh, h) && barVolConfirm && bullCLV;
    const isOrbBear = showORB && orbLocked && !orbBearFired && c < nz(orbLow, l) && barVolConfirm && bearCLV;
    if (isOrbBull) orbBullFired = true;
    if (isOrbBear) orbBearFired = true;

    // MTF alignment
    const alignBuy = blueDot[i] && mtfBlueCount[i] >= 2;
    const alignSell = redDot[i] && mtfRedCount[i] >= 2;

    // chop
    const chopRange = hhChop[i] - llChop[i];
    const ci = chopRange <= 0 || chopSum[i] <= 0 || isNa(chopRange) || isNa(chopSum[i]) ? NaN : (100 * Math.log10(chopSum[i] / chopRange)) / Math.log10(o.chopPeriod);
    const isChoppyInd = o.useChop && !isNa(ci) && ci > 61.8;
    const erValue = erPath[i] > 0 ? Math.abs(c - get(C, i, o.chopFastLen)) / erPath[i] : NaN;
    const isLowEff = o.useERChop && !isNa(erValue) && erValue < o.erChopMax;
    const isEMAWhip = o.useEMAXChop && emaXCount[i] >= o.emaXChopCount;
    const isVWAPChop = o.useVWAPChop && Math.abs(c - vw) < atrL * o.vwapChopDist;
    const emaDiffPct = es > 0 ? (Math.abs(ef - es) / es) * 100 : 0;
    const isMAChop = o.useMAChop && emaDiffPct < 0.1;
    const isVWAPDance = o.useVWAPDance && xCount[i] >= 3;
    const isProxChop = (isVWAPChop || isMAChop) && (isNa(erValue) || erValue < 0.5);
    const rawChop = isChoppyInd || isLowEff || isEMAWhip || isVWAPDance || isProxChop;
    const boxHi = get(hhChop, i, 1), boxLo = get(llChop, i, 1);
    const isRangeBreak = !isNa(boxHi) && (c > boxHi + atrL * o.chopBreakATR || c < boxLo - atrL * o.chopBreakATR);
    const p5h = get(push5Hi, i, 1), p5l = get(push5Lo, i, 1);
    const isPushOut = (c > p5h && sBull && c > ef && ef > es) || (c < p5l && sBear && c < ef && ef < es);
    if (isPushOut) { pushDir = c > op ? 1 : -1; pushBar = i; }
    const pushHolds = pushDir !== 0 && !isNa(pushBar) && i - pushBar <= 5 && ((pushDir === 1 && c > ef) || (pushDir === -1 && c < ef));
    if (isRangeBreak || isPushOut) chopHoldLeft = 0;
    else if (rawChop && !pushHolds) chopHoldLeft = o.chopHoldBars + 1;
    else chopHoldLeft = Math.max(0, chopHoldLeft - 1);
    const isChoppyMarket = intraday && chopHoldLeft > 0;
    chopArr[i] = isChoppyMarket;

    const isSqueezeFiring = i > 0 && isSqueeze[i - 1] && !isSqueeze[i];

    // divergence
    const tfDivScale = intraday ? (chartMin <= 5 ? 3 : chartMin <= 15 ? 2 : 1) : 1;
    const scaledDivExpiry = o.divExpiryBars * tfDivScale;
    if (!isNa(pivLow[i])) { prevPivLowPrice = currPivLowPrice; prevPivLowRsi = currPivLowRsi; currPivLowPrice = pivLow[i]; currPivLowRsi = get(rsi14, i, 1); }
    if (!isNa(pivHigh[i])) { prevPivHighPrice = currPivHighPrice; prevPivHighRsi = currPivHighRsi; currPivHighPrice = pivHigh[i]; currPivHighRsi = get(rsi14, i, 1); }
    const rawBullDiv = o.useDivergence && !isNa(pivLow[i]) && !isNa(prevPivLowPrice) && !isNa(prevPivLowRsi) && currPivLowPrice < prevPivLowPrice && currPivLowRsi > prevPivLowRsi;
    const rawBearDiv = o.useDivergence && !isNa(pivHigh[i]) && !isNa(prevPivHighPrice) && !isNa(prevPivHighRsi) && currPivHighPrice > prevPivHighPrice && currPivHighRsi < prevPivHighRsi;
    if (rawBullDiv) lastBullDivBar = i;
    if (rawBearDiv) lastBearDivBar = i;
    const isBullDiv = !isNa(lastBullDivBar) && i - lastBullDivBar <= scaledDivExpiry;
    const isBearDiv = !isNa(lastBearDivBar) && i - lastBearDivBar <= scaledDivExpiry;
    const isBullSweep = !isNa(currPivLowPrice) && l < currPivLowPrice && c > currPivLowPrice && (hh20[i] - currPivLowPrice) >= atrL;
    const isBearSweep = !isNa(currPivHighPrice) && h > currPivHighPrice && c < currPivHighPrice && (currPivHighPrice - ll20[i]) >= atrL;

    const vwLower = vw - 2 * vwapStdev[i], vwUpper = vw + 2 * vwapStdev[i];
    const isAtSupport = c <= vwLower * 1.01 || (c > 0 && c < ema200[i] && Math.abs(c - ema200[i]) / c < 0.005);
    const isAtResistance = c >= vwUpper * 0.99 || (c > 0 && c > ema200[i] && Math.abs(c - ema200[i]) / c < 0.005);
    const isBarVolSpike = v > sma20 * 1.5;

    // dynamic S/R (dot lines)
    if (blueDot[i]) { activeBlueY = l; blueSetBar = i; }
    if (redDot[i]) { activeRedY = h; redSetBar = i; }
    if (!isNa(activeBlueY) && (i - nz(blueSetBar, i) > o.srLevelMaxAge || c < activeBlueY - atrL)) activeBlueY = NaN;
    if (!isNa(activeRedY) && (i - nz(redSetBar, i) > o.srLevelMaxAge || c > activeRedY + atrL)) activeRedY = NaN;
    const isBlueBounceBull = !isNa(activeBlueY) && i > nz(blueSetBar, i) && l <= activeBlueY + srp && c > activeBlueY && (sBull || isHammer) && barVolConfirm;
    const isRedRejectBear = !isNa(activeRedY) && i > nz(redSetBar, i) && h >= activeRedY - srp && c < activeRedY && (sBear || isStar) && barVolConfirm;

    // key level bounce / rejection (V6.1-6.2), 8 levels
    const klInRth = o.showKL && intraday && isRTH[i];
    const klOrReady = klInRth && msOpen[i] >= o.ortMins;
    const klLvl = [klORL[i], klORH[i], klPDL[i], klPDH[i], klPML[i], klPMH[i], klATRDn[i], klATRUp[i]];
    const klAct = [klOrReady, klOrReady, klInRth, klInRth, klInRth, klInRth, klInRth, klInRth];
    const klBullGate = barConfirmed && dvol && clv >= 0.5, klBearGate = barConfirmed && dvol && clv <= 0.5;
    const hiClose = get(hhC20, i, 1), loClose = get(llC20, i, 1);
    const kBullBar = sBull || isHammer || (c > op && c > H1);
    const kBearBar = sBear || isStar || (c < op && c < L1);
    const klB: boolean[] = [], klR: boolean[] = [];
    for (let q = 0; q < 8; q++) {
      const s = kl[q], lvl = klLvl[q], active = klAct[q];
      if (mjo[i]) { s.tests = 0; s.touchBar = NaN; s.fired = false; s.armed = true; }
      const zone = active && !isNa(lvl) && l <= lvl + srp && h >= lvl - srp;
      if (!isNa(lvl) && Math.abs(c - lvl) > o.klRearmAtr * atrL) s.armed = true;
      if (zone && !s.zonePrev && s.armed) { s.tests += 1; s.fired = false; s.armed = false; }
      if (zone) s.touchBar = i;
      const recent = !isNa(s.touchBar) && i - s.touchBar <= 2;
      const bull = active && recent && !s.fired && hiClose > lvl && c > lvl && kBullBar && klBullGate;
      const bear = active && recent && !s.fired && loClose < lvl && c < lvl && kBearBar && klBearGate;
      if (bull || bear) s.fired = true;
      s.zonePrev = zone;
      klB.push(bull); klR.push(bear);
    }
    const klBull = klB.some(Boolean), klBear = klR.some(Boolean);
    const pickName = (hits: boolean[], order: number[]) => {
      let nm = '', also = '';
      for (const q of order) if (hits[q]) { if (nm === '') nm = kl[q].name; else also += (also === '' ? '' : ', ') + kl[q].name; }
      return { nm, also, q: order.find(x => hits[x]) ?? -1 };
    };
    const ORD_BNC = [0, 1, 2, 3, 4, 5, 6, 7];
    const kb = pickName(klB, ORD_BNC), kr = pickName(klR, ORD_BNC);
    const klShort = (nm: string) => (nm === atrDnName || nm === atrUpName ? 'ATR' : nm);
    const klBullDesc = kb.nm === '' ? '' : `Bounce off ${kb.nm} ${px(klLvl[kb.q])}, ${fOrd(kl[kb.q].tests)} test${kb.also === '' ? '' : ` (also ${kb.also})`}`;
    const klBearDesc = kr.nm === '' ? '' : `Rejected at ${kr.nm} ${px(klLvl[kr.q])}, ${fOrd(kl[kr.q].tests)} test${kr.also === '' ? '' : ` (also ${kr.also})`}`;

    // level breakout (V7.2)
    const hiC3p = get(hhC3, i, 1), loC3p = get(llC3, i, 1);
    const volOk = sma20 > 0 && v >= sma20;
    const bkU: boolean[] = [], bkD: boolean[] = [], frD: boolean[] = [], frU: boolean[] = [];
    for (let q = 0; q < 8; q++) {
      const s = kl[q], lvl = klLvl[q], active = klAct[q];
      if (mjo[i]) { s.nUp = 0; s.nDn = 0; }
      if (klR[q]) s.lastRejDn = i;  // rejDn = this level's rejection (bear)
      if (klB[q]) s.lastRejUp = i;
      const sinceDn = isNa(s.lastRejDn) ? NaN : i - s.lastRejDn, sinceUp = isNa(s.lastRejUp) ? NaN : i - s.lastRejUp;
      const fDn = !isNa(sinceDn) && sinceDn >= 1 && sinceDn <= 20, fUp = !isNa(sinceUp) && sinceUp >= 1 && sinceUp <= 20;
      const up = active && !isNa(lvl) && barConfirmed && dvol && c > lvl && hiC3p <= lvl && c > op && clv >= 0.6 && (volOk || fDn) && s.nUp < 2;
      const dn = active && !isNa(lvl) && barConfirmed && dvol && c < lvl && loC3p >= lvl && c < op && clv <= 0.4 && (volOk || fUp) && s.nDn < 2;
      if (up) s.nUp += 1;
      if (dn) s.nDn += 1;
      bkU.push(up); bkD.push(dn); frD.push(fDn); frU.push(fUp);
    }
    const lbkUp = bkU.some(Boolean), lbkDn = bkD.some(Boolean);
    const lu = pickName(bkU, [3, 5, 1, 7, 2, 4, 0, 6]);   // PDH, PMH, ORH, +ATR, PDL, PML, ORL, -ATR
    const ld = pickName(bkD, [2, 4, 0, 6, 3, 5, 1, 7]);   // PDL, PML, ORL, -ATR, PDH, PMH, ORH, +ATR
    const lbkUpDesc = lu.nm === '' ? '' : `Breakout: closed above ${lu.nm} ${px(klLvl[lu.q])}${frD[lu.q] ? ', after it rejected price (failed rejection)' : ''}${lu.also === '' ? '' : ` (also ${lu.also})`}`;
    const lbkDnDesc = ld.nm === '' ? '' : `Breakdown: closed below ${ld.nm} ${px(klLvl[ld.q])}${frU[ld.q] ? ', after it held price (failed bounce)' : ''}${ld.also === '' ? '' : ` (also ${ld.also})`}`;

    // absorption / dry-up / ignition
    const spreadRatio = atrL > 0 ? rng / atrL : 1.0;
    const isAbsBar = spreadRatio < o.absSpreadRatio && v > sma20 * o.absVolMult;
    const atKeySupport = isAtSupport || (!isNa(activeBlueY) && l <= nz(activeBlueY, l) + atrL * 0.5);
    const atKeyResistance = isAtResistance || (!isNa(activeRedY) && h >= nz(activeRedY, h) - atrL * 0.5);
    const isAbsBull = isAbsBar && clv >= 0.45 && atKeySupport;
    const isAbsBear = isAbsBar && clv < 0.45 && atKeyResistance;
    const volDecl2 = v < V1 && V1 < get(V, i, 2);
    const volLow = !isNa(sma20) && sma20 > 0 && v < sma20 * 0.5;
    const isDryBull = volDecl2 && volLow && atKeySupport && c > op && bullCLV;
    const isDryBear = volDecl2 && volLow && atKeyResistance && c < op && bearCLV;
    const isWidest = rng > nz(get(hhSpread5, i, 1), 0);
    const isBullIgn = isBarVolSpike && c > op && (c - op) > rng * 0.5 && c > C1 && c > ef && (isNa(vlt) || vlt < 85) && isWidest;
    const isBearIgn = isBarVolSpike && c < op && (op - c) > rng * 0.5 && c < C1 && c < ef && (isNa(vlt) || vlt < 85) && isWidest;
    const stochOS = nz(bsBlue[i], 999) <= 3, stochOB = nz(bsRed[i], 999) <= 3;
    const isRevIgnBull = stochOS && crossover(C, emaF, i) && sBull && (hh10[i] - l) >= atrL;
    const isRevIgnBear = stochOB && crossunder(C, emaF, i) && sBear && (h - ll10[i]) >= atrL;
    const vpaHighVol = !isNa(sma20) && v > sma20 * o.vpaVolMult;
    const isBullSignalBar = c > op && c > (h + l) / 2 && h - c < rng * 0.3;
    const isBearSignalBar = c < op && c < (h + l) / 2 && c - l < rng * 0.3;
    const priorDecline = C1 < get(C, i, 2) && get(C, i, 2) < get(C, i, 3);
    const priorAdvance = C1 > get(C, i, 2) && get(C, i, 2) > get(C, i, 3);
    const isVwapBounceBull = intraday && l <= vw + atrL * 0.5 && c > vw && (sBull || isHammer) && priorDecline && bullCLV;
    const isVwapBounceBear = intraday && h >= vw - atrL * 0.5 && c < vw && (sBear || isStar) && priorAdvance && bearCLV;

    // VWAP reclaim / loss (V7.4)
    const vwBelow = c < vw, vwAbove = c > vw;
    if (!vwBelow) lastNotBelowVw = i;
    if (!vwAbove) lastNotAboveVw = i;
    vwBelowRun[i] = isNa(lastNotBelowVw) ? 0 : i - lastNotBelowVw;
    vwAboveRun[i] = isNa(lastNotAboveVw) ? 0 : i - lastNotAboveVw;
    const vwrOn = intraday && isRTH[i] && barConfirmed && dvol;
    const isVwapReclaim = vwrOn && get(vwBelowRun, i, 1) >= 5 && vwAbove && c > op && clv >= 0.6;
    const isVwapLoss = vwrOn && get(vwAboveRun, i, 1) >= 5 && vwBelow && c < op && clv <= 0.4;
    const vwrRun = isVwapReclaim ? get(vwBelowRun, i, 1) : isVwapLoss ? get(vwAboveRun, i, 1) : 0;

    // 21 EMA reclaim / loss (V11.6)
    const pb = e21b, pa = e21a;
    e21b = c < es ? e21b + 1 : 0;
    e21a = c > es ? e21a + 1 : 0;
    const isE21Reclaim = barConfirmed && dvol && pb >= 5 && c > es && c > op && clv >= 0.6;
    const isE21Loss = barConfirmed && dvol && pa >= 5 && c < es && c < op && clv <= 0.4;
    const e21Run = isE21Reclaim ? pb : pa;

    // VCP / wedge
    const lh5 = get(hh5, i, 1), ll5p = get(ll5, i, 1);
    const consolAt = (k: number) => {
      const a = get(hh5, k, 1), b = get(ll5, k, 1), r5 = a - b;
      const prev = nz(get(hh5, k, 6) - get(ll5, k, 6), get(localATR, k) * 2);
      return r5 < get(localATR, k) * 1.5 && r5 < prev * 0.75;
    };
    const consolVolLowAt = (k: number) => { const a = get(volSMA5, k, 1), s20 = get(sma20V, k); return !isNa(a) && !isNa(s20) && a < s20 * 0.8; };
    const isVcpBull = consolAt(i - 1) && consolVolLowAt(i - 1) && c > lh5 && sBull && barVolConfirm;
    const isVcpBear = consolAt(i - 1) && consolVolLowAt(i - 1) && c < ll5p && sBear && barVolConfirm;
    const L2 = get(L, i, 2), L3 = get(L, i, 3), H2 = get(H, i, 2), H3 = get(H, i, 3);
    const flatLows = Math.abs(L1 - L3) < atrL * 0.3 || Math.abs(L1 - L2) < atrL * 0.3;
    const lowerHighs = H1 < H2 && H2 <= nz(H3, H2);
    const isWedgeBull = flatLows && lowerHighs && c > H1 && sBull && barVolConfirm;
    const flatHighs = Math.abs(H1 - H3) < atrL * 0.3 || Math.abs(H1 - H2) < atrL * 0.3;
    const higherLows = L1 > L2 && L2 >= nz(L3, L2);
    const isWedgeBear = flatHighs && higherLows && c < L1 && sBear && barVolConfirm;

    // legs
    const bullStruct = c > ema50[i], bearStruct = c < ema50[i];
    if (bullStruct) {
      if (!isNa(legPivHigh[i]) && (isNa(lastBullSwingHigh) || legPivHigh[i] > lastBullSwingHigh)) { lastBullSwingHigh = legPivHigh[i]; bullLegs = 0; }
      if (!isNa(legPivLow[i]) && !isNa(lastBullSwingHigh)) bullLegs = Math.min(bullLegs + 1, 2);
    } else { lastBullSwingHigh = NaN; bullLegs = 0; }
    if (bearStruct) {
      if (!isNa(legPivLow[i]) && (isNa(lastBearSwingLow) || legPivLow[i] < lastBearSwingLow)) { lastBearSwingLow = legPivLow[i]; bearLegs = 0; }
      if (!isNa(legPivHigh[i]) && !isNa(lastBearSwingLow)) bearLegs = Math.min(bearLegs + 1, 2);
    } else { lastBearSwingLow = NaN; bearLegs = 0; }

    const vol5Avg = get(volSMA5, i, 1);
    const isVolSurge = !isNa(vol5Avg) && vol5Avg > 0 && v >= vol5Avg * 3.0;
    const isVolSurgeBull = isVolSurge && sBull, isVolSurgeBear = isVolSurge && sBear;
    const isEmaCrossBull = o.showEMAX && crossover(emaXF, emaXS, i);
    const isEmaCrossBear = o.showEMAX && crossunder(emaXF, emaXS, i);

    // ---- basics read (V8.0 / V9.0 / V11.9) ----
    const bsHi3 = get(hhC3, i, 1), bsLo3 = get(llC3, i, 1);
    if (c > bsHi3) bsPA = 1; else if (c < bsLo3) bsPA = -1;
    const bsMA = c > ef && c > es ? 1 : c < ef && c < es ? -1 : 0;
    const bsVW = !intraday ? 0 : c > vw ? 1 : c < vw ? -1 : 0;
    const bsUpVol = upCnt[i] > 0 ? upVolSum[i] / upCnt[i] : 0, bsDnVol = dnCnt[i] > 0 ? dnVolSum[i] / dnCnt[i] : 0;
    const bsVOL = bsUpVol > bsDnVol ? 1 : bsDnVol > bsUpVol ? -1 : 0;
    const bsBull = (bsPA === 1 ? 1 : 0) + (bsMA === 1 ? 1 : 0) + (bsVW === 1 ? 1 : 0) + (bsVOL === 1 ? 1 : 0);
    const bsBear = (bsPA === -1 ? 1 : 0) + (bsMA === -1 ? 1 : 0) + (bsVW === -1 ? 1 : 0) + (bsVOL === -1 ? 1 : 0);
    const bsMax = intraday ? 4 : 3, bsNeed = bsMax - 1;
    let bsGo = false, bsStp = false;
    if (bsBull >= bsNeed && bsDir !== 1) { bsDir = 1; bsGo = true; }
    else if (bsBear >= bsNeed && bsDir !== -1) { bsDir = -1; bsStp = true; }
    const bsHi10 = get(hh10, i, 1), bsLo10 = get(ll10, i, 1);
    let bsGoSig = false, bsStpSig = false;
    if (bsGo || bsStp) bsSigDir = 0;
    if (bsDir === 1 && bsBull >= bsNeed && c > bsHi10 && bsSigDir !== 1) { bsSigDir = 1; bsGoSig = true; }
    else if (bsDir === -1 && bsBear >= bsNeed && c < bsLo10 && bsSigDir !== -1) { bsSigDir = -1; bsStpSig = true; }
    bsDirArr[i] = bsDir; bsUpArr[i] = bsBull; bsDnArr[i] = bsBear;

    // ---- CNF (confluence score) ----
    const stackBull = ef > es && es > ema50[i], stackBear = ef < es && es < ema50[i];
    const pTrend = stackBull ? 15 : stackBear ? -15 : ef > es ? 10 : ef < es ? -10 : 0;
    // Daily trend: +15 when the 50-day is above the 200-day, nothing when below (owner, 11 Dec 2026: "drop the daily trend
    // penalty from CNF"). The Pine's -15 held CNF at 70 or under all day on SOXL / TSLA, so GO!! almost never showed.
    const pMacro = macroT === 1 ? 15 : 0;
    const mh = macd.hist[i], ml = macd.line[i], msg = macd.sig[i];
    const pMacd = mh > 0 ? (ml > msg ? 15 : 10) : mh < 0 ? (ml < msg ? -15 : -10) : 0;
    const pMf = mf >= 60 ? 15 : mf >= 50 ? 10 : mf <= 40 ? -15 : mf < 50 ? -10 : 0;
    const pVtr = vtr >= 60 ? 15 : vtr >= 50 ? 10 : vtr <= 40 ? -15 : vtr < 50 ? -10 : 0;
    const pVwap = !intraday ? 0 : c > vw ? 10 : c < vw ? -10 : 0;
    const recentBlue = nz(bsBlue[i], 999) <= 5, recentRed = nz(bsRed[i], 999) <= 5;
    const pStoch = recentBlue ? 10 : recentRed ? -10 : 0;
    const pDiv = isBullDiv ? 5 : isBearDiv ? -5 : 0;
    const cnf = Math.max(-100, Math.min(100, pTrend + pMacro + pMacd + pMf + pVtr + pVwap + pStoch + pDiv));
    cnfArr[i] = cnf; cnfHistory[i] = cnf;

    // ---- failed breakout ----
    let isFailBull = false, isFailBear = false;
    if (!isNa(breakoutRefBar) && breakoutRefDir !== 0) {
      const bs = i - breakoutRefBar;
      if (bs >= 1 && bs <= o.failBoWindow) {
        if (breakoutRefDir === 1 && c < breakoutRefLow && barVolConfirm) { isFailBull = true; breakoutRefDir = 0; }
        if (breakoutRefDir === -1 && c > breakoutRefHigh && barVolConfirm) { isFailBear = true; breakoutRefDir = 0; }
      }
      if (bs > o.failBoExpiry) breakoutRefDir = 0;
    }

    // ---- MST setup inputs ----
    const validLong = ((isBullSignalBar || isHammer) || mh > 0) && (!o.useDivGate || isBullDiv) && (!o.useLocGate || isAtSupport) && c > vw;
    const validShort = ((isBearSignalBar || isStar) || mh < 0) && (!o.useDivGate || isBearDiv) && (!o.useLocGate || isAtResistance) && c < vw;
    const trendBullPA = bullLegs === 2 && isBullSignalBar && bullStruct && macroT === 1 && (isNa(vlt) || vlt < 80);
    const revBullPA = isBullSweep && isAtSupport && vpaHighVol;
    const anyBullPA = (trendBullPA || revBullPA) && !isChoppyMarket && vtr >= 50;
    const trendBearPA = bearLegs === 2 && isBearSignalBar && bearStruct && macroT === -1 && (isNa(vlt) || vlt < 80);
    const revBearPA = isBearSweep && isAtResistance && vpaHighVol;
    const anyBearPA = (trendBearPA || revBearPA) && !isChoppyMarket && vtr <= 50;
    const isWhipsaw = mstFlipCount >= 3;
    const atrRatio = baselineATR[i] > 0 ? microATR[i] / baselineATR[i] : 1.0;

    // 3-bar coil (also the barcolor)
    const coilSpanHi = Math.max(h, H1, H2), coilSpanLo = Math.min(l, L1, L2);
    const coilCore = Math.min(h, H1) > Math.max(l, L1) && Math.min(H1, H2) > Math.max(L1, L2) && !isNa(baselineATR[i]) && coilSpanHi - coilSpanLo <= baselineATR[i] * o.coilMaxATR;
    if (o.showCoils && coilCore) barColor[i] = c >= op ? C_COIL_UP : C_COIL_DN;
    const coilFresh = !isNa(lastCoilBar) && i - lastCoilBar <= 3;
    const coilBreakVol = barConfirmed && barRVOL > 1.0 && dvol;
    const isCoilBull = coilFresh && c > lastCoilHi && C1 <= lastCoilHi && coilBreakVol && bullCLV;
    const isCoilBear = coilFresh && c < lastCoilLo && C1 >= lastCoilLo && coilBreakVol && bearCLV;
    if (isCoilBull || isCoilBear) { coilBreakLvl = isCoilBull ? lastCoilHi : lastCoilLo; lastCoilBar = NaN; }
    if (coilCore) { lastCoilHi = coilSpanHi; lastCoilLo = coilSpanLo; lastCoilBar = i; }

    // power bar (V6.7)
    const isPowerBull = barConfirmed && isVolSurge && rng > 0 && (c - op) >= rng * 0.7 && (c - l) >= rng * 0.8;
    const isPowerBear = barConfirmed && isVolSurge && rng > 0 && (op - c) >= rng * 0.7 && (h - c) >= rng * 0.8;
    // washout (V6.8)
    const washCap = sma20 > 0 && hhV6[i] >= sma20 * 1.5;
    const washVol = sma20 > 0 && v >= sma20;
    const isWashBull = barConfirmed && dvol && ll3[i] === ll30[i] && (hh30[i] - ll3[i]) >= 3 * atrL && c > get(hh3, i, 1) && c > op && clv >= 0.6 && washVol && washCap && (isNa(lastWashLo) || ll3[i] !== lastWashLo);
    const isWashBear = barConfirmed && dvol && hh3[i] === hh30[i] && (hh3[i] - ll30[i]) >= 3 * atrL && c < get(ll3, i, 1) && c < op && clv <= 0.4 && washVol && washCap && (isNa(lastWashHi) || hh3[i] !== lastWashHi);
    if (isWashBull) lastWashLo = ll3[i];
    if (isWashBear) lastWashHi = hh3[i];

    // day high / low
    if (mjo[i]) { rthLo = l; rthHi = h; }
    else if (isRTH[i]) { rthLo = Math.min(nz(rthLo, l), l); rthHi = Math.max(nz(rthHi, h), h); }
    rthHiArr[i] = rthHi; rthLoArr[i] = rthLo;
    if (mjo[i] || rthHi > get(rthHiArr, i, 1)) lastHiChange = i;
    if (mjo[i] || rthLo < get(rthLoArr, i, 1)) lastLoChange = i;
    sinceHiArr[i] = isNa(lastHiChange) ? NaN : i - lastHiChange;
    sinceLoArr[i] = isNa(lastLoChange) ? NaN : i - lastLoChange;
    const pHi = get(rthHiArr, i, 1), pLo = get(rthLoArr, i, 1);
    const dayOk = o.showKL && intraday && isRTH[i] && !mjo[i] && barConfirmed && dvol && sma20 > 0 && v >= sma20;
    const dayBkU = dayOk && !isNa(pHi) && nz(get(sinceHiArr, i, 1)) >= 3 && c > pHi && c > op && clv >= 0.6;
    const dayBkD = dayOk && !isNa(pLo) && nz(get(sinceLoArr, i, 1)) >= 3 && c < pLo && c < op && clv <= 0.4;

    // red / blue dot line break (V10.3)
    const dotOk = (intraday ? isRTH[i] : true) && barConfirmed && dvol && sma20 > 0 && v >= sma20;
    const dotBkU = dotOk && rdOpen && !redDot[i] && c > rdLvl && c > op && clv >= 0.6;
    const dotBkD = dotOk && bdOpen && !blueDot[i] && c < bdLvl && c < op && clv <= 0.4;
    const dotBkHi = rdLvl, dotBkLo = bdLvl;
    if (isConfirmed && rdOpen && c > rdLvl) rdOpen = false;
    if (isConfirmed && bdOpen && c < bdLvl) bdOpen = false;
    if (redDot[i]) { rdLvl = h; rdOpen = true; }
    if (blueDot[i]) { bdLvl = l; bdOpen = true; }
    const dotRdLive = rdOpen ? rdLvl : NaN, dotBdLive = bdOpen ? bdLvl : NaN;

    // BDRD lines on 5m / 15m / 45m / 65m / D / W (V10.4)
    const mU: boolean[] = [], mD: boolean[] = [], mR: boolean[] = [], mB: boolean[] = [];
    const mA: number[] = [], mC: number[] = [], mP: number[] = [], mQ: number[] = [];
    const lineOk = (intraday ? isRTH[i] : true) && barConfirmed && dvol;
    for (const s of mtf) {
      const hh_ = s.h, k = hh_ ? hh_.ref[i] : -1;
      const live = !!hh_;
      const hb = k >= 0 ? hh_!.dots.blue[k] : false, hs = k >= 0 ? hh_!.dots.red[k] : false;
      const hH = k >= 0 ? hh_!.hb[k].h : NaN, hL = k >= 0 ? hh_!.hb[k].l : NaN;
      const newS = live && hs && !s.hsPrev, newB = live && hb && !s.hbPrev;
      const up = lineOk && volOk && s.rdOn && c > s.rd && c > op && clv >= 0.6;
      const dn = lineOk && volOk && s.bdOn && c < s.bd && c < op && clv <= 0.4;
      const rej = lineOk && s.rdOn && !s.rdUsed && h >= s.rd - atrL * 0.5 && c < s.rd && (sBear || isStar);
      const bnc = lineOk && s.bdOn && !s.bdUsed && l <= s.bd + atrL * 0.5 && c > s.bd && (sBull || isHammer);
      const rdNow = s.rd, bdNow = s.bd;
      if (rej) s.rdUsed = true;
      if (bnc) s.bdUsed = true;
      if (s.rdOn && c < s.rd - atrL) s.rdUsed = false;
      if (s.bdOn && c > s.bd + atrL) s.bdUsed = false;
      if (isConfirmed && s.rdOn && c > s.rd) s.rdOn = false;
      if (isConfirmed && s.bdOn && c < s.bd) s.bdOn = false;
      if (newS) { s.rd = hH; s.rdOn = true; s.rdUsed = false; }
      if (newB) { s.bd = hL; s.bdOn = true; s.bdUsed = false; }
      s.hsPrev = hs; s.hbPrev = hb;
      mU.push(up); mD.push(dn); mR.push(rej); mB.push(bnc);
      mA.push(s.rdOn ? s.rd : NaN); mC.push(s.bdOn ? s.bd : NaN); mP.push(rdNow); mQ.push(bdNow);
    }
    const g = glb[i];
    const glbUp = (intraday ? isRTH[i] : true) && barConfirmed && dvol && !isNa(g) && c > g && C1 <= g && c > op && clv >= 0.6 && v >= sma20;
    // f_nm priority: GLB, W, D, 65m, 45m, 15m, 5m
    const firstHit = (hits: boolean[], prices: number[], kind: string, withGlb: boolean) => {
      if (withGlb && glbUp) return `GLB ${px(g)}`;
      for (let q = 5; q >= 0; q--) if (hits[q]) return `${mtfNames[q]} ${kind} ${px(prices[q])}`;
      return '';
    };
    const mtfNmU = firstHit(mU, mP, 'RD', true), mtfNmD = firstHit(mD, mQ, 'BD', false);
    const mtfNmR = firstHit(mR, mP, 'RD', false), mtfNmB = firstHit(mB, mQ, 'BD', false);
    const mtfBkU = mtfNmU !== '', mtfBkD = mtfNmD !== '', mtfRej = mtfNmR !== '', mtfBnc = mtfNmB !== '';
    const fnr = (best: number, lvl: number, above: boolean) => (isNa(lvl) ? best : above ? (lvl > c && (isNa(best) || lvl < best) ? lvl : best) : (lvl < c && (isNa(best) || lvl > best) ? lvl : best));
    let nextUp = NaN, nextDn = NaN;
    for (const lv of [...mA, ...mC, g]) { nextUp = fnr(nextUp, lv, true); nextDn = fnr(nextDn, lv, false); }

    // CTT OR Levels' signals + 3/10 Anti (V10.4)
    if (mjo[i]) { orbU = orbD = momU = momD = failU = failD = false; }
    const rth = intraday && isRTH[i] && barConfirmed && dvol;
    const oU = rth && msOpen[i] >= o.ortMins && !orbU && !isNa(klORH[i]) && c > klORH[i];
    const oD = rth && msOpen[i] >= o.ortMins && !orbD && !isNa(klORL[i]) && c < klORL[i];
    const bU = rth && !momU && klOpen[i] > klPDH[i] && c > klPMH[i] && c > op && (h - c) <= body / 2 && v >= sma20 * 3;
    const bD = rth && !momD && klOpen[i] < klPDL[i] && c < klPML[i] && c < op && (c - l) <= body / 2 && v >= sma20 * 3;
    const fD = rth && momU && !failU && c < klPMH[i];
    const fU = rth && momD && !failD && c > klPML[i];
    const swLo = get(ll10, i, 1), swHi = get(hh10, i, 1);
    const spr = rth && !isNa(swLo) && l < swLo && c > swLo && c > op && v >= sma20 * 1.5 && (isNa(lastSpr) || i - lastSpr > 10);
    const rjt = rth && !isNa(swHi) && h > swHi && c < swHi && c < op && v >= sma20 * 1.5 && (isNa(lastRej) || i - lastRej > 10);
    const antiU = barConfirmed && dvol && orSlow[i] > get(orSlow, i, 1) && fallingAt(orFast, i - 1, 2) && orFast[i] > get(orFast, i, 1);
    const antiD = barConfirmed && dvol && orSlow[i] < get(orSlow, i, 1) && risingAt(orFast, i - 1, 2) && orFast[i] < get(orFast, i, 1);
    if (oU) orbU = true;
    if (oD) orbD = true;
    if (bU) momU = true;
    if (bD) momD = true;
    if (fD) failU = true;
    if (fU) failD = true;
    if (spr && isConfirmed) lastSpr = i;
    if (rjt && isConfirmed) lastRej = i;
    const orNmU = bU ? "Opening breakout: gapped over yesterday's high, closed above the pre-market high" : oU ? 'Opening range breakout: first close above ORH' : spr ? 'Spring: dipped under the 10-bar low and closed back above it' : fU ? 'Failed breakdown: back above the pre-market low' : antiU ? '3/10 Anti: slow line rising, fast line hooked up' : '';
    const orNmD = bD ? "Opening breakdown: gapped under yesterday's low, closed below the pre-market low" : oD ? 'Opening range breakdown: first close below ORL' : rjt ? 'Reject: poked over the 10-bar high and closed back below it' : fD ? 'Failed breakout: back below the pre-market high' : antiD ? '3/10 Anti: slow line falling, fast line hooked down' : '';
    const chtUp = mtfBnc || orNmU !== '', chtDn = mtfRej || orNmD !== '';
    const chtUpNm = mtfBnc ? `Bounce off the ${mtfNmB}` : orNmU;
    const chtDnNm = mtfRej ? `Rejected at the ${mtfNmR}` : orNmD;
    for (const lv of [klORH[i], klORL[i], klPDH[i], klPDL[i], klPMH[i], klPML[i], klATRUp[i], klATRDn[i], dotRdLive, dotBdLive, rthHi, rthLo, intraday ? vw : NaN]) {
      nextUp = fnr(nextUp, lv, true); nextDn = fnr(nextDn, lv, false);
    }
    const lbkXUp = mtfBkU && !dotBkU ? `Breakout: closed above the ${mtfNmU}` : dotBkU ? `Breakout: closed above the red dot line ${px(dotBkHi)}${dayBkU ? ` and the day's high ${px(pHi)}` : ''}` : `Breakout: closed above the day's high ${px(pHi)}`;
    const lbkXDn = mtfBkD && !dotBkD ? `Breakdown: closed below the ${mtfNmD}` : dotBkD ? `Breakdown: closed below the blue dot line ${px(dotBkLo)}${dayBkD ? ` and the day's low ${px(pLo)}` : ''}` : `Breakdown: closed below the day's low ${px(pLo)}`;

    // early day-extreme reversal (V7.2)
    const dxLo5 = ll5[i], dxHi5 = hh5[i];
    const dxrWindow = intraday && isRTH[i] && msOpen[i] >= 2 && msOpen[i] < 90;
    const isDxrBull = dxrWindow && barConfirmed && dvol && dxLo5 === ll20[i] && dxLo5 <= rthLo && c > Math.max(H1, H2) && c > op && (isNa(lastDxrLo) || dxLo5 !== lastDxrLo);
    const isDxrBear = dxrWindow && barConfirmed && dvol && dxHi5 === hh20[i] && dxHi5 >= rthHi && c < Math.min(L1, L2) && c < op && (isNa(lastDxrHi) || dxHi5 !== lastDxrHi);
    if (isDxrBull) lastDxrLo = dxLo5;
    if (isDxrBear) lastDxrHi = dxHi5;

    // day low / high as live levels (V7.3)
    const dlhOn = o.showKL && intraday && isRTH[i];
    const dlhBullBar = (sBull || isHammer || (c > op && c > H1)) && klBullGate;
    const dlhBearBar = (sBear || isStar || (c < op && c < L1)) && klBearGate;
    const dx = dayExt.map((s, q) => {
      const ext = q === 0 ? rthLo : rthHi, p = q === 0 ? l : h, sd = s.sd, holdBar = q === 0 ? dlhBullBar : dlhBearBar;
      if (mjo[i]) { s.lvl = NaN; s.tests = 0; s.armed = false; s.fired = false; s.touchBar = NaN; s.beyond = 0; s.flush = NaN; }
      let zone = false, newTest = false, hold = false;
      if (dlhOn && !isNa(ext)) {
        if (!isNa(s.lvl)) {
          zone = (p - s.lvl) * sd <= srp;
          s.beyond = (c - s.lvl) * sd < -srp ? s.beyond + 1 : 0;
          if (s.beyond >= 5) { s.lvl = NaN; s.tests = 0; s.armed = false; s.touchBar = NaN; s.beyond = 0; zone = false; }
          else {
            if (zone && s.armed) { s.tests += 1; s.fired = false; s.armed = false; s.flush = p; newTest = true; }
            if (zone && s.tests > 0) { s.touchBar = i; s.flush = sd === 1 ? Math.min(nz(s.flush, p), p) : Math.max(nz(s.flush, p), p); }
            hold = s.tests >= 2 && !s.fired && !isNa(s.touchBar) && i - s.touchBar <= 2 && (c - s.lvl) * sd > 0 && holdBar;
            if (hold) s.fired = true;
          }
        }
        const lvlOut = s.lvl;
        if ((p - ext) * sd > srp && (c - ext) * sd > o.klRearmAtr * atrL) { s.lvl = ext; s.armed = true; }
        return { hold, heads: zone && s.tests >= 1 && !s.fired && !hold, newTest, tests: s.tests, lvl: lvlOut, flush: s.flush };
      }
      return { hold: false, heads: false, newTest: false, tests: s.tests, lvl: s.lvl, flush: s.flush };
    });
    const lod = dx[0], hod = dx[1];
    const lodDesc = `Day low ${px(lod.lvl)} held, ${fOrd(lod.tests)} retest${!isNa(lod.flush) && lod.flush < lod.lvl ? ` (flushed to ${px(lod.flush)} and closed back above)` : ''}`;
    const hodDesc = `Day high ${px(hod.lvl)} rejected, ${fOrd(hod.tests)} retest${!isNa(hod.flush) && hod.flush > hod.lvl ? ` (poked to ${px(hod.flush)} and closed back below)` : ''}`;

    // bull / bear flag (V7.2)
    const poleHi10 = hh10[i], poleLo10 = ll10[i];
    const flOn = !intraday || isRTH[i];
    let isFlagBull = false;
    if (!isNa(flTop) && flN >= 3 && !flDone) {
      isFlagBull = flOn && barConfirmed && dvol && (flTop - flLo) <= 0.5 * (flTop - flBase) && c > flHi && c > op && clv >= 0.6 && v > (flVol / flN) * 1.2;
    }
    if (isFlagBull) { flBrkLvl = flHi; flDone = true; }
    if (!flOn || mjo[i]) flTop = NaN;
    else if (isNa(flTop) || h > flTop) {
      if (h >= poleHi10 && (h - poleLo10) >= 3 * atrL) { flTop = h; flBase = poleLo10; flN = 0; flHi = NaN; flLo = NaN; flVol = 0; flDone = false; }
      else flTop = NaN;
    } else {
      flN += 1; flHi = isNa(flHi) ? h : Math.max(flHi, h); flLo = isNa(flLo) ? l : Math.min(flLo, l); flVol += v;
      if (flN > 15 || (flTop - flLo) > 0.5 * (flTop - flBase)) flTop = NaN;
    }
    let isFlagBear = false;
    if (!isNa(bfBot) && bfN >= 3 && !bfDone) {
      isFlagBear = flOn && barConfirmed && dvol && (bfHi - bfBot) <= 0.5 * (bfBase - bfBot) && c < bfLo && c < op && clv <= 0.4 && v > (bfVol / bfN) * 1.2;
    }
    if (isFlagBear) { bfBrkLvl = bfLo; bfDone = true; }
    if (!flOn || mjo[i]) bfBot = NaN;
    else if (isNa(bfBot) || l < bfBot) {
      if (l <= poleLo10 && (poleHi10 - l) >= 3 * atrL) { bfBot = l; bfBase = poleHi10; bfN = 0; bfHi = NaN; bfLo = NaN; bfVol = 0; bfDone = false; }
      else bfBot = NaN;
    } else {
      bfN += 1; bfHi = isNa(bfHi) ? h : Math.max(bfHi, h); bfLo = isNa(bfLo) ? l : Math.min(bfLo, l); bfVol += v;
      if (bfN > 15 || (bfHi - bfBot) > 0.5 * (bfBase - bfBot)) bfBot = NaN;
    }

    const trendUpNow = c > ef && c > es && ef > get(emaF, i, 1) && es > get(emaSl, i, 1);
    const trendDnNow = c < ef && c < es && ef < get(emaF, i, 1) && es < get(emaSl, i, 1);

    // ---- f_mstChain (V8.1): which setup MST shows on this bar ----
    let eng = '', side = 0, ignFull = false;
    const set = (e: string, s: number) => { eng = e; side = s; };
    if (isFailBull && barConfirmed) set('FAIL', -1);
    else if (isFailBear && barConfirmed) set('FAIL', 1);
    else if (vmBrkDir === 1 && barConfirmed) set('SQB', 1);
    else if (vmBrkDir === -1 && barConfirmed) set('SQB', -1);
    else if (lbkUp || dayBkU || dotBkU || mtfBkU) set('LBK', 1);
    else if (lbkDn || dayBkD || dotBkD || mtfBkD) set('LBK', -1);
    else if (isVwapReclaim) set('VWR', 1);
    else if (isVwapLoss) set('VWR', -1);
    else if (isE21Reclaim) set('E21', 1);
    else if (isE21Loss) set('E21', -1);
    else if (isPowerBull) set('PWR', 1);
    else if (isPowerBear) set('PWR', -1);
    else if (isWashBull) set('WSH', 1);
    else if (isWashBear) set('WSH', -1);
    else if (lod.hold) set('DLH', 1);
    else if (hod.hold) set('DLH', -1);
    else if (isDxrBull) set('DXR', 1);
    else if (isDxrBear) set('DXR', -1);
    else if (klBull && barConfirmed) set('LVL', 1);
    else if (klBear && barConfirmed) set('LVL', -1);
    else if (chtUp) set('CHT', 1);
    else if (chtDn) set('CHT', -1);
    else if (isSqueezeFiring && barConfirmed && barVolConfirm && !isWhipsaw && ((sqzMom[i] > 0 && bullCLV) || (sqzMom[i] < 0 && bearCLV))) {
      if (sqzMom[i] > 0 && bullCLV) set('SQZ', 1); else if (sqzMom[i] < 0 && bearCLV) set('SQZ', -1);
    }
    else if (isOrbBull && bullQuality && !isWhipsaw) set('ORB', 1);
    else if (isOrbBear && bearQuality && !isWhipsaw) set('ORB', -1);
    else if (isBlueBounceBull && bullQuality && !isWhipsaw) set('DSR', 1);
    else if (isRedRejectBear && bearQuality && !isWhipsaw) set('DSR', -1);
    else if (isVwapBounceBull && bullQuality && !isWhipsaw) set('VWP', 1);
    else if (isVwapBounceBear && bearQuality && !isWhipsaw) set('VWP', -1);
    else if (isVcpBull && bullQuality && !isWhipsaw) set('VCP', 1);
    else if (isVcpBear && bearQuality && !isWhipsaw) set('VCP', -1);
    else if (isFlagBull && !isWhipsaw) set('FLG', 1);
    else if (isFlagBear && !isWhipsaw) set('FLG', -1);
    else if (isWedgeBull && bullQuality && !isWhipsaw) set('WDG', 1);
    else if (isWedgeBear && bearQuality && !isWhipsaw) set('WDG', -1);
    else if (isCoilBull && !isWhipsaw) set('COIL', 1);
    else if (isCoilBear && !isWhipsaw) set('COIL', -1);
    else if (isRevIgnBull && bullQuality && !isWhipsaw) set('REV', 1);
    else if (isRevIgnBear && bearQuality && !isWhipsaw) set('REV', -1);
    else if (isAbsBull && barConfirmed && !isWhipsaw) set('ABS', 1);
    else if (isAbsBear && barConfirmed && !isWhipsaw) set('ABS', -1);
    else if (isDryBull && barConfirmed && !trendDnNow) set('DRY', 1);
    else if (isDryBear && barConfirmed && !trendUpNow) set('DRY', -1);
    else if (isVolSurgeBull && barConfirmed && !isWhipsaw) set('VOL', 1);
    else if (isVolSurgeBear && barConfirmed && !isWhipsaw) set('VOL', -1);
    else if (isEmaCrossBull && barConfirmed && !isWhipsaw) set('EMA', 1);
    else if (isEmaCrossBear && barConfirmed && !isWhipsaw) set('EMA', -1);
    else if (bsGoSig && barConfirmed) set('BAS', 1);
    else if (bsStpSig && barConfirmed) set('BAS', -1);
    else if (isChoppyMarket) { /* CHP: not a setup */ }
    else if (isBullIgn && bullQuality && !isWhipsaw) { set('IGN', 1); ignFull = atrRatio > o.atrExpansionMult && !isAuction; }
    else if (isBearIgn && bearQuality && !isWhipsaw) { set('IGN', -1); ignFull = atrRatio > o.atrExpansionMult && !isAuction; }
    else if ((anyBullPA && bullQuality) || (alignBuy && validLong && vpaHighVol && bullQuality)) set('PA', 1);
    else if ((anyBearPA && bearQuality) || (alignSell && validShort && vpaHighVol && bearQuality)) set('PA', -1);

    let isSetup = eng !== '';
    const clear = () => { isSetup = false; side = 0; eng = ''; };
    // V11.0: 15m+ charts wait for the bar to close
    if (!liveFire && !isConfirmed) clear();
    // V11.3 / V11.5: the dot top / bottom read
    const rdAgo = nz(bsRed[i], 999), bdAgo = nz(bsBlue[i], 999);
    if (dotRead === -1 && (c > rdDotHi[i] || bsPA === 1)) dotRead = 0;
    if (dotRead === 1 && (c < bdDotLo[i] || bsPA === -1)) dotRead = 0;
    if (rdAgo <= 10 && rdAgo < bdAgo && !isNa(rdDotHi[i]) && c < rdDotHi[i] && bsPA === -1) dotRead = -1;
    if (bdAgo <= 10 && bdAgo < rdAgo && !isNa(bdDotLo[i]) && c > bdDotLo[i] && bsPA === 1) dotRead = 1;
    const topRead = dotRead === -1, botRead = dotRead === 1;
    if (isSetup && eng !== 'LBK' && ((side === 1 && topRead) || (side === -1 && botRead))) clear();
    const rdLid = !isNa(dotRdLive) && rdAgo <= 10 && dotRdLive > c && dotRdLive - c <= atrL;
    const bdFloor = !isNa(dotBdLive) && bdAgo <= 10 && dotBdLive < c && c - dotBdLive <= atrL;
    if (isSetup && eng !== 'LBK' && ((side === 1 && rdLid) || (side === -1 && bdFloor))) clear();

    /* No GO against the basics (owner, 22 Dec 2026, SOXL 1m: "VPCI is telling me to go but all other signals say dont" -> "Hold it back"):
       with 3 or 4 of them down (all 3 on daily / weekly) MST shows its arrows instead, whatever the setup. TapeDeck only, not in the
       Pine. It hides day-low bounces too; not shown to improve results. STP works the same way round (owner, 22 Dec: "Build both"). */
    const goHeld = bsBear >= 3, stpHeld = bsBull >= 3;
    if (isSetup && ((side === 1 && goHeld) || (side === -1 && stpHeld))) clear();

    const bull = side === 1;
    const setupStr = (): string => {
      switch (eng) {
        case 'FAIL': return 'Reversal: failed breakout trap';
        case 'SQZ': return 'Breakout: squeeze';
        case 'ORB': return 'Breakout: opening range';
        case 'LVL': return bull ? klBullDesc : klBearDesc;
        case 'DSR': return bull ? `Bounce off the blue dot line ${px(activeBlueY)}` : `Rejected at the red dot line ${px(activeRedY)}`;
        case 'VWP': return bull ? 'Bounce off VWAP' : 'Rejected at VWAP';
        case 'VCP': return 'VCP breakout: volatility contraction';
        case 'WDG': return 'Breakout: wedge / triangle';
        case 'COIL': return `Breakout: 3-bar coil ${bull ? 'high ' : 'low '}${px(coilBreakLvl)}`;
        case 'REV': return 'Reversal: stochastic turn';
        case 'SQB': return `Squeeze release: closed ${bull ? `above the squeeze high ${px(sqHiPrev)}` : `below the squeeze low ${px(sqLoPrev)}`} after ${sqBarsPrev} bars`;
        case 'CHT': return bull ? chtUpNm : chtDnNm;
        case 'LBK': return bull ? (lbkUpDesc !== '' ? lbkUpDesc : lbkXUp) : (lbkDnDesc !== '' ? lbkDnDesc : lbkXDn);
        case 'DLH': return bull ? lodDesc : hodDesc;
        case 'BAS': return `Basics lined up: ${bull ? bsBull : bsBear} of ${bsMax}${bull ? ' up and price broke its 10-bar high' : ' down and price broke its 10-bar low'}`;
        case 'E21': return `${bull ? '21 EMA reclaim: closed above the 21 EMA ' : '21 EMA lost: closed below the 21 EMA '}${px(es)} after ${e21Run} closes ${bull ? 'below it' : 'above it'}${intraday ? (c < vw ? `. VWAP ${px(vw)} is still above` : c > vw ? `. VWAP ${px(vw)} is below` : '') : ''}`;
        case 'VWR': return `${bull ? 'VWAP reclaim: closed above VWAP ' : 'VWAP lost: closed below VWAP '}${px(vw)} after ${vwrRun} closes ${bull ? 'below' : 'above'}`;
        case 'DXR': return bull ? `Reversal: today's low ${px(lastDxrLo)} before 11:00, closed above the last 2 highs` : `Reversal: today's high ${px(lastDxrHi)} before 11:00, closed below the last 2 lows`;
        case 'FLG': return bull ? `Bull flag: closed above the flag high ${px(flBrkLvl)}` : `Bear flag: closed below the flag low ${px(bfBrkLvl)}`;
        case 'WSH': return bull ? `Reversal: washout low ${px(lastWashLo)}, closed above the last 3 bars` : `Reversal: blow-off high ${px(lastWashHi)}, closed below the last 3 bars`;
        case 'ABS': return 'Reversal: institutional absorption';
        case 'DRY': return 'Bounce: volume dry-up at a key level';
        case 'VOL': return 'Momentum: volume surge (3x)';
        case 'PWR': return `Power bar: ${fHash(vol5Avg > 0 ? v / vol5Avg : NaN, 1)}x the last 5 bars' volume, closed at the ${bull ? 'high' : 'low'}`;
        case 'IGN': return ignFull ? 'Strong momentum, range expanding' : 'Momentum, range not expanding yet (or first / last 15 min)';
        case 'EMA': return `EMA cross (${o.emaXFast}/${o.emaXSlow})`;
        case 'PA': return 'Momentum: structure / MACD';
        default: return '';
      }
    };
    const activeSetupStr = isSetup ? setupStr() : '';

    // stars (alert / marker detail)
    let stars = 0;
    if (isSetup) {
      if (bull) stars = (barRVOL >= 1.5 ? 1 : 0) + (c > ef && ef > es ? 1 : 0) + (macroT === 1 ? 1 : 0) + (vtr >= 60 ? 1 : 0) + (mf >= 50 ? 1 : 0) + (isVolSurge ? 1 : 0);
      else stars = (barRVOL >= 1.5 ? 1 : 0) + (c < ef && ef < es ? 1 : 0) + (macroT === -1 ? 1 : 0) + (vtr <= 40 ? 1 : 0) + (mf <= 50 ? 1 : 0) + (isVolSurge ? 1 : 0);
      const vp = vixPrice[i];
      const vixRegime = isNa(vp) ? 0 : vp <= o.vixComplacent ? 1 : vp < o.vixElevated ? 2 : vp < 35 ? 3 : 4;
      if (o.useVIXGate && vixRegime === 1) stars -= 1;
      if (o.useVIXGate && (vixRegime === 3 || vixRegime === 4)) stars += 1;
      stars = Math.max(0, Math.min(6, stars));
    }

    // whipsaw pause (V6.7)
    const decay = intraday ? 10 : 5;
    const pausable = !['LVL', 'FAIL', 'DRY', 'PWR', 'WSH', 'LBK', 'DXR', 'DLH', 'VWR', 'BAS', 'SQB', 'CHT', 'E21'].includes(eng);
    const curDir = !pausable ? 0 : side;
    if (curDir !== 0) {
      if (curDir !== lastMstDir && lastMstDir !== 0) { mstFlipCount += 1; barsSinceLastFlip = 0; }
      lastMstDir = curDir;
    }
    barsSinceLastFlip += 1;
    if (barsSinceLastFlip > decay) { mstFlipCount = Math.max(0, mstFlipCount - 1); barsSinceLastFlip = 0; }

    // dedup: same engine, same side inside the dedup window
    let newSetupPrinted = false;
    if (isSetup) {
      if (eng === lastPrintedEngine && bull === lastPrintedBull && barsSincePrint < o.dedupCooldown && !['LVL', 'LBK', 'DLH', 'BAS', 'SQB'].includes(eng)) {
        clear(); stars = 0; barsSincePrint += 1;
      } else { lastPrintedEngine = eng; lastPrintedBull = bull; barsSincePrint = 0; newSetupPrinted = true; }
    } else barsSincePrint += 1;

    // V9.0: GO / GO! / STP / STP!; spacing between same-side signals
    let mstStrong = isSetup && (eng === 'PWR' || eng === 'SQB' || (side === 1 ? bsBull >= bsNeed : bsBear >= bsNeed));
    if (isSetup && newSetupPrinted) {
      const sigDir = side;
      if (sigDir === lastSigDir && !isNa(lastSigBar) && i - lastSigBar < o.sigGapBars && eng !== 'LBK' && eng !== 'E21' && !(mstStrong && !lastSigStrong)) {
        clear(); stars = 0; newSetupPrinted = false; mstStrong = false;
      } else { lastSigBar = i; lastSigDir = sigDir; lastSigStrong = mstStrong; }
    }
    const mstStrong2 = mstStrong && side === 1 && cnf >= 70;
    const mstWord = !isSetup ? '' : side === 1 ? (mstStrong2 ? 'GO!!' : mstStrong ? 'GO!' : 'GO') : (mstStrong ? 'STP!' : 'STP');
    let mstText = isSetup ? mstWord : '—';
    let mstTone: Tone = isSetup ? (side === 1 ? 'brightUp' : 'brightDown') : 'neutral';

    // breakout refs (FAIL fires only on a breakout MST showed)
    if (newSetupPrinted && ['VCP', 'WDG', 'SQZ', 'ORB', 'COIL', 'LBK', 'FLG', 'VWR', 'SQB'].includes(eng)) {
      breakoutRefHigh = h; breakoutRefLow = l; breakoutRefBar = i; breakoutRefDir = side;
    }

    const sigNow = isConfirmed || liveFire;
    if (isSetup && newSetupPrinted && sigNow) {
      markers.push({
        t: bars[i].t, position: side === 1 ? 'below' : 'above', shape: 'star',
        color: VPCI_TONE_COLOR[side === 1 ? 'brightUp' : 'brightDown'], text: mstWord,
        tip: `${mstWord} — ${activeSetupStr}`, side: side as 1 | -1, engine: eng,
        strength: mstStrong2 ? 2 : mstStrong ? 1 : 0, stars,
      });
    }

    // stochastic dot hover (3 bars)
    let mstDotTip = '';
    if (!isSetup && Math.min(nz(bsBlue[i], 999), nz(bsRed[i], 999)) <= 2) {
      const blueIs = nz(bsBlue[i], 999) <= nz(bsRed[i], 999);
      const ago = blueIs ? nz(bsBlue[i], 999) : nz(bsRed[i], 999);
      mstDotTip = `${blueIs ? 'Stochastic turning up from oversold' : 'Stochastic turning down from overbought'}${ago === 0 ? ' (this bar)' : ` (${ago}${ago === 1 ? ' bar ago)' : ' bars ago)'}`}\nNot a setup — no triangle or alert`;
    }
    // held signal (3 bars), dropped on giveback (V11.7) or a basics flip the other way
    if (isSetup && newSetupPrinted) { heldText = mstText; heldTone = mstTone; heldBar = i; heldBull = side === 1; heldClose = c; heldTip = `${mstWord} — ${activeSetupStr}`; }
    if (!isSetup && !isNa(heldBar) && (liveFire || isConfirmed) && (heldBull ? c < heldClose : c > heldClose)) heldBar = NaN;
    if (!isSetup && !isNa(heldBar) && (((bsGo || stpHeld) && !heldBull) || ((bsStp || goHeld) && heldBull))) heldBar = NaN;
    let mstHeldTip = '';
    const heldAgo = isNa(heldBar) ? 999 : i - heldBar;
    if (!isSetup && heldAgo >= 1 && heldAgo <= 3) {
      mstText = heldText; mstTone = heldTone;
      mstHeldTip = `${heldTip}\n(${heldAgo}${heldAgo === 1 ? ' bar ago)' : ' bars ago)'}`;
    }
    // arrows read (V10.4 / V10.7 / V10.9 / V11.8)
    let cnf10 = NaN;
    if (i >= 9) { cnf10 = -Infinity; for (let q = i - 9; q <= i; q++) cnf10 = Math.max(cnf10, cnfHistory[q]); }
    const closeHi10 = hhC10[i];
    const bsReset = cnf10 >= 70 && cnf > 0 && cnf10 - cnf >= 30 && c >= closeHi10 - atrL * 0.5;
    const cnfChg = cnf - nz(get(cnfHistory, i, 1));
    const cnfChgPrev = i >= 1 ? get(cnfHistory, i, 1) - nz(get(cnfHistory, i, 2)) : NaN;
    const cnfUpTurn = cnfChg >= 20 || nz(cnfChgPrev) >= 20;
    const cnfDnTurn = cnfChg <= -20 || nz(cnfChgPrev) <= -20;
    let bsNextTip = '';
    if (!isSetup && mstText === '—' && bsDir !== 0) {
      const aDir = bsPA !== 0 ? bsPA : bsDir;
      const aN = 1 + (bsMA === aDir ? 1 : 0) + (bsVW === aDir ? 1 : 0) + (bsVOL === aDir ? 1 : 0);
      const aNext = aDir === 1 ? nextUp : nextDn;
      const aNear = !isNa(aNext) && Math.abs(aNext - c) <= atrL * 0.5;
      const aCnf = aDir === 1 ? cnfUpTurn || bsReset : cnfDnTurn;
      const aArrows = aN >= bsMax - 1 ? (aCnf && aNear ? 3 : 2) : 1;
      mstText = (aDir === 1 ? '↑' : '↓').repeat(aArrows);
      mstTone = aDir === 1 ? 'brightUp' : 'brightDown';
      bsNextTip = `\nPrice action: ${aDir === 1 ? 'last close was above the prior 3 closes' : 'last close was below the prior 3 closes'}; ${aN} of ${bsMax} basics agree${isNa(aNext) ? '' : `\nNext level ${px(aNext)}, ${px(Math.abs(aNext - c))} away`}\nCNF ${cnf} (${cnfChg >= 0 ? '+' : ''}${cnfChg} this bar)`;
    }
    let mstHeadsTip = '';
    if (!isSetup && (lod.heads || hod.heads)) {
      mstHeadsTip = `${lod.heads ? `At the day's low ${px(lod.lvl)}, ${fOrd(lod.tests)} retest` : `At the day's high ${px(hod.lvl)}, ${fOrd(hod.tests)} retest`}\nHeads-up only: no hold bar yet`;
    }
    mstCells.push({ text: mstText.replace(/ /g, ''), tone: mstTone });

    // ---- TRD ----
    const allBull = macroT === 1 && c > ef && ef > es && vtr >= 60;
    const allBear = macroT === -1 && c < ef && ef < es && vtr <= 40;
    const mixed = (macroT === 1 && c < ef) || (macroT === -1 && c > ef);
    let trdText = '—', trdTone: Tone = 'neutral';
    if (allBull) { trdText = '↑↑↑'; trdTone = 'brightUp'; }
    else if (allBear) { trdText = '↓↓↓'; trdTone = 'brightDown'; }
    else if (isChoppyMarket) { trdText = 'CHP'; trdTone = 'neutral'; }
    else if (mixed) { trdText = c > ef ? 'MIX↑' : 'MIX↓'; trdTone = c > ef ? 'up' : 'down'; }
    else if (macroT === 1) { trdText = '↑↑'; trdTone = 'up'; }
    else if (macroT === -1) { trdText = '↓↓'; trdTone = 'down'; }
    trdCells.push({ text: trdText, tone: trdTone });

    // ---- VM ----
    const depth = isSqzVm && rmv[i] <= 5 ? '★' : '';
    let vmText = '—', vmTone: Tone = 'neutral', vmLean = '';
    const r = rme[i];
    if (vmBrkDir !== 0) { vmText = 'SQZ!'; vmTone = vmBrkDir === 1 ? 'brightUp' : 'brightDown'; }
    else if (isSqzVm) {
      if (isOb) { vmText = 'LDD' + depth; vmLean = 'overbought inside the squeeze'; vmTone = 'down'; }
      else if (isOs) { vmText = 'SPR' + depth; vmLean = 'oversold inside the squeeze'; vmTone = 'up'; }
      else if (r > 21) { vmText = 'CIL↑' + depth; vmLean = 'leaning up'; vmTone = 'up'; }
      else if (r < -21) { vmText = 'CIL↓' + depth; vmLean = 'leaning down'; vmTone = 'down'; }
      else { vmText = (r >= 0 ? 'CIL↑' : 'CIL↓') + depth; vmLean = r >= 0 ? 'leaning slightly up' : 'leaning slightly down'; vmTone = 'neutral'; }
    } else if (isExp) {
      if (isOb) { vmText = 'CLX↑'; vmTone = 'dimUp'; }
      else if (isOs) { vmText = 'CLX↓'; vmTone = 'dimDown'; }
      else if (r >= 0) { vmText = 'TRD↑'; vmTone = 'brightUp'; }
      else { vmText = 'TRD↓'; vmTone = 'brightDown'; }
    } else {
      if (isOb) { vmText = 'STR↑'; vmTone = 'dimUp'; }
      else if (isOs) { vmText = 'STR↓'; vmTone = 'dimDown'; }
      else { vmText = r >= 0 ? 'DFT↑' : 'DFT↓'; vmTone = r > 21 ? 'up' : r < -21 ? 'down' : 'neutral'; }
    }
    vmCells.push({ text: vmText, tone: vmTone });

    const cnfTone: Tone = cnf >= 50 ? 'brightUp' : cnf >= 20 ? 'up' : cnf <= -50 ? 'brightDown' : cnf <= -20 ? 'down' : 'neutral';
    cnfCells.push({ text: `${Math.abs(cnf)}${cnf > 0 ? ' ↑' : cnf < 0 ? ' ↓' : ''}`, tone: cnfTone });

    // RHY running open / high / low
    if (intraday) {
      if (newDay[i]) { rhyOpen = NaN; rhyHi = NaN; rhyLo = NaN; }
      if (firstRegular[i]) { rhyOpen = op; rhyHi = h; rhyLo = l; }
      else if (isRTH[i] && !isNa(rhyOpen)) { rhyHi = Math.max(rhyHi, h); rhyLo = Math.min(rhyLo, l); }
    } else { rhyOpen = op; rhyHi = h; rhyLo = l; }

    if (i === n - 1) {
      const sign = (x: number, s: string) => `${x > 0 ? '+' : x < 0 ? '−' : ' '}${Math.abs(x) === 0 ? ' 0' : Math.abs(x)}  ${s}`;
      const cnfParts = [
        sign(pTrend, 'Trend (EMA stack)'), sign(pMacro, macroT === -1 ? 'Macro trend (down: no penalty)' : 'Macro trend'), sign(pMacd, 'MACD'), sign(pMf, 'Money flow'),
        sign(pVtr, 'Volume trend'), sign(pVwap, `VWAP${intraday ? '' : ' (intraday only)'}`), sign(pStoch, 'Stochastic'), sign(pDiv, 'Divergence'),
      ];
      const mark = (x: number) => (x === 1 ? '✓ ' : x === -1 ? '✗ ' : '· ');
      const bsSide = bsDir === -1 ? -1 : 1;
      const bsTip = `Basics: ${bsDir === -1 ? bsBear : bsBull} of ${bsMax}${bsDir === -1 ? ' down' : ' up'}`
        + `\n${mark(bsPA * bsSide)}Price action: last close past 3 bars was ${bsPA === 1 ? 'above their closes' : bsPA === -1 ? 'below their closes' : 'none yet'}`
        + `\n${mark(bsMA * bsSide)}10 / 21 EMA: ${px(ef)} / ${px(es)}, price ${bsMA === 1 ? 'above both' : bsMA === -1 ? 'below both' : 'between them'}`
        + (intraday ? `\n${mark(bsVW * bsSide)}VWAP ${px(vw)}, price ${bsVW === 1 ? 'above' : 'below'}` : '')
        + `\n${mark(bsVOL * bsSide)}Volume: up bars avg ${fVolume(bsUpVol)} vs down bars ${fVolume(bsDnVol)} (last 10)`;
      let mstTip = isSetup ? `${mstWord} — ${activeSetupStr}` : mstHeadsTip !== '' ? mstHeadsTip : mstHeldTip !== '' ? mstHeldTip : mstDotTip;
      mstTip = mstTip === '' ? bsTip + bsNextTip : `${mstTip}\n\n${bsTip}${bsNextTip}`;
      if (isWhipsaw) mstTip += `\n⏸ Paused: ${mstFlipCount} direction flips recently — most setups are off until it settles`;

      let vmTip = vmBrkDir !== 0
        ? `Squeeze releasing ${vmBrkDir === 1 ? `up: closed above the squeeze high ${px(sqHiPrev)}` : `down: closed below the squeeze low ${px(sqLoPrev)}`} after ${sqBarsPrev} bars`
        : isSqzVm ? `Squeeze${vmLean !== '' ? `, ${vmLean}` : ''} · ${sqzBarsVm} bars (a release needs 3+)\nSqueeze range: ${px(vmSqzLo)} – ${px(vmSqzHi)}`
          : isExp ? `Volatility expanding, ${isOb ? 'up and overbought: exhaustion risk' : isOs ? 'down and oversold: exhaustion risk' : r >= 0 ? 'momentum up' : 'momentum down'}`
            : isOb ? 'No squeeze. Stretched up (overbought)' : isOs ? 'No squeeze. Stretched down (oversold)' : r >= 0 ? 'No squeeze, drifting up' : 'No squeeze, drifting down';
      vmTip += `\nVolatility rank ${fHash(rmv[i], 1)} (squeeze at 20 or less) · stretch ${fHash(r, 1)}`;

      const levels: VpciLevel[] = [];
      const add = (name: string, p: number, kind: VpciLevel['kind']) => { if (Number.isFinite(p)) levels.push({ name, price: p, kind }); };
      add('ORH', klORH[i], 'or'); add('ORL', klORL[i], 'or'); add('PDH', klPDH[i], 'pd'); add('PDL', klPDL[i], 'pd');
      add('PMH', klPMH[i], 'pm'); add('PML', klPML[i], 'pm'); add(atrUpName, klATRUp[i], 'atr'); add(atrDnName, klATRDn[i], 'atr');
      add("Day's high", rthHi, 'day'); add("Day's low", rthLo, 'day');
      add('Red dot line', dotRdLive, 'dot'); add('Blue dot line', dotBdLive, 'dot');
      mtfNames.forEach((nm, q) => { add(`${nm} RD`, mA[q], 'mtf'); add(`${nm} BD`, mC[q], 'mtf'); });
      add('GLB', g, 'glb');
      if (intraday) add('VWAP', vw, 'vwap');
      last = { cnf, cnfParts, trdText, trdTone, vmText, vmTone, vmTip, mstText: mstText.replace(/ /g, ''), mstTone, mstTip, nextUp, nextDn, levels };
    }
  }

  // ---- table cells on the last bar ----
  const i = n - 1;
  const cells: VpciCell[] = [];
  const L_ = last!;
  // RVOL / VOL / $VOL from the daily bar the last chart bar sees
  const kOff = offD[i];
  const dToday = kOff >= 0 && kOff < dOff.length ? dOff[kOff] : null;
  const dailyVolume = dToday ? dToday.v : NaN;
  const prog = Math.max(0.01, Math.min(1, Math.max(0, mins[i] - 570) / 390));
  const uShape = Math.min(1, prog + 0.15 * Math.sin(prog * Math.PI));
  const w = (x: number) => (isRTH[i] ? x * uShape : x);
  const a5 = w(dAt(dAvg5, kOff - 1)), a10 = w(dAt(dAvg10, kOff - 1)), a21 = w(dAt(dAvg21, kOff - 1)); // ta.sma(volume, n)[1]
  const dPrev = kOff - 1 >= 0 && kOff - 1 < dOff.length ? dOff[kOff - 1] : null;
  const r1 = dPrev && dPrev.v > 0 ? dailyVolume / dPrev.v : NaN;
  const r5 = !(a5 > 0) ? NaN : dailyVolume / a5, r10 = !(a10 > 0) ? NaN : dailyVolume / a10, r21 = !(a21 > 0) ? NaN : dailyVolume / a21;
  const r510 = isNa(r5) || isNa(r10) ? nz(r5, r10) : r5 * 0.6 + r10 * 0.4;
  const rvolValue = o.rvolMode === '1 Day' ? r1 : o.rvolMode === '5 Day' ? r5 : o.rvolMode === '10 Day' ? r10 : o.rvolMode === '5+10 Day' ? r510 : r21;
  const avgPm = pmVolumes.length ? pmVolumes.reduce((s, x) => s + x, 0) / pmVolumes.length : NaN;
  const pRvol = isNa(avgPm) || avgPm <= 0 ? NaN : curPmVol / avgPm;
  const rvol = isPre[i] ? pRvol : rvolValue;
  const volUse = isPre[i] ? curPmVol : dailyVolume;
  const dvolUse = isPre[i] ? curPmVol * C[i] : dailyVolume * C[i];
  const upBar = C[i] >= O[i];
  cells.push({ key: 'RVOL', table: 'volume', text: isNa(rvol) ? '-' : fHash(rvol, 2) + 'x', tone: isNa(rvol) ? 'neutral' : rvol >= 1.5 ? 'brightUp' : rvol >= 1.0 ? 'up' : 'neutral', tip: `Relative Volume (${o.rvolMode})\n1.0x = Average\n1.5x = 1.5x Average` });
  cells.push({ key: 'VOL', table: 'volume', text: formatNum(volUse), tone: upBar ? 'brightUp' : 'brightDown', tip: 'Current Session Volume' });
  cells.push({ key: '$VOL', table: 'volume', text: formatNum(dvolUse), tone: upBar ? 'brightUp' : 'brightDown', tip: 'Dollar Volume (Price x Volume)\nGauges true market liquidity' });
  cells.push({ key: 'CNF', table: 'volume', text: cnfCells[i].text, tone: cnfCells[i].tone, tip: `Directional Confluence: ${L_.cnf}\n\n${L_.cnfParts.join('\n')}` });
  cells.push({ key: 'TRD', table: 'volume', text: L_.trdText, tone: L_.trdTone, tip: 'Trend Context (TRD)\n\n• ↑↑↑: Full Bull Alignment (Macro + EMA + VTR)\n• ↑↑: Macro Bullish, minor divergence\n• MIX↑ / MIX↓: this chart up / down, macro trend the other way\n• CHP: Choppy / No Trend\n• ↓↓: Macro Bearish, minor divergence\n• ↓↓↓: Full Bear Alignment' });
  cells.push({ key: 'VM', table: 'volume', text: L_.vmText, tone: L_.vmTone, tip: L_.vmTip });
  cells.push({ key: 'MST', table: 'volume', text: L_.mstText, tone: L_.mstTone, tip: L_.mstTip });

  // RHY (completed days only)
  {
    const k = closedD[i];
    const d1 = k >= 0 && k < dser.length ? dser[k] : null, d2 = k - 1 >= 0 && k - 1 < dser.length ? dser[k - 1] : null;
    const pdO = d1?.o ?? NaN, pdH = d1?.h ?? NaN, pdL = d1?.l ?? NaN, pdC = d1?.c ?? NaN;
    const p2O = d2?.o ?? NaN, p2H = d2?.h ?? NaN, p2L = d2?.l ?? NaN, p2C = d2?.c ?? NaN;
    const dAtr = dAt(atrRhyD, k);
    const d1dn = pdC < pdO && pdL < p2L, d2dn = p2C < p2O, d1up = pdC > pdO && pdH > p2H, d2up = p2C > p2O;
    const refPx = isNa(rhyOpen) ? pdC : rhyOpen;
    const leanUp = C[i] >= refPx;
    const refWord = isNa(rhyOpen) ? "yesterday's close" : "today's open";
    let txt = leanUp ? '↑' : '↓';
    let tone: Tone = leanUp ? 'brightUp' : 'brightDown';
    let first = leanUp ? `Leaning up: trading above ${refWord}.` : `Leaning down: trading below ${refWord}.`;
    const orOk = intraday && isRTH[i] && msOpen[i] >= o.ortMins && !isNa(klORL[i]) && !isNa(klORH[i]);
    const band = isNa(dAtr) ? NaN : dAtr * 0.25;
    const hasOpen = !isNa(rhyOpen) && (intraday ? isRTH[i] : true);
    const above = orOk ? C[i] > klORH[i] : hasOpen && !isNa(band) && C[i] > rhyOpen + band;
    const below = orOk ? C[i] < klORL[i] : hasOpen && !isNa(band) && C[i] < rhyOpen - band;
    const hiW = orOk ? `ORH ${px(klORH[i])}` : "today's open + ¼ ATR";
    const loW = orOk ? `ORL ${px(klORL[i])}` : "today's open − ¼ ATR";
    if (d1dn && d2dn) {
      if (below) { txt = '↓'; tone = 'brightDown'; first = `Two down days said up, but price closed below ${loW}. Pattern failed.`; }
      else if (above) { txt = '↑'; tone = 'brightUp'; first = `Two down days in a row, and price is above ${hiW}. Up day confirmed.`; }
      else { txt = '↑'; tone = 'dimUp'; first = `Two down days in a row. Odds favour an up day, not proven yet (needs above ${hiW}; fails below ${loW}).`; }
    } else if (d1up && d2up) {
      if (above) { txt = '↑'; tone = 'brightUp'; first = `Two up days said down, but price closed above ${hiW}. Pattern failed.`; }
      else if (below) { txt = '↓'; tone = 'brightDown'; first = `Two up days in a row, and price is below ${loW}. Down day confirmed.`; }
      else { txt = '↓'; tone = 'dimDown'; first = `Two up days in a row. Odds favour a down day, not proven yet (needs below ${loW}; fails above ${hiW}).`; }
    }
    const dayWord = (op: number, hh: number, ll: number, cc: number, ph: number, pl: number) =>
      `${cc > op ? 'up' : cc < op ? 'down' : 'flat'}${cc < op && ll < pl ? ', new low' : cc > op && hh > ph ? ', new high' : ''}`;
    const rngPct = isNa(rhyHi) || isNa(dAtr) || dAtr <= 0 ? NaN : ((rhyHi - rhyLo) / dAtr) * 100;
    const tip = `${first}\nYesterday: ${dayWord(pdO, pdH, pdL, pdC, p2H, p2L)}\n2 days ago: ${p2C > p2O ? 'up' : p2C < p2O ? 'down' : 'flat'}\nPrice: ${px(C[i])} vs ${refWord} ${px(refPx)}\nDaily ATR (${o.rhyAtrLen}): ${px(dAtr)}\nToday's range: ${isNa(rngPct) ? 'n/a' : `${Math.round(rngPct)}% of ATR`}`;
    cells.push({ key: 'RHY', table: 'volume', text: txt, tone, tip });
  }

  // metrics table: CHG% VTR MF
  {
    let fixedPrev = NaN;
    if (dToday) {
      const fromToday = etClock(dToday.t).date.slice(8) === clock[i].date.slice(8);
      fixedPrev = fromToday ? (dPrev ? dPrev.c : NaN) : dToday.c;
    }
    const chg = !isNa(fixedPrev) && fixedPrev !== 0 ? ((C[i] - fixedPrev) / fixedPrev) * 100 : 0;
    cells.push({ key: 'CHG%', table: 'metrics', text: smMinus(fHash(chg, 2) + '%'), tone: chg > 0 ? 'brightUp' : 'brightDown', tip: "Session Price Change %\n\n• Regular Hours: Change from Yesterday's Close\n• Extended Hours: Change from Session Open" });
    const vtr = vtrValue[i];
    cells.push({ key: 'VTR', table: 'metrics', text: String(Math.round(vtr)), tone: vtr >= 60 ? 'brightUp' : vtr <= 40 ? 'brightDown' : 'neutral', tip: 'Volume Trend Rating (0-100)\n\n• >60: Bullish\n• <40: Bearish' });
    const mf = mfScore[i], mfp = get(mfScore, i, 1);
    const dir = isNa(mfp) ? '' : mf >= 100 || mf <= 0 ? '' : mf > mfp ? ' ↑' : mf < mfp ? ' ↓' : '';
    cells.push({ key: 'MF', table: 'metrics', text: `${Math.round(mf)}${dir}`, tone: mf >= 60 ? 'brightUp' : mf >= 50 ? 'up' : mf <= 40 ? 'brightDown' : 'down', tip: 'Money Flow (0-100)\n\n• > 60: Strong Accumulation\n• 50-60: Mild Accumulation\n• 40-50: Mild Distribution\n• < 40: Strong Distribution' });
  }

  const dk = dots;
  return {
    series: {
      vwap: toNum(vwap), ema10: toNum(emaF), ema21: toNum(emaSl), ema50: toNum(ema50),
      cnf: toNum(cnfArr), vtr: toNum(vtrValue), mf: toNum(mfScore),
      stochK: toNum(dk.k), stochUpper: toNum(dk.upper), stochLower: toNum(dk.lower),
      blueDot: blueDot.slice(), redDot: redDot.slice(),
      rmv: toNum(rmv), rme: toNum(rme), ttmSqueeze: isSqueeze.slice(), chop: chopArr,
      basicsDir: bsDirArr, basicsUp: bsUpArr, basicsDown: bsDnArr,
    },
    barColor, markers,
    levels: L_.levels,
    nextUp: Number.isFinite(L_.nextUp) ? L_.nextUp : null,
    nextDown: Number.isFinite(L_.nextDn) ? L_.nextDn : null,
    cells,
    perBar: { mst: mstCells, trd: trdCells, vm: vmCells, cnf: cnfCells },
  };
}
