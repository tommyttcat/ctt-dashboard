/* lib/chart/indicators.ts — the owner's Pine indicators, ported for the CTT chart (/admin/chart).
 *
 * 30 Nov 2026, v1 of the CTT chart. Ports, not imports: each function follows the Pine source in
 * CTT/pinescripts line by line, with the version named on each. Pure (only the market calendar, no I/O) so the
 * client draws from it and scripts/chartIndicators.test.mts pins it.
 *
 *   EMA Clouds V1.7      — emaClouds()
 *   OR & Period Levels V2.4 — orLevels()
 *   RMV V1.0 / RMVE V1.4 — rmvSeries(), rmeSeries(), rmveRegime()
 *
 * Pine semantics kept on purpose:
 *   - ta.ema / ta.rma seed with the SMA of the first `len` values (so the first len-1 are null).
 *   - ta.atr = rma(true range); the first bar's true range is high - low.
 *   - ta.highest / ta.lowest are null until a full window exists.
 * Known gaps vs TradingView (not hidden):
 *   - EMA Clouds: the per-cloud higher-timeframe option is not ported (every cloud is on the
 *     chart's timeframe, the V1.7 default).
 *   - OR Levels: Pine builds the opening range from 1-minute data on every timeframe. Here a
 *     15m / 1h chart gets today's levels from 1-minute bars the server sends (`exact`), but
 *     history days on those charts use the chart's own bars, so their OR can be wider.
 *   - RMVE: the RME higher-timeframe option and the BDRD link are not ported.
 */

import { inRth } from '../marketCalendar';

export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }
export type Num = number | null;

// ---- Pine primitives ------------------------------------------------------------------------

export function sma(src: Num[], len: number): Num[] {
  const out: Num[] = new Array(src.length).fill(null);
  let sum = 0, n = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (v == null) { sum = 0; n = 0; continue; }
    sum += v; n++;
    if (n > len) { sum -= src[i - len] as number; n = len; }
    if (n === len) out[i] = sum / len;
  }
  return out;
}

/** Pine ta.ema: alpha 2/(len+1), seeded with the SMA of the first `len` values. */
export function ema(src: Num[], len: number): Num[] {
  return recursiveMa(src, len, 2 / (len + 1));
}

/** Pine ta.rma (Wilder): alpha 1/len, SMA seed. */
export function rma(src: Num[], len: number): Num[] {
  return recursiveMa(src, len, 1 / len);
}

function recursiveMa(src: Num[], len: number, alpha: number): Num[] {
  const out: Num[] = new Array(src.length).fill(null);
  let prev: number | null = null;
  let seedSum = 0, seedN = 0;
  for (let i = 0; i < src.length; i++) {
    const v = src[i];
    if (v == null) continue;
    if (prev == null) {
      seedSum += v; seedN++;
      if (seedN === len) { prev = seedSum / len; out[i] = prev; }
      continue;
    }
    prev = alpha * v + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}

export function trueRange(bars: Bar[]): number[] {
  return bars.map((b, i) => i === 0
    ? b.h - b.l
    : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)));
}

export function atr(bars: Bar[], len: number): Num[] { return rma(trueRange(bars), len); }

export function highest(src: Num[], len: number): Num[] {
  return src.map((_, i) => {
    if (i < len - 1) return null;
    let m = -Infinity;
    for (let j = i - len + 1; j <= i; j++) { const v = src[j]; if (v == null) return null; if (v > m) m = v; }
    return m;
  });
}

export function lowest(src: Num[], len: number): Num[] {
  return src.map((_, i) => {
    if (i < len - 1) return null;
    let m = Infinity;
    for (let j = i - len + 1; j <= i; j++) { const v = src[j]; if (v == null) return null; if (v < m) m = v; }
    return m;
  });
}

// ---- New York clock -------------------------------------------------------------------------

const ET_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const etCache = new Map<number, { date: string; mins: number }>();

/** ET calendar date (YYYY-MM-DD) and minutes after midnight for a UTC ms timestamp. */
export function etClock(ms: number): { date: string; mins: number } {
  const hit = etCache.get(ms);
  if (hit) return hit;
  const p: Record<string, string> = {};
  for (const part of ET_FMT.formatToParts(new Date(ms))) p[part.type] = part.value;
  const r = { date: `${p.year}-${p.month}-${p.day}`, mins: Number(p.hour) * 60 + Number(p.minute) };
  if (etCache.size > 20000) etCache.clear();
  etCache.set(ms, r);
  return r;
}

