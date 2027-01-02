/* lib/chart/studies.ts — the CTT chart's built-in study ("indicator") library.
 *
 * 30 Nov 2026. TradingView's standard built-ins with their default inputs, computed from the
 * Pine primitives in ./indicators (SMA-seeded EMA/RMA, Wilder ATR, full-window highest/lowest),
 * so warm-up bars are null exactly where Pine shows na. Pure: no I/O, no imports beyond
 * ./indicators. Pinned by scripts/studies.test.mts.
 *
 * Every compute() is wrapped (see STUDIES at the bottom): missing inputs fall back to their
 * defaults, every plot key comes back as an array the length of `bars`, and empty or short
 * input returns all-null series instead of throwing.
 *
 * Known gaps vs TradingView (not hidden):
 *   - HMA: Pine's length/2 for an odd length is floored here (ta.wma needs an int).
 *   - VWAP: two lines on intraday stock charts (owner, 2 Jan 2027): `vwap` starts at 9:30 ET, `pm` at 4:00 ET and runs all
 *     day. Crypto and daily bars have no pre-market: `vwap` there resets on the New York calendar date and `pm` is empty.
 *     On daily or higher bars it resets every bar, so it equals hlc3 (TV hides it there).
 *   - Historical Volatility: annualises with an input (default 365, TV's daily/intraday value);
 *     TV switches to 365/7 on weekly+ charts, which this library cannot see.
 *   - MFI: the first bar has no change, so the first value lands on bar `len` (Pine counts the
 *     first bar on both sides — affects the first value only).
 *   - CCI: TV's optional smoothing line is not included.
 *   - Volume Profile: each bar's volume is spread evenly over its high-low range (TV's VRVP
 *     uses lower-timeframe bars); no value area.
 */

import { sma, ema, rma, atr, highest, lowest, trueRange, etClock, type Bar, type Num } from './indicators';

// ---- public types ---------------------------------------------------------------------------

export type Src = 'close' | 'open' | 'high' | 'low' | 'hl2' | 'hlc3' | 'ohlc4';
export interface InputDef { key: string; label: string; type: 'int' | 'float' | 'source' | 'bool' | 'select'; default: number | string | boolean; min?: number; max?: number; step?: number; options?: string[] }
export interface PlotDef { key: string; label: string; kind: 'line' | 'histogram' | 'dots'; color: string; width?: 1 | 2 | 3; /** Break the line where it has no value, instead of bridging the hole. */ gaps?: boolean }
export interface StudyDef {
  id: string;
  name: string;
  short: string;
  category: 'CTT' | 'Moving averages' | 'Trend' | 'Momentum' | 'Volatility' | 'Volume';
  overlay: boolean;
  inputs: InputDef[];
  plots: PlotDef[];
  levels?: { value: number; label?: string }[];
  fills?: { a: string; b: string; color: string }[];
  compute(bars: Bar[], inp: Record<string, number | string | boolean>): StudyOutput;
}
export interface StudyOutput {
  series: Record<string, (number | null)[]>;
  colors?: Record<string, (string | null)[]>;
  profile?: { lo: number; hi: number; vol: number; upVol: number }[];
  poc?: number | null;
  /** Value area (Volume Profile): the rows around the POC holding `va` of the volume. */
  vah?: number | null; val?: number | null;
  /** Signal marks on the study's own pane (bar index, up / down, hover text). */
  marks?: { i: number; dir: 'up' | 'down'; tip: string }[];
  /** Text marks on the price chart (overlay studies): under bar i's low when `below`, else over its high. */
  glyphs?: { i: number; p: number; text: string; color: string; below: boolean; tip: string }[];
}

type P = Record<string, number | string | boolean>;

/** Value area: from the POC row, add whichever neighbour (above or below) has more volume until `frac` of the total is in. */
export function valueArea(rows: { lo: number; hi: number; vol: number }[], pk: number, frac = 0.7): { vah: number; val: number } | null {
  const total = rows.reduce((a, r) => a + r.vol, 0);
  if (!(total > 0) || pk < 0 || pk >= rows.length) return null;
  let a = pk, b = pk, got = rows[pk].vol;
  while (got < total * frac && (a > 0 || b < rows.length - 1)) {
    const dn = a > 0 ? rows[a - 1].vol : -1, up = b < rows.length - 1 ? rows[b + 1].vol : -1;
    if (up >= dn) { b++; got += rows[b].vol; } else { a--; got += rows[a].vol; }
  }
  return { vah: rows[b].hi, val: rows[a].lo };
}

// ---- palette (muted; reads on #070b14 and on white) -----------------------------------------

const C = {
  blue: '#5b8def', amber: '#d4a72c', teal: '#2f9e8f', violet: '#8e7cc3', rose: '#c9667a',
  slate: '#7d8ba1', orange: '#d98a3d', up: '#2e9e6b', down: '#d0505a',
  upSoft: '#8fcfb0', downSoft: '#e8a3a8',
};

// ---- sources --------------------------------------------------------------------------------

const SRCS: Src[] = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4'];

export function source(bars: Bar[], s: Src): number[] {
  switch (s) {
    case 'open': return bars.map(b => b.o);
    case 'high': return bars.map(b => b.h);
    case 'low': return bars.map(b => b.l);
    case 'hl2': return bars.map(b => (b.h + b.l) / 2);
    case 'hlc3': return bars.map(b => (b.h + b.l + b.c) / 3);
    case 'ohlc4': return bars.map(b => (b.o + b.h + b.l + b.c) / 4);
    default: return bars.map(b => b.c);
  }
}

// ---- input readers (always fall back to a sane value) ---------------------------------------

const int = (p: P, k: string, d: number, min = 1): number => {
  const v = Math.floor(Number(p[k]));
  return Number.isFinite(v) ? Math.max(min, v) : d;
};
const flt = (p: P, k: string, d: number): number => {
  const v = Number(p[k]);
  return typeof p[k] !== 'boolean' && Number.isFinite(v) ? v : d;
};
const srcIn = (p: P, k = 'src', d: Src = 'close'): Src => (SRCS.includes(p[k] as Src) ? (p[k] as Src) : d);
const bool = (p: P, k: string, d: boolean): boolean => (typeof p[k] === 'boolean' ? (p[k] as boolean) : d);
const sel = (p: P, k: string, options: string[], d: string): string => (options.includes(String(p[k])) ? String(p[k]) : d);