// ---- EMA Clouds V1.7 ------------------------------------------------------------------------

export interface CloudSpec { short: number; long: number; bull: string; bear: string; on: boolean }

/** V1.7 defaults: clouds 1-3 on, 4-5 off; hl2 source; EMA. Colours are the Pine bull/bear
 *  colours; the chart draws every fill at 85% transparency, as V1.7 fixes it. */
export const CLOUD_DEFAULTS: CloudSpec[] = [
  { short: 8, long: 9, bull: '#036103', bear: '#880e4f', on: true },
  { short: 5, long: 12, bull: '#4caf50', bear: '#f44336', on: true },
  { short: 34, long: 50, bull: '#2196f3', bear: '#ffb74d', on: true },
  { short: 72, long: 89, bull: '#009688', bear: '#f06292', on: false },
  { short: 180, long: 200, bull: '#05bed5', bear: '#e65100', on: false },
];

export interface CloudSeries { spec: CloudSpec; short: Num[]; long: Num[] }

export function emaClouds(bars: Bar[], specs: CloudSpec[] = CLOUD_DEFAULTS, type: 'EMA' | 'SMA' = 'EMA'): CloudSeries[] {
  const hl2 = bars.map(b => (b.h + b.l) / 2);
  const ma = (len: number) => (type === 'SMA' ? sma(hl2, len) : ema(hl2, len));
  return specs.filter(s => s.on).map(spec => ({ spec, short: ma(spec.short), long: ma(spec.long) }));
}

// ---- OR & Period Levels V2.4 ----------------------------------------------------------------

export interface DayLevels {
  date: string;
  orh: Num; orl: Num; pmh: Num; pml: Num; rthOpen: Num;
  pdh: Num; pdl: Num; pdc: Num; atr: Num;
  /** time (ms) of the first regular-hours bar — where the OR box starts. */
  orStart: number | null;
}

export type OrMarkKind = 'ORB_UP' | 'ORB_DN' | 'BREAK_UP' | 'FAIL_DN' | 'BREAK_DN' | 'FAIL_UP' | 'SPRING' | 'REJECT';
export interface OrMark { t: number; kind: OrMarkKind; price: number; tip: string }

/** Opening-range length: 15 minutes, as the owner's TradingView OR Levels is set (ORH / ORL matched it, 1 Dec 2026). */
export const OR_MINUTES = 15;

export interface OrOptions {
  orMinutes?: number;   // 15 — the owner's TradingView OR Levels setting (V2.4's own default is 5; checked 1 Dec 2026)
  volMult?: number;     // 3.0  (opening momentum volume spike)
  volLen?: number;      // 10
  atrLen?: number;      // 10
  swingLen?: number;    // 10
  trapVolMult?: number; // 1.5
}

/** Today's exact levels from 1-minute bars (the server sends them for 15m / 1h charts). */
export interface ExactLevels { date: string; orh: Num; orl: Num; pmh: Num; pml: Num; rthOpen: Num }

/** Pre-market high/low (4:00-9:30 ET), opening range (9:30 + orMinutes) and the regular-hours
 *  open, per ET date, from intraday bars stamped with their opening time. */
export function sessionLevels(bars: Bar[], orMinutes = OR_MINUTES): Map<string, ExactLevels & { orStart: number | null }> {
  const out = new Map<string, ExactLevels & { orStart: number | null }>();
  for (const b of bars) {
    const { date, mins } = etClock(b.t);
    let d = out.get(date);
    if (!d) { d = { date, orh: null, orl: null, pmh: null, pml: null, rthOpen: null, orStart: null }; out.set(date, d); }
    if (mins >= 240 && mins < 570) {
      d.pmh = d.pmh == null ? b.h : Math.max(d.pmh, b.h);
      d.pml = d.pml == null ? b.l : Math.min(d.pml, b.l);
    }
    if (mins >= 570 && mins < 570 + orMinutes) {
      if (d.rthOpen == null) d.rthOpen = b.o;
      d.orh = d.orh == null ? b.h : Math.max(d.orh, b.h);
      d.orl = d.orl == null ? b.l : Math.min(d.orl, b.l);
    }
    if (d.orStart == null && inRth(date, mins)) d.orStart = b.t;
  }
  return out;
}

/** Previous-day high/low/close and the 10-day ATR of COMPLETED days, keyed by the session date
 *  they apply to (Pine: request.security "D" with [1] + lookahead_on). `daily` is oldest first,
 *  each bar stamped at its session (any time on that ET date). */
export function priorDayMap(daily: Bar[], atrLen = 10): Map<string, { pdh: number; pdl: number; pdc: number; atr: Num }> {
  const a = atr(daily, atrLen);
  const out = new Map<string, { pdh: number; pdl: number; pdc: number; atr: Num }>();
  for (let i = 1; i < daily.length; i++) {
    const p = daily[i - 1];
    out.set(etClock(daily[i].t).date, { pdh: p.h, pdl: p.l, pdc: p.c, atr: a[i - 1] });
  }
  return out;
}

/** Levels for the session `date` when it is newer than the last daily bar (a forming day the
 *  daily feed has not stamped yet): the last daily bar is its prior day. */
function priorFor(date: string, daily: Bar[], map: ReturnType<typeof priorDayMap>, atrLen: number) {
  const hit = map.get(date);
  if (hit) return hit;
  const last = daily[daily.length - 1];
  if (!last || etClock(last.t).date >= date) return null;
  const a = atr(daily, atrLen);
  return { pdh: last.h, pdl: last.l, pdc: last.c, atr: a[a.length - 1] };
}

export interface OrResult { today: DayLevels | null; marks: OrMark[] }