const iInt = (key: string, label: string, def: number, min = 1, max = 1000): InputDef => ({ key, label, type: 'int', default: def, min, max, step: 1 });
const iFlt = (key: string, label: string, def: number, step = 0.1, min?: number, max?: number): InputDef => ({ key, label, type: 'float', default: def, step, ...(min != null ? { min } : {}), ...(max != null ? { max } : {}) });
const iSrc = (def: Src = 'close', key = 'src', label = 'Source'): InputDef => ({ key, label, type: 'source', default: def, options: [...SRCS] });
const iBool = (key: string, label: string, def: boolean): InputDef => ({ key, label, type: 'bool', default: def });
const iSel = (key: string, label: string, options: string[], def: string): InputDef => ({ key, label, type: 'select', default: def, options });

// ---- extra primitives (Pine semantics: null until a full, null-free window) -----------------

const nulls = (n: number): Num[] => new Array(n).fill(null);

function change(src: Num[], len = 1): Num[] {
  return src.map((v, i) => (i < len || v == null || src[i - len] == null ? null : v - (src[i - len] as number)));
}

function window(src: Num[], i: number, len: number): number[] | null {
  if (i < len - 1) return null;
  const w: number[] = [];
  for (let j = i - len + 1; j <= i; j++) { const v = src[j]; if (v == null) return null; w.push(v); }
  return w;
}

/** Pine ta.wma: weights 1..len, newest heaviest. */
export function wma(src: Num[], len: number): Num[] {
  const denom = (len * (len + 1)) / 2;
  return src.map((_, i) => {
    const w = window(src, i, len);
    if (!w) return null;
    let s = 0;
    for (let j = 0; j < len; j++) s += w[j] * (j + 1);
    return s / denom;
  });
}

/** Pine ta.vwma: sma(src*vol)/sma(vol). */
export function vwma(src: Num[], vol: number[], len: number): Num[] {
  const a = sma(src.map((v, i) => (v == null ? null : v * vol[i])), len);
  const b = sma(vol, len);
  return a.map((x, i) => (x == null || b[i] == null || b[i] === 0 ? null : x / (b[i] as number)));
}

/** Pine ta.hma: wma(2*wma(src, len/2) - wma(src, len), floor(sqrt(len))). */
export function hma(src: Num[], len: number): Num[] {
  const half = Math.max(1, Math.floor(len / 2));
  const sq = Math.max(1, Math.floor(Math.sqrt(len)));
  const a = wma(src, half), b = wma(src, len);
  return wma(a.map((x, i) => (x == null || b[i] == null ? null : 2 * x - (b[i] as number))), sq);
}

/** Pine ta.stdev (biased = population, the TradingView default). */
export function stdev(src: Num[], len: number): Num[] {
  return src.map((_, i) => {
    const w = window(src, i, len);
    if (!w) return null;
    const m = w.reduce((s, v) => s + v, 0) / len;
    return Math.sqrt(w.reduce((s, v) => s + (v - m) * (v - m), 0) / len);
  });
}

/** Pine ta.dev: mean absolute deviation. */
function meanDev(src: Num[], len: number): Num[] {
  return src.map((_, i) => {
    const w = window(src, i, len);
    if (!w) return null;
    const m = w.reduce((s, v) => s + v, 0) / len;
    return w.reduce((s, v) => s + Math.abs(v - m), 0) / len;
  });
}

function msum(src: Num[], len: number): Num[] {
  return src.map((_, i) => { const w = window(src, i, len); return w ? w.reduce((s, v) => s + v, 0) : null; });
}

/** Pine fixnan: carry the last non-null value forward. */
function fixnan(src: Num[]): Num[] {
  let last: Num = null;
  return src.map(v => (v == null ? last : (last = v)));
}

/** Pine ta.stoch: 100 * (src - lowest(low)) / (highest(high) - lowest(low)); na on a flat range. */
function stoch(src: Num[], hi: Num[], lo: Num[], len: number): Num[] {
  const hh = highest(hi, len), ll = lowest(lo, len);
  return src.map((v, i) => {
    if (v == null || hh[i] == null || ll[i] == null) return null;
    const r = (hh[i] as number) - (ll[i] as number);
    return r === 0 ? null : (100 * (v - (ll[i] as number))) / r;
  });
}

/** Pine ta.rsi (Wilder RMA of gains and losses). */
export function rsi(src: Num[], len: number): Num[] {
  const ch = change(src);
  const up = rma(ch.map(v => (v == null ? null : Math.max(v, 0))), len);
  const dn = rma(ch.map(v => (v == null ? null : -Math.min(v, 0))), len);
  return up.map((u, i) => {
    const d = dn[i];
    if (u == null || d == null) return null;
    return d === 0 ? 100 : u === 0 ? 0 : 100 - 100 / (1 + u / d);
  });
}

const MA_TYPES = ['SMA', 'EMA', 'SMMA (RMA)', 'WMA', 'VWMA'];
function maBy(type: string, src: Num[], len: number, vol: number[]): Num[] {
  switch (type) {
    case 'EMA': return ema(src, len);
    case 'SMMA (RMA)': return rma(src, len);
    case 'WMA': return wma(src, len);
    case 'VWMA': return vwma(src, vol, len);
    default: return sma(src, len);
  }
}

const add = (a: Num[], b: Num[], k = 1): Num[] => a.map((x, i) => (x == null || b[i] == null ? null : x + k * (b[i] as number)));
const vols = (bars: Bar[]) => bars.map(b => (Number.isFinite(b.v) ? b.v : 0));

// ---- the studies ----------------------------------------------------------------------------

type RawDef = StudyDef;