/** OR & Period Levels V2.4 over intraday bars (extended hours included, oldest first). */
export function orLevels(bars: Bar[], daily: Bar[], opts: OrOptions = {}, exact?: ExactLevels | null): OrResult {
  const orMin = opts.orMinutes ?? OR_MINUTES, volMult = opts.volMult ?? 3, volLen = opts.volLen ?? 10;
  const atrLen = opts.atrLen ?? 10, swingLen = opts.swingLen ?? 10, trapMult = opts.trapVolMult ?? 1.5;
  if (bars.length === 0) return { today: null, marks: [] };

  const sess = sessionLevels(bars, orMin);
  if (exact) {
    const d = sess.get(exact.date);
    if (d) Object.assign(d, { orh: exact.orh, orl: exact.orl, pmh: exact.pmh, pml: exact.pml, rthOpen: exact.rthOpen ?? d.rthOpen });
  }
  const prior = priorDayMap(daily, atrLen);

  // Usual volume at this time of day (V1.1): an EMA per minute-of-day over RTH bars.
  const volSma = sma(bars.map(b => b.v), volLen);
  const todVol = new Map<number, number>();
  const alpha = 2 / (volLen + 1);
  const swingHi = highest([null, ...bars.map(b => b.h)].slice(0, bars.length), swingLen);   // highest(high[1], n)
  const swingLo = lowest([null, ...bars.map(b => b.l)].slice(0, bars.length), swingLen);

  const marks: OrMark[] = [];
  let curDate = '';
  let momUp = false, momUpFail = false, momDn = false, momDnFail = false, orbUp = false, orbDn = false;
  let lastSpring = -Infinity, lastReject = -Infinity;
  // Running levels as Pine sees them bar by bar (security without lookahead): OR / PM build up
  // through the session, so a 9:31 bar must not see the 9:34 high.
  let run = { orh: null as Num, orl: null as Num, pmh: null as Num, pml: null as Num, rthOpen: null as Num };

  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const { date, mins } = etClock(b.t);
    if (date !== curDate) {
      curDate = date;
      momUp = momUpFail = momDn = momDnFail = orbUp = orbDn = false;
      run = { orh: null, orl: null, pmh: null, pml: null, rthOpen: null };
    }
    if (mins >= 240 && mins < 570) {
      run.pmh = run.pmh == null ? b.h : Math.max(run.pmh, b.h);
      run.pml = run.pml == null ? b.l : Math.min(run.pml, b.l);
    }
    if (mins >= 570 && mins < 570 + orMin) {
      if (run.rthOpen == null) run.rthOpen = b.o;
      run.orh = run.orh == null ? b.h : Math.max(run.orh, b.h);
      run.orl = run.orl == null ? b.l : Math.min(run.orl, b.l);
    }
    // The exact 1-minute levels replace the running ones once the OR is complete.
    if (exact && exact.date === date && mins >= 570 + orMin) {
      run.orh = exact.orh; run.orl = exact.orl; run.rthOpen = exact.rthOpen ?? run.rthOpen;
    }
    if (exact && exact.date === date && mins >= 570) { run.pmh = exact.pmh; run.pml = exact.pml; }

    const isRth = inRth(date, mins);
    const base0 = todVol.get(mins);
    const volBase = base0 ?? volSma[i];
    if (isRth) todVol.set(mins, base0 == null ? b.v : base0 + (b.v - base0) * alpha);
    const hiVol = volBase != null && b.v >= volBase * volMult;
    const trapVol = trapMult <= 0 || (volBase != null && b.v >= volBase * trapMult);

    const pd = priorFor(date, daily, prior, atrLen);
    const body = Math.abs(b.c - b.o);
    const green = b.c > b.o, red = b.c < b.o;
    const gateUp = run.rthOpen != null && pd != null && run.rthOpen > pd.pdh && run.rthOpen > pd.pdc;
    const gateDn = run.rthOpen != null && pd != null && run.rthOpen < pd.pdl && run.rthOpen < pd.pdc;

    if (isRth && gateUp && !momUp && run.pmh != null && b.c > run.pmh && green && b.h - b.c <= body / 2 && hiVol) {
      momUp = true; marks.push({ t: b.t, kind: 'BREAK_UP', price: b.l, tip: 'Break ↑: opened above yesterday\'s high and close, then closed above the pre-market high on a volume spike' });
    } else if (isRth && momUp && !momUpFail && run.pmh != null && b.c < run.pmh) {
      momUpFail = true; marks.push({ t: b.t, kind: 'FAIL_DN', price: b.h, tip: 'Fail ↓: closed back below the pre-market high after the break' });
    }
    if (isRth && gateDn && !momDn && run.pml != null && b.c < run.pml && red && b.c - b.l <= body / 2 && hiVol) {
      momDn = true; marks.push({ t: b.t, kind: 'BREAK_DN', price: b.h, tip: 'Break ↓: opened below yesterday\'s low and close, then closed below the pre-market low on a volume spike' });
    } else if (isRth && momDn && !momDnFail && run.pml != null && b.c > run.pml) {
      momDnFail = true; marks.push({ t: b.t, kind: 'FAIL_UP', price: b.l, tip: 'Fail ↑: closed back above the pre-market low after the breakdown' });
    }
    const orDone = mins >= 570 + orMin;
    if (isRth && orDone && !orbUp && run.orh != null && b.c > run.orh) {
      orbUp = true; marks.push({ t: b.t, kind: 'ORB_UP', price: b.l, tip: `ORB ↑: first close above the opening range high ${run.orh.toFixed(2)}` });
    }
    if (isRth && orDone && !orbDn && run.orl != null && b.c < run.orl) {
      orbDn = true; marks.push({ t: b.t, kind: 'ORB_DN', price: b.h, tip: `ORB ↓: first close below the opening range low ${run.orl.toFixed(2)}` });
    }
    const sh = swingHi[i], sl = swingLo[i];
    if (isRth && sl != null && b.l < sl && b.c > sl && green && trapVol && i - lastSpring > swingLen) {
      lastSpring = i;
      marks.push({ t: b.t, kind: 'SPRING', price: b.l, tip: `Spring: dipped under the ${swingLen}-bar low ${sl.toFixed(2)} and closed back above it` });
    }
    if (isRth && sh != null && b.h > sh && b.c < sh && red && trapVol && i - lastReject > swingLen) {
      lastReject = i;
      marks.push({ t: b.t, kind: 'REJECT', price: b.h, tip: `Reject: poked over the ${swingLen}-bar high ${sh.toFixed(2)} and closed back below it` });
    }
  }

  const lastDate = etClock(bars[bars.length - 1].t).date;
  const s = sess.get(lastDate)!;
  const pd = priorFor(lastDate, daily, prior, atrLen);
  const today: DayLevels = {
    date: lastDate, orh: s.orh, orl: s.orl, pmh: s.pmh, pml: s.pml, rthOpen: s.rthOpen,
    pdh: pd?.pdh ?? null, pdl: pd?.pdl ?? null, pdc: pd?.pdc ?? null, atr: pd?.atr ?? null, orStart: s.orStart,
  };
  return { today, marks };
}

export interface LevelLine { price: number; name: string; kind: 'or' | 'pd' | 'pm' | 'atr' }

/** The V2.4 lines for today, with equal prices merged into one label ("ORH/PDH"). */
export function levelLines(d: DayLevels, atrSmall = 0.5): LevelLine[] {
  const raw: LevelLine[] = [];
  const add = (p: Num, name: string, kind: LevelLine['kind']) => { if (p != null && Number.isFinite(p)) raw.push({ price: p, name, kind }); };
  add(d.orh, 'ORH', 'or'); add(d.orl, 'ORL', 'or');
  add(d.pdh, 'PDH', 'pd'); add(d.pdl, 'PDL', 'pd');
  add(d.pmh, 'PMH', 'pm'); add(d.pml, 'PML', 'pm');
  if (d.rthOpen != null && d.atr != null) {
    add(d.rthOpen + d.atr * atrSmall, `+${atrSmall} ATR`, 'atr');
    add(d.rthOpen - d.atr * atrSmall, `-${atrSmall} ATR`, 'atr');
  }
  const merged: LevelLine[] = [];
  for (const l of raw) {
    const m = merged.find(x => x.price === l.price);
    if (m) m.name += '/' + l.name; else merged.push({ ...l });
  }
  return merged;
}

// ---- RMV V1.0 / RMVE V1.4 -------------------------------------------------------------------

/** Composite ATR (5/10/15) ranked over the last `lookback` bars: 0 = quietest, 100 = busiest. */
export function rmvSeries(bars: Bar[], lookback = 15, lens: [number, number, number] = [5, 10, 15]): Num[] {
  const [a1, a2, a3] = lens.map(l => atr(bars, l));
  const vol: Num[] = bars.map((_, i) => (a1[i] == null || a2[i] == null || a3[i] == null ? null : ((a1[i] as number) + (a2[i] as number) + (a3[i] as number)) / 3));
  const hi = highest(vol, lookback), lo = lowest(vol, lookback);
  return vol.map((v, i) => {
    if (v == null || hi[i] == null || lo[i] == null) return null;
    const span = (hi[i] as number) - (lo[i] as number);
    return span > 0 ? ((v - (lo[i] as number)) / span) * 100 : 0;
  });
}

/** RME: stretch from the 50 SMA scaled to the biggest stretch of the last 250 bars (-100..100). */
export function rmeSeries(bars: Bar[], maLen = 50, lookback = 250, maType: 'SMA' | 'EMA' = 'SMA'): { rme: Num[]; ext: Num[] } {
  const closes = bars.map(b => b.c);
  const ma = maType === 'SMA' ? sma(closes, maLen) : ema(closes, maLen);
  const ext: Num[] = closes.map((c, i) => (ma[i] == null ? null : ma[i] !== 0 ? ((c - (ma[i] as number)) / (ma[i] as number)) * 100 : 0));
  const maxE = highest(ext.map(e => (e == null ? null : Math.max(e, 0))), lookback);
  const minE = lowest(ext.map(e => (e == null ? null : Math.min(e, 0))), lookback);
  const rme: Num[] = ext.map((e, i) => {
    if (e == null || maxE[i] == null || minE[i] == null) return null;
    if (e > 0) return (maxE[i] as number) > 0 ? (e / (maxE[i] as number)) * 100 : 0;
    if (e < 0) return (minE[i] as number) < 0 ? (e / Math.abs(minE[i] as number)) * 100 : 0;
    return 0;
  });
  return { rme, ext };
}

export interface RmveBar {
  regime: string;        // CIL↑ / SPR / LDD / BRK↑ / TRD↑ / CLX↑ / STR↑ / DFT↑ … ('' while warming up)
  tone: 'up' | 'down' | 'warn' | 'neutral';
  live: string;          // the V1.4 hover sentence
  squeeze: boolean; expansion: boolean; sqzBars: number;
  breakout: 0 | 1 | -1;
}