const maStudy = (id: string, name: string, short: string, color: string, fn: (src: Num[], len: number, vol: number[]) => Num[]): RawDef => ({
  id, name, short, category: 'Moving averages', overlay: true,
  inputs: [iInt('len', 'Length', 20), iSrc('close')],
  plots: [{ key: 'ma', label: short, kind: 'line', color }],
  compute: (bars, p) => ({ series: { ma: fn(source(bars, srcIn(p)), int(p, 'len', 20), vols(bars)) } }),
});

/** SMA and EMA: up to four lines in one indicator (owner, 3 Dec 2026), each with its own switch and length. The first keeps the
 *  keys it always had (`len`, plot `ma`), so ones already on a chart stay as they are (savedInputs turns the new lines off there). */
const ma4Study = (id: string, name: string, short: string, lines: [number, string][], fn: (src: Num[], len: number) => Num[]): RawDef => ({
  id, name, short, category: 'Moving averages', overlay: true,
  inputs: [...lines.flatMap(([len], i) => [iBool(`on${i + 1}`, `Line ${i + 1}`, true), iInt(maLenKey(i), `Length ${i + 1}`, len)]), iSrc('close')],
  plots: lines.map(([, color], i) => ({ key: i ? `ma${i + 1}` : 'ma', label: `Line ${i + 1}`, kind: 'line' as const, color })),
  compute: (bars, p) => {
    const src = source(bars, srcIn(p));
    return { series: Object.fromEntries(lines.map(([len], i) => [i ? `ma${i + 1}` : 'ma', bool(p, `on${i + 1}`, true) ? fn(src, int(p, maLenKey(i), len)) : nulls(bars.length)])) };
  },
});
/** The length input of line i (0-3) of an SMA / EMA. */
export const maLenKey = (i: number) => (i ? `len${i + 1}` : 'len');
/** A multi-line average's lines that are on, as [line index, length]; null for any other study. */
export function maLines(def: StudyDef, inputs: P): [number, number][] | null {
  if (!def.inputs.some(x => x.key === 'on1')) return null;
  return def.plots.flatMap((_, i) => (inputs[`on${i + 1}`] === false ? [] : [[i, Number(inputs[maLenKey(i)])] as [number, number]]));
}
/** A saved study's inputs on top of the defaults. An SMA / EMA saved before it had four lines keeps its one. */
export function savedInputs(def: StudyDef, saved: P): P {
  const old = def.inputs.some(x => x.key === 'on1') && saved.on1 === undefined;
  return { ...defaultInputs(def), ...(old ? { on2: false, on3: false, on4: false } : {}), ...saved };
}

const RAW: RawDef[] = [
  // -- Moving averages --
  ma4Study('sma', 'Simple Moving Average', 'SMA', [[10, C.blue], [20, C.orange], [50, C.violet], [200, C.slate]], (s, n) => sma(s, n)),
  ma4Study('ema', 'Exponential Moving Average', 'EMA', [[9, C.amber], [21, C.teal], [50, C.rose], [200, C.violet]], (s, n) => ema(s, n)),
  maStudy('wma', 'Weighted Moving Average', 'WMA', C.teal, (s, n) => wma(s, n)),
  // VWMA removed from the list (owner, 21 Dec 2026: "get rid of VWMA, should only be VWAP"); a saved one is dropped on load.
  maStudy('hma', 'Hull Moving Average', 'HMA', C.orange, (s, n) => hma(s, n)),

  // -- Trend --
  {
    id: 'vwap', name: 'Volume Weighted Average Price', short: 'VWAP', category: 'Trend', overlay: true,
    inputs: [iSrc('hlc3'), iBool('pm', 'Pre-market VWAP (from 4:00 ET, all day)', true), iBool('bands', 'Show bands', false), iFlt('mult1', 'Band 1 multiplier', 1, 0.5, 0), iFlt('mult2', 'Band 2 multiplier', 2, 0.5, 0)],
    plots: [
      { key: 'vwap', label: 'VWAP', kind: 'line', color: '#ffffff', gaps: true },   // solid white, no bands by default (owner, 15 Dec 2026: 50% white was too faint to see); drawn dark on the light theme
      { key: 'pm', label: 'Pre-market VWAP', kind: 'line', color: '#ff9f43' },
      { key: 'up1', label: 'Upper 1', kind: 'line', color: C.teal, width: 1 },
      { key: 'lo1', label: 'Lower 1', kind: 'line', color: C.teal, width: 1 },
      { key: 'up2', label: 'Upper 2', kind: 'line', color: C.slate, width: 1 },
      { key: 'lo2', label: 'Lower 2', kind: 'line', color: C.slate, width: 1 },
    ],
    fills: [{ a: 'up1', b: 'lo1', color: 'rgba(47,158,143,0.08)' }],
    compute: (bars, p) => {
      const src = source(bars, srcIn(p, 'src', 'hlc3'));
      const showBands = bool(p, 'bands', false), m1 = flt(p, 'mult1', 1), m2 = flt(p, 'mult2', 2);
      const n = bars.length;
      const vw = nulls(n), up1 = nulls(n), lo1 = nulls(n), up2 = nulls(n), lo2 = nulls(n);
      const pm = nulls(n), ck = bars.map(b => etClock(b.t));
      // Stock intraday bars: several a day, none before 4:00 ET (crypto trades then; daily bars come one a day).
      const sessions = ck.some((k, i) => i > 0 && k.date === ck[i - 1].date) && !ck.some(k => k.mins < 240), showPm = sessions && bool(p, 'pm', true);
      let day = '', sPV = 0, sV = 0, sPV2 = 0, aPV = 0, aV = 0;
      for (let i = 0; i < n; i++) {
        const d = ck[i].date;
        if (d !== day) { day = d; sPV = 0; sV = 0; sPV2 = 0; aPV = 0; aV = 0; }
        const v = Number.isFinite(bars[i].v) ? bars[i].v : 0;
        aPV += src[i] * v; aV += v;
        if (showPm && aV > 0) pm[i] = aPV / aV;
        if (sessions && ck[i].mins < 570) continue;   // the regular VWAP starts fresh at 9:30
        sPV += src[i] * v; sV += v; sPV2 += src[i] * src[i] * v;
        if (sV <= 0) continue;
        const m = sPV / sV;
        vw[i] = m;
        if (!showBands) continue;
        const sd = Math.sqrt(Math.max(0, sPV2 / sV - m * m));
        up1[i] = m + m1 * sd; lo1[i] = m - m1 * sd; up2[i] = m + m2 * sd; lo2[i] = m - m2 * sd;
      }
      return { series: { vwap: vw, pm, up1, lo1, up2, lo2 } };
    },
  },
  {
    id: 'bb', name: 'Bollinger Bands', short: 'BB', category: 'Trend', overlay: true,
    inputs: [iInt('len', 'Length', 20), iSel('maType', 'Basis MA type', MA_TYPES, 'SMA'), iSrc('close'), iFlt('mult', 'StdDev', 2, 0.1, 0.001, 50)],
    plots: [
      // No middle line (owner, 3 Dec 2026: "get rid of the 20 for BB").
      // No fill; the outer lines gray (owner, 1 Dec 2026: 50%, 30%, then "dim the bands even more" → 12%; 14 Dec 2026: "a little brighter" → 20%).
      { key: 'upper', label: 'Upper', kind: 'line', color: 'rgba(148,163,184,0.2)', width: 1 },
      { key: 'lower', label: 'Lower', kind: 'line', color: 'rgba(148,163,184,0.2)', width: 1 },
    ],
    compute: (bars, p) => {
      const src = source(bars, srcIn(p)), len = int(p, 'len', 20), mult = flt(p, 'mult', 2);
      const basis = maBy(sel(p, 'maType', MA_TYPES, 'SMA'), src, len, vols(bars));
      const sd = stdev(src, len);
      return { series: { basis, upper: add(basis, sd, mult), lower: add(basis, sd, -mult) } };
    },
  },
  {
    id: 'kc', name: 'Keltner Channels', short: 'KC', category: 'Trend', overlay: true,
    inputs: [iInt('len', 'Length', 20), iFlt('mult', 'Multiplier', 2, 0.1, 0.001), iSrc('close'), iBool('useEma', 'Use exponential MA', true),
      iSel('style', 'Bands style', ['Average True Range', 'True Range', 'Range'], 'Average True Range'), iInt('atrLen', 'ATR length', 10)],
    plots: [
      { key: 'basis', label: 'Basis', kind: 'line', color: C.blue, width: 1 },
      { key: 'upper', label: 'Upper', kind: 'line', color: C.violet, width: 1 },
      { key: 'lower', label: 'Lower', kind: 'line', color: C.violet, width: 1 },
    ],
    fills: [{ a: 'upper', b: 'lower', color: 'rgba(142,124,195,0.08)' }],
    compute: (bars, p) => {
      const src = source(bars, srcIn(p)), len = int(p, 'len', 20), mult = flt(p, 'mult', 2);
      const basis = bool(p, 'useEma', true) ? ema(src, len) : sma(src, len);
      const style = sel(p, 'style', ['Average True Range', 'True Range', 'Range'], 'Average True Range');
      const range: Num[] = style === 'True Range' ? trueRange(bars)
        : style === 'Range' ? rma(bars.map(b => b.h - b.l), len)
          : atr(bars, int(p, 'atrLen', 10));
      return { series: { basis, upper: add(basis, range, mult), lower: add(basis, range, -mult) } };
    },
  },
  {
    id: 'donchian', name: 'Donchian Channels', short: 'DC', category: 'Trend', overlay: true,
    inputs: [iInt('len', 'Length', 20)],
    plots: [
      { key: 'basis', label: 'Basis', kind: 'line', color: C.orange, width: 1 },
      { key: 'upper', label: 'Upper', kind: 'line', color: C.blue, width: 1 },
      { key: 'lower', label: 'Lower', kind: 'line', color: C.blue, width: 1 },
    ],
    fills: [{ a: 'upper', b: 'lower', color: 'rgba(91,141,239,0.08)' }],
    compute: (bars, p) => {
      const len = int(p, 'len', 20);
      const upper = highest(bars.map(b => b.h), len), lower = lowest(bars.map(b => b.l), len);
      return { series: { basis: upper.map((u, i) => (u == null || lower[i] == null ? null : (u + (lower[i] as number)) / 2)), upper, lower } };
    },
  },
  {
    id: 'supertrend', name: 'Supertrend', short: 'ST', category: 'Trend', overlay: true,
    inputs: [iInt('atrLen', 'ATR length', 10), iFlt('factor', 'Factor', 3, 0.1, 0.01)],
    plots: [{ key: 'st', label: 'Supertrend', kind: 'line', color: C.up }],
    compute: (bars, p) => {
      // Pine ta.supertrend. direction -1 = up trend (line below price), +1 = down trend.
      const a = atr(bars, int(p, 'atrLen', 10)), f = flt(p, 'factor', 3), n = bars.length;
      const st = nulls(n), col: (string | null)[] = new Array(n).fill(null);
      const lower = nulls(n), upper = nulls(n);
      let prevST: Num = null, prevDir: number | null = null;
      for (let i = 0; i < n; i++) {
        const av = a[i];
        if (av == null) { prevST = null; prevDir = null; continue; }
        const b = bars[i], hl2 = (b.h + b.l) / 2;
        let lb = hl2 - f * av, ub = hl2 + f * av;
        const pl = i > 0 && lower[i - 1] != null ? (lower[i - 1] as number) : 0;
        const pu = i > 0 && upper[i - 1] != null ? (upper[i - 1] as number) : 0;
        const pc = i > 0 ? bars[i - 1].c : null;
        if (pc != null) {
          lb = lb > pl || pc < pl ? lb : pl;
          ub = ub < pu || pc > pu ? ub : pu;
        }
        lower[i] = lb; upper[i] = ub;
        let dir: number;
        if (i === 0 || a[i - 1] == null) dir = 1;
        else if (prevST === upper[i - 1]) dir = b.c > ub ? -1 : 1;
        else dir = b.c < lb ? 1 : -1;
        const v = dir === -1 ? lb : ub;
        col[i] = dir === -1 ? C.up : C.down;
        st[i] = prevDir != null && dir !== prevDir ? null : v;   // gap at a flip, as TV's two plots draw it
        prevST = v; prevDir = dir;
      }
      return { series: { st }, colors: { st: col } };
    },
  },
  {
    id: 'psar', name: 'Parabolic SAR', short: 'SAR', category: 'Trend', overlay: true,
    inputs: [iFlt('start', 'Start', 0.02, 0.01, 0), iFlt('inc', 'Increment', 0.02, 0.01, 0), iFlt('max', 'Max value', 0.2, 0.01, 0)],
    plots: [{ key: 'sar', label: 'SAR', kind: 'dots', color: C.blue, width: 1 }],
    compute: (bars, p) => {
      // Line-by-line port of the Pine reference implementation of ta.sar.
      const start = flt(p, 'start', 0.02), inc = flt(p, 'inc', 0.02), max = flt(p, 'max', 0.2), n = bars.length;
      const out = nulls(n), col: (string | null)[] = new Array(n).fill(null);
      let result = 0, maxMin = 0, acc = 0, isBelow = false;
      for (let i = 1; i < n; i++) {
        const b = bars[i], b1 = bars[i - 1];
        let first = false;
        if (i === 1) {
          if (b.c > b1.c) { isBelow = true; maxMin = b.h; result = b1.l; }
          else { isBelow = false; maxMin = b.l; result = b1.h; }
          first = true; acc = start;
        }
        result = result + acc * (maxMin - result);
        if (isBelow) {
          if (result > b.l) { first = true; isBelow = false; result = Math.max(b.h, maxMin); maxMin = b.l; acc = start; }
        } else if (result < b.h) { first = true; isBelow = true; result = Math.min(b.l, maxMin); maxMin = b.h; acc = start; }
        if (!first) {
          if (isBelow) { if (b.h > maxMin) { maxMin = b.h; acc = Math.min(acc + inc, max); } }
          else if (b.l < maxMin) { maxMin = b.l; acc = Math.min(acc + inc, max); }
        }
        if (isBelow) { result = Math.min(result, b1.l); if (i > 1) result = Math.min(result, bars[i - 2].l); }
        else { result = Math.max(result, b1.h); if (i > 1) result = Math.max(result, bars[i - 2].h); }
        out[i] = result; col[i] = isBelow ? C.up : C.down;
      }
      return { series: { sar: out }, colors: { sar: col } };
    },
  },

  // -- Momentum --
  {
    id: 'rsi', name: 'Relative Strength Index', short: 'RSI', category: 'Momentum', overlay: false,
    inputs: [iInt('len', 'Length', 14), iSrc('close'), iInt('maLen', 'Smoothing (SMA) length', 14)],
    plots: [
      { key: 'rsi', label: 'RSI', kind: 'line', color: C.violet },
      { key: 'ma', label: 'RSI MA', kind: 'line', color: C.amber, width: 1 },
    ],
    levels: [{ value: 70, label: 'Overbought' }, { value: 50 }, { value: 30, label: 'Oversold' }],
    compute: (bars, p) => {
      const r = rsi(source(bars, srcIn(p)), int(p, 'len', 14));
      return { series: { rsi: r, ma: sma(r, int(p, 'maLen', 14)) } };
    },
  },
  {
    id: 'macd', name: 'MACD', short: 'MACD', category: 'Momentum', overlay: false,
    inputs: [iInt('fast', 'Fast length', 12), iInt('slow', 'Slow length', 26), iSrc('close'), iInt('signal', 'Signal smoothing', 9, 1, 50),
      iSel('oscType', 'Oscillator MA type', ['EMA', 'SMA'], 'EMA'), iSel('sigType', 'Signal MA type', ['EMA', 'SMA'], 'EMA')],
    plots: [
      { key: 'hist', label: 'Histogram', kind: 'histogram', color: C.slate },
      { key: 'macd', label: 'MACD', kind: 'line', color: C.blue },
      { key: 'signal', label: 'Signal', kind: 'line', color: C.orange, width: 1 },
    ],
    levels: [{ value: 0 }],
    compute: (bars, p) => {
      const src = source(bars, srcIn(p));
      const osc = sel(p, 'oscType', ['EMA', 'SMA'], 'EMA') === 'SMA' ? sma : ema;
      const sig = sel(p, 'sigType', ['EMA', 'SMA'], 'EMA') === 'SMA' ? sma : ema;
      const macd = add(osc(src, int(p, 'fast', 12)), osc(src, int(p, 'slow', 26)), -1);
      const signal = sig(macd, int(p, 'signal', 9));
      const hist = add(macd, signal, -1);
      // TV's four colours: above zero rising/falling, below zero rising/falling.
      const col = hist.map((h, i) => {
        if (h == null) return null;
        const prev = i > 0 ? hist[i - 1] : null;
        const rising = prev != null && prev < h;
        return h >= 0 ? (rising ? C.up : C.upSoft) : (rising ? C.downSoft : C.down);
      });
      return { series: { macd, signal, hist }, colors: { hist: col } };
    },
  },
  /* CTT - MACD Crossover Lite V1.0 (pinescripts/CTT_MACD_Crossover_Lite.pine; owner, 4 Dec 2026: "with current settings in TV").
     Only the latest cross each way: a green + under the bar where MACD last crossed over its signal, a red + over the bar
     where it last crossed under. Defaults are the owner's TradingView inputs, 3 / 10 / 16 (the script's own are 12 / 26 / 9). */
  {
    id: 'ctt-macdx', name: 'CTT MACD Crossover Lite V1.0', short: 'MACD X', category: 'CTT', overlay: true,
    inputs: [iInt('fast', 'Fast length', 3), iInt('slow', 'Slow length', 10), iInt('signal', 'Signal smoothing', 16, 1, 50)],
    plots: [],
    compute: (bars, p) => {
      const close = bars.map(b => b.c);
      const macd = add(ema(close, int(p, 'fast', 3)), ema(close, int(p, 'slow', 10)), -1);
      const signal = ema(macd, int(p, 'signal', 16));
      let up = -1, down = -1;
      for (let i = 1; i < bars.length; i++) {
        const m = macd[i], s = signal[i], mp = macd[i - 1], sp = signal[i - 1];
        if (m == null || s == null || mp == null || sp == null) continue;
        if (m > s && mp <= sp) up = i;   // ta.crossover
        if (m < s && mp >= sp) down = i;   // ta.crossunder
      }
      const glyphs: NonNullable<StudyOutput['glyphs']> = [];
      if (up >= 0) glyphs.push({ i: up, p: bars[up].l, text: '+', color: '#4caf50', below: true, tip: 'MACD crossed above its signal line (last time)' });
      if (down >= 0) glyphs.push({ i: down, p: bars[down].h, text: '+', color: '#ff5252', below: false, tip: 'MACD crossed below its signal line (last time)' });
      return { series: {}, glyphs };
    },
  },
  {
    id: 'stoch', name: 'Stochastic', short: 'Stoch', category: 'Momentum', overlay: false,
    inputs: [iInt('len', '%K length', 14), iInt('smoothK', '%K smoothing', 1), iInt('smoothD', '%D smoothing', 3)],
    plots: [
      { key: 'k', label: '%K', kind: 'line', color: C.blue },
      { key: 'd', label: '%D', kind: 'line', color: C.orange, width: 1 },
    ],
    levels: [{ value: 80, label: 'Upper' }, { value: 50 }, { value: 20, label: 'Lower' }],
    compute: (bars, p) => {
      const raw = stoch(bars.map(b => b.c), bars.map(b => b.h), bars.map(b => b.l), int(p, 'len', 14));
      const k = sma(raw, int(p, 'smoothK', 1));
      return { series: { k, d: sma(k, int(p, 'smoothD', 3)) } };
    },
  },
  {
    id: 'stoch-rsi', name: 'Stochastic RSI', short: 'Stoch RSI', category: 'Momentum', overlay: false,
    inputs: [iInt('smoothK', 'K', 3), iInt('smoothD', 'D', 3), iInt('rsiLen', 'RSI length', 14), iInt('stochLen', 'Stochastic length', 14), iSrc('close')],
    plots: [
      { key: 'k', label: 'K', kind: 'line', color: C.blue },
      { key: 'd', label: 'D', kind: 'line', color: C.orange, width: 1 },
    ],
    levels: [{ value: 80, label: 'Upper' }, { value: 50 }, { value: 20, label: 'Lower' }],
    compute: (bars, p) => {
      const r = rsi(source(bars, srcIn(p)), int(p, 'rsiLen', 14));
      const k = sma(stoch(r, r, r, int(p, 'stochLen', 14)), int(p, 'smoothK', 3));
      return { series: { k, d: sma(k, int(p, 'smoothD', 3)) } };
    },
  },
  {
    id: 'cci', name: 'Commodity Channel Index', short: 'CCI', category: 'Momentum', overlay: false,
    inputs: [iInt('len', 'Length', 20), iSrc('hlc3')],
    plots: [{ key: 'cci', label: 'CCI', kind: 'line', color: C.teal }],
    levels: [{ value: 100, label: 'Upper' }, { value: 0 }, { value: -100, label: 'Lower' }],
    compute: (bars, p) => {
      const src = source(bars, srcIn(p, 'src', 'hlc3')), len = int(p, 'len', 20);
      const ma = sma(src, len), dv = meanDev(src, len);
      return { series: { cci: src.map((v, i) => (ma[i] == null || dv[i] == null || dv[i] === 0 ? null : (v - (ma[i] as number)) / (0.015 * (dv[i] as number)))) } };
    },
  },
  {
    id: 'willr', name: 'Williams %R', short: '%R', category: 'Momentum', overlay: false,
    inputs: [iInt('len', 'Length', 14), iSrc('close')],
    plots: [{ key: 'r', label: '%R', kind: 'line', color: C.violet }],
    levels: [{ value: -20, label: 'Upper' }, { value: -50 }, { value: -80, label: 'Lower' }],
    compute: (bars, p) => {
      const len = int(p, 'len', 14), src = source(bars, srcIn(p));
      const hh = highest(bars.map(b => b.h), len), ll = lowest(bars.map(b => b.l), len);
      return {
        series: {
          r: src.map((v, i) => {
            if (hh[i] == null || ll[i] == null) return null;
            const rg = (hh[i] as number) - (ll[i] as number);
            return rg === 0 ? null : (100 * (v - (hh[i] as number))) / rg;
          }),
        },
      };
    },
  },
  {
    id: 'roc', name: 'Rate Of Change', short: 'ROC', category: 'Momentum', overlay: false,
    inputs: [iInt('len', 'Length', 9), iSrc('close')],
    plots: [{ key: 'roc', label: 'ROC', kind: 'line', color: C.blue }],
    levels: [{ value: 0 }],
    compute: (bars, p) => {
      const src = source(bars, srcIn(p)), len = int(p, 'len', 9);
      return { series: { roc: src.map((v, i) => (i < len || src[i - len] === 0 ? null : (100 * (v - src[i - len])) / src[i - len])) } };
    },
  },

  // -- CTT --
  /* CTT - 3/10 Oscillator V1.2 (pinescripts/CTT_LBR310_V1.2.pine), owner, 1 Dec 2026.
     fast = SMA3 - SMA10 of the source, slow = SMA16 of fast; histogram in the VPCI colours;
     Anti: slow rising (falling), fast fell (rose) pullBars bars in a row ending on the prior bar,
     then turns back in the slow line's direction. Marks on closed bars only (the last bar is skipped). */
  {
    id: 'ctt-310', name: 'CTT 3/10 Oscillator V1.2', short: '3/10', category: 'CTT', overlay: false,
    inputs: [iSrc('close'), iInt('fast', 'Short average', 3), iInt('slow', 'Long average', 10), iInt('sig', 'Slow line length', 16), iInt('pull', 'Anti pullback bars', 2)],
    plots: [
      { key: 'hist', label: 'Histogram', kind: 'histogram', color: 'rgba(120,123,134,0.45)' },
      { key: 'slow', label: 'Slow', kind: 'line', color: 'rgba(120,123,134,0.9)', width: 1 },
      { key: 'fast', label: 'Fast', kind: 'line', color: '#22c55e' },
    ],
    levels: [{ value: 0 }],
    compute: (bars, p) => {
      const src = source(bars, srcIn(p));
      const a = sma(src, int(p, 'fast', 3)), b = sma(src, int(p, 'slow', 10));
      const fast: Num[] = src.map((_, i) => (a[i] == null || b[i] == null ? null : (a[i] as number) - (b[i] as number)));
      const slow = sma(fast, int(p, 'sig', 16));
      const pull = int(p, 'pull', 2);
      const hc: (string | null)[] = [], fc: (string | null)[] = [];
      const marks: NonNullable<StudyOutput['marks']> = [];
      // ta.falling(x, n): x fell on each of the last n bars.
      const fell = (i: number) => { for (let k = 0; k < pull; k++) { const x = fast[i - k], y = fast[i - k - 1]; if (x == null || y == null || !(x < y)) return false; } return true; };
      const rose = (i: number) => { for (let k = 0; k < pull; k++) { const x = fast[i - k], y = fast[i - k - 1]; if (x == null || y == null || !(x > y)) return false; } return true; };
      for (let i = 0; i < src.length; i++) {
        const f = fast[i], fp = i > 0 ? fast[i - 1] : null, sl = slow[i], slp = i > 0 ? slow[i - 1] : null;
        const rising = f != null && fp != null && f > fp;
        hc.push(f == null ? null : f >= 0 ? (rising ? 'rgba(34,197,94,0.45)' : 'rgba(41,98,255,0.45)') : (rising ? 'rgba(234,179,8,0.45)' : 'rgba(239,68,68,0.45)'));
        fc.push(f == null || sl == null ? null : f >= sl ? '#22c55e' : '#ef4444');
        if (i === src.length - 1 || f == null || fp == null || sl == null || slp == null) continue;   // closed bars only
        const read = `\nFast ${f.toFixed(3)} (prior ${fp.toFixed(3)})\nSlow ${sl.toFixed(3)} ${sl > slp ? 'rising' : sl < slp ? 'falling' : 'flat'}`;
        if (sl > slp && fell(i - 1) && f > fp) marks.push({ i, dir: 'up', tip: `Buy Anti: slow line rising, fast line pulled back ${pull}+ bars and hooked up${read}` });
        if (sl < slp && rose(i - 1) && f < fp) marks.push({ i, dir: 'down', tip: `Sell Anti: slow line falling, fast line rallied ${pull}+ bars and hooked down${read}` });
      }
      return { series: { hist: fast, slow, fast }, colors: { hist: hc, fast: fc }, marks };
    },
  },

  // -- Volatility --
  {
    id: 'atr', name: 'Average True Range', short: 'ATR', category: 'Volatility', overlay: false,
    inputs: [iInt('len', 'Length', 14), iSel('smoothing', 'Smoothing', ['RMA', 'SMA', 'EMA', 'WMA'], 'RMA')],
    plots: [{ key: 'atr', label: 'ATR', kind: 'line', color: C.rose }],
    compute: (bars, p) => {
      const len = int(p, 'len', 14), tr = trueRange(bars);
      const s = sel(p, 'smoothing', ['RMA', 'SMA', 'EMA', 'WMA'], 'RMA');
      return { series: { atr: s === 'SMA' ? sma(tr, len) : s === 'EMA' ? ema(tr, len) : s === 'WMA' ? wma(tr, len) : rma(tr, len) } };
    },
  },
  {
    id: 'dmi', name: 'Directional Movement Index', short: 'ADX', category: 'Volatility', overlay: false,
    inputs: [iInt('adxLen', 'ADX smoothing', 14), iInt('diLen', 'DI length', 14)],
    plots: [
      { key: 'adx', label: 'ADX', kind: 'line', color: C.amber },
      { key: 'plus', label: '+DI', kind: 'line', color: C.up, width: 1 },
      { key: 'minus', label: '−DI', kind: 'line', color: C.down, width: 1 },
    ],
    compute: (bars, p) => {
      const diLen = int(p, 'diLen', 14), adxLen = int(p, 'adxLen', 14);
      const up: Num[] = bars.map((b, i) => (i === 0 ? null : b.h - bars[i - 1].h));
      const dn: Num[] = bars.map((b, i) => (i === 0 ? null : bars[i - 1].l - b.l));
      const pDM = up.map((u, i) => (u == null ? null : u > (dn[i] as number) && u > 0 ? u : 0));
      const mDM = dn.map((d, i) => (d == null ? null : d > (up[i] as number) && d > 0 ? d : 0));
      const tr: Num[] = trueRange(bars).map((v, i) => (i === 0 ? null : v));   // ta.tr(false): na on bar 0
      const trr = rma(tr, diLen), pr = rma(pDM, diLen), mr = rma(mDM, diLen);
      const di = (x: Num[]) => fixnan(x.map((v, i) => (v == null || trr[i] == null || trr[i] === 0 ? null : (100 * v) / (trr[i] as number))));
      const plus = di(pr), minus = di(mr);
      const dx: Num[] = plus.map((pl, i) => {
        const mi = minus[i];
        if (pl == null || mi == null) return null;
        const s = pl + mi;
        return Math.abs(pl - mi) / (s === 0 ? 1 : s);
      });
      return { series: { adx: rma(dx, adxLen).map(v => (v == null ? null : 100 * v)), plus, minus } };
    },
  },
  {
    id: 'hv', name: 'Historical Volatility', short: 'HV', category: 'Volatility', overlay: false,
    inputs: [iInt('len', 'Length', 10), iInt('periods', 'Periods per year', 365)],
    plots: [{ key: 'hv', label: 'HV', kind: 'line', color: C.teal }],
    compute: (bars, p) => {
      const logr: Num[] = bars.map((b, i) => (i === 0 || bars[i - 1].c <= 0 || b.c <= 0 ? null : Math.log(b.c / bars[i - 1].c)));
      const k = Math.sqrt(int(p, 'periods', 365));
      return { series: { hv: stdev(logr, int(p, 'len', 10)).map(v => (v == null ? null : 100 * v * k)) } };
    },
  },

  // -- Volume --
  {
    id: 'obv', name: 'On Balance Volume', short: 'OBV', category: 'Volume', overlay: false,
    inputs: [],
    plots: [{ key: 'obv', label: 'OBV', kind: 'line', color: C.blue }],
    compute: bars => {
      let cum = 0;
      return { series: { obv: bars.map((b, i) => { if (i > 0) cum += Math.sign(b.c - bars[i - 1].c) * (Number.isFinite(b.v) ? b.v : 0); return cum; }) } };
    },
  },
  {
    id: 'mfi', name: 'Money Flow Index', short: 'MFI', category: 'Volume', overlay: false,
    inputs: [iInt('len', 'Length', 14)],
    plots: [{ key: 'mfi', label: 'MFI', kind: 'line', color: C.violet }],
    levels: [{ value: 80, label: 'Overbought' }, { value: 50 }, { value: 20, label: 'Oversold' }],
    compute: (bars, p) => {
      const src = source(bars, 'hlc3'), v = vols(bars), ch = change(src), len = int(p, 'len', 14);
      const upper = msum(ch.map((c, i) => (c == null ? null : c <= 0 ? 0 : v[i] * src[i])), len);
      const lower = msum(ch.map((c, i) => (c == null ? null : c >= 0 ? 0 : v[i] * src[i])), len);
      return {
        series: {
          mfi: upper.map((u, i) => {
            const l = lower[i];
            if (u == null || l == null) return null;
            if (l === 0) return u === 0 ? null : 100;
            return 100 - 100 / (1 + u / l);
          }),
        },
      };
    },
  },
  {
    /* Today's session by default, or the bars on screen; POC plus the 70% value area (owner, 13 Dec 2026). The chart
       picks the bars for "Today" (ChartPane); this only bins what it is given. */
    id: 'vp', name: 'Volume Profile', short: 'VP', category: 'Volume', overlay: true,
    inputs: [iSel('range', 'Range', ['Today', 'Visible'], 'Today'), iInt('rowPx', 'Row height (px)', 12, 4, 60), iBool('va', 'Value area (70%)', true)],   // rows the same thickness on every chart (owner, 13 Dec 2026); the chart turns px into a row count
    plots: [],
    compute: (bars, p) => {
      const nb = Math.min(200, int(p, 'bins', 24));
      let lo = Infinity, hi = -Infinity;
      for (const b of bars) { if (Number.isFinite(b.l) && b.l < lo) lo = b.l; if (Number.isFinite(b.h) && b.h > hi) hi = b.h; }
      if (!Number.isFinite(lo) || !Number.isFinite(hi)) return { series: {}, profile: [], poc: null };
      const span = hi - lo;
      const rows = span > 0 ? nb : 1;
      const step = span > 0 ? span / rows : 0;
      const profile = Array.from({ length: rows }, (_, k) => ({ lo: lo + k * step, hi: k === rows - 1 ? hi : lo + (k + 1) * step, vol: 0, upVol: 0 }));
      const binOf = (x: number) => (step > 0 ? Math.min(rows - 1, Math.max(0, Math.floor((x - lo) / step))) : 0);
      for (const b of bars) {
        const v = Number.isFinite(b.v) && b.v > 0 ? b.v : 0;
        if (v === 0 || !Number.isFinite(b.l) || !Number.isFinite(b.h)) continue;
        const up = b.c >= b.o;
        const bl = Math.min(b.l, b.h), bh = Math.max(b.l, b.h), r = bh - bl;
        const k0 = binOf(bl), k1 = binOf(bh);
        if (r <= 0 || k0 === k1) { profile[k0].vol += v; if (up) profile[k0].upVol += v; continue; }
        for (let k = k0; k <= k1; k++) {
          const ov = Math.min(bh, profile[k].hi) - Math.max(bl, profile[k].lo);
          if (ov <= 0) continue;
          const share = (v * ov) / r;
          profile[k].vol += share; if (up) profile[k].upVol += share;
        }
      }
      let best = -1, poc: number | null = null, pk = -1;
      profile.forEach((row, k) => { if (row.vol > best) { best = row.vol; poc = (row.lo + row.hi) / 2; pk = k; } });
      const va = bool(p, 'va', true) && best > 0 ? valueArea(profile, pk, 0.7) : null;
      return { series: {}, profile, poc: best > 0 ? poc : null, vah: va?.vah ?? null, val: va?.val ?? null };
    },
  },
];

// ---- registry -------------------------------------------------------------------------------

export function defaultInputs(def: StudyDef): Record<string, number | string | boolean> {
  const out: Record<string, number | string | boolean> = {};
  for (const i of def.inputs) out[i.key] = i.default;
  return out;
}

/** Wraps each compute: defaults under the caller's inputs, every plot key present and full-length. */
function harden(def: RawDef): StudyDef {
  const raw = def.compute;
  return {
    ...def,
    compute(bars, inp) {
      const list = Array.isArray(bars) ? bars : [];
      const res = raw(list, { ...defaultInputs(def), ...(inp ?? {}) });
      const n = list.length;
      const series: Record<string, (number | null)[]> = {};
      for (const pl of def.plots) {
        const s = res.series[pl.key];
        series[pl.key] = s && s.length === n ? s.map(v => (v == null || !Number.isFinite(v) ? null : v)) : new Array(n).fill(null);
      }
      return { ...res, series };
    },
  };
}

export const STUDIES: StudyDef[] = RAW.map(harden);

export function studyById(id: string): StudyDef | undefined {
  return STUDIES.find(s => s.id === id);
}