export interface RmveOptions { sqz?: number; deep?: number; extreme?: number; exp?: number; minSqzBars?: number; ob?: number; os?: number }

/** RMVE V1.4's composite regime per bar (the table's first cell). */
export function rmveRegime(bars: Bar[], rmv: Num[], rme: Num[], o: RmveOptions = {}): RmveBar[] {
  const sqzT = o.sqz ?? 20, extremeT = o.extreme ?? 5, expT = o.exp ?? 70, minBars = o.minSqzBars ?? 3;
  const ob = o.ob ?? 70, os = o.os ?? -70, bias = ob * 0.3;
  const out: RmveBar[] = [];
  let sqzBars = 0, prevSqz = false, prevBars = 0;
  let sqzHi: Num = null, sqzLo: Num = null;
  for (let i = 0; i < bars.length; i++) {
    const r = rmv[i], e = rme[i], b = bars[i];
    if (r == null || e == null) { out.push({ regime: '', tone: 'neutral', live: '', squeeze: false, expansion: false, sqzBars: 0, breakout: 0 }); prevSqz = false; prevBars = 0; sqzBars = 0; continue; }
    const squeeze = r <= sqzT, expansion = r >= expT, isOb = e >= ob, isOs = e <= os;
    const prevHi = sqzHi, prevLo = sqzLo;
    sqzBars = squeeze ? sqzBars + 1 : 0;
    const release = prevBars >= minBars && !squeeze && prevSqz;
    if (squeeze && !prevSqz) { sqzHi = b.h; sqzLo = b.l; }
    else if (squeeze) { sqzHi = Math.max(sqzHi ?? b.h, b.h); sqzLo = Math.min(sqzLo ?? b.l, b.l); }
    const brk: 0 | 1 | -1 = release ? (b.c > (prevHi ?? b.h) ? 1 : b.c < (prevLo ?? b.l) ? -1 : 0) : 0;
    const star = squeeze && r <= extremeT ? '★' : '';
    const up = e >= 0, strong = Math.abs(e) > bias;
    let regime: string, tone: RmveBar['tone'], live: string;
    if (brk !== 0) {
      regime = brk === 1 ? 'BRK↑' : 'BRK↓'; tone = brk === 1 ? 'up' : 'down';
      live = brk === 1 ? 'Squeeze released and closed above its range — breakout up' : 'Squeeze released and closed below its range — breakout down';
    } else if (squeeze) {
      if (isOb) { regime = 'LDD' + star; tone = 'warn'; live = 'Squeeze while overbought — coiled but already stretched up'; }
      else if (isOs) { regime = 'SPR' + star; tone = 'up'; live = 'Squeeze while oversold — coiled and stretched down, bounce setup'; }
      else { regime = (up ? 'CIL↑' : 'CIL↓') + star; tone = strong ? (up ? 'up' : 'down') : 'neutral'; live = `Squeeze, ${strong ? '' : 'slightly '}leaning ${up ? 'up (price above the average)' : 'down (price below the average)'}`; }
    } else if (expansion) {
      if (isOb) { regime = 'CLX↑'; tone = 'warn'; live = 'Volatility expanding and overbought — exhaustion risk'; }
      else if (isOs) { regime = 'CLX↓'; tone = 'warn'; live = 'Volatility expanding and oversold — exhaustion risk'; }
      else if (up) { regime = 'TRD↑'; tone = 'up'; live = 'Volatility expanding, price above the average — trend up'; }
      else { regime = 'TRD↓'; tone = 'down'; live = 'Volatility expanding, price below the average — trend down'; }
    } else if (isOb) { regime = 'STR↑'; tone = 'warn'; live = 'Normal volatility, overbought — stretched, may pull back'; }
    else if (isOs) { regime = 'STR↓'; tone = 'warn'; live = 'Normal volatility, oversold — stretched, may bounce'; }
    else { regime = up ? 'DFT↑' : 'DFT↓'; tone = strong ? (up ? 'up' : 'down') : 'neutral'; live = `No squeeze, no stretch — drifting ${up ? 'above' : 'below'} the average`; }
    out.push({ regime, tone, live, squeeze, expansion, sqzBars, breakout: brk });
    prevSqz = squeeze; prevBars = sqzBars;
  }
  return out;
}
