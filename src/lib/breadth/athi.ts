/* lib/breadth/athi.ts — our own ATHI / ATLO: how many stocks trade at today's high / today's low.
 *
 * Owner, 1 Dec 2026: TradingView's ATHI.US / ATLO.US ("US stocks at today's high / low") exist only
 * on TradingView; no provider we have sells them. So we count them ourselves from Polygon's snapshot of
 * EVERY US ticker (one call, ~13,000; ETFs and all, like ATHI.US), once a minute from 7:00 ET.
 * v1 (Webull, the ~920 Liquid Leaders stocks, real time) read 0-70 against TradingView's ~1,000 and looked
 * nothing like it (owner, 1 Dec 2026); the all-US count read 1,207 / 650 against TV's ~1,000 / 590.
 * Polygon is 15 minutes delayed on the Starter plan and real time on Advanced — the same code either way:
 * each sample is stamped with the DATA's time, not the clock's.
 *
 * Stored (KV): one list per session day, one "minute,athi,atlo,traded" string per sample
 * (athiDayKey), and one field per closed day in a hash (ATHI_DAILY_HASH, "athi,atlo").
 *
 * MKM (market momentum) is the dashboard scorecard's formula (api/scanner/run), run here on whatever
 * series the chart shows: raw = 1000·(H−L)/(H+L), EMA10 − EMA21 of that, scaled 0-100 against the
 * last 500 bars, signal EMA9. Pure functions below; scripts/athi.test.mts pins them.
 */

export const ATHI_UNIVERSE_KEY = 'athi_universe_v1';
export const ATHI_DAILY_KEY = 'athi_daily_v1';   // v1 list (1 Dec, never filled: the first close was due 16:00)
export const ATHI_DAILY_HASH = 'athi_daily_v2';   // date → "athi,atlo", one field a day, so a re-run overwrites
/* v2 = the all-US Polygon count. v1 (athi_day_v1, the Webull ~920-name count, 1 Dec 11:43-12:40 ET) is left to expire. */
export const athiDayKey = (date: string) => `athi_day_v2:${date}`;
export const ATHI_DAY_TTL = 45 * 86400;   // intraday samples kept 45 days

export interface Sample { m: number; h: number; l: number; n: number }   // m = ET minute of the day
export interface DailyPoint { d: string; h: number; l: number }

/** A snapshot row reduced to what the count needs. */
export interface Px { price: number; high: number; low: number; volume: number }

/** Count names at today's high / low. A name with no trade today, or a flat range, counts for neither. */
export function countAt(quotes: Px[]): { h: number; l: number; n: number } {
  let h = 0, l = 0, n = 0;
  for (const q of quotes) {
    if (!(q.price > 0) || !(q.high > 0) || !(q.low > 0) || !(q.volume > 0)) continue;
    n++;
    if (!(q.high > q.low)) continue;
    if (q.price >= q.high) h++;
    else if (q.price <= q.low) l++;
  }
  return { h, l, n };
}

export const encodeSample = (s: Sample) => `${s.m},${s.h},${s.l},${s.n}`;
export function decodeSample(x: string): Sample | null {
  const [m, h, l, n] = String(x).split(',').map(Number);
  return [m, h, l, n].every(Number.isFinite) ? { m, h, l, n } : null;
}
export const encodeDaily = (p: DailyPoint) => `${p.d},${p.h},${p.l}`;
export function decodeDaily(x: string): DailyPoint | null {
  const [d, h, l] = String(x).split(',');
  const H = Number(h), L = Number(l);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(H) && Number.isFinite(L) ? { d, h: H, l: L } : null;
}

/** The chart's time for an ET wall-clock minute: New York clock written as UTC seconds (ChartPane toChartTime). */
export function wallTime(date: string, minute: number): number {
  const [y, mo, d] = date.split('-').map(Number);
  return Date.UTC(y, mo - 1, d, Math.floor(minute / 60), minute % 60) / 1000;
}

export interface BreadthBar { t: number; h: number; l: number }   // t: chart time (ET wall clock as UTC seconds), bar open

/** Session-anchored buckets (9:30 ET, pre-market from 7:00): each bar takes the LAST sample in it (a count is a level, not a flow). */
export function bucketSamples(date: string, samples: Sample[], minutes: number): BreadthBar[] {
  const OPEN = 570, PRE = 420;   // pre-market from 7:00 ET, buckets anchored on 9:30 both ways
  const out = new Map<number, BreadthBar>();
  for (const s of [...samples].sort((a, b) => a.m - b.m)) {
    if (s.m < PRE) continue;
    const b = OPEN + Math.floor(Math.min(s.m - OPEN, 389) / minutes) * minutes;   // 16:00 joins the last bar
    out.set(b, { t: wallTime(date, b), h: s.h, l: s.l });
  }
  return [...out.values()].sort((a, b) => a.t - b.t);
}

/** Weekly bars from daily points: the week's last day. */
export function weeklyOf(days: DailyPoint[]): BreadthBar[] {
  const out = new Map<string, BreadthBar>();
  for (const p of [...days].sort((a, b) => (a.d < b.d ? -1 : 1))) {
    const dt = new Date(`${p.d}T12:00:00Z`);
    const monday = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 86400_000).toISOString().slice(0, 10);
    out.set(monday, { t: Math.round(Date.parse(`${monday}T00:00:00Z`) / 1000), h: p.h, l: p.l });
  }
  return [...out.values()];
}

const ema = (x: number[], p: number) => { const k = 2 / (p + 1), r: number[] = []; x.forEach((v, i) => r.push(i ? v * k + r[i - 1] * (1 - k) : v)); return r; };

/** MKM per bar (null until 22 bars), and its signal line. */
export function mkmSeries(bars: { h: number; l: number }[]): { mkm: (number | null)[]; signal: (number | null)[] } {
  const n = bars.length;
  if (n < 22) return { mkm: bars.map(() => null), signal: bars.map(() => null) };
  const raw = bars.map(b => ((b.h - b.l) / (b.h + b.l + 1e-10)) * 1000);
  const f = ema(raw, 10), s = ema(raw, 21);
  const mom = f.map((v, i) => v - s[i]);
  const scaled: number[] = [];
  for (let i = 0; i < n; i++) {
    let hi = -Infinity, lo = Infinity;
    for (let j = Math.max(0, i - 499); j <= i; j++) { if (mom[j] > hi) hi = mom[j]; if (mom[j] < lo) lo = mom[j]; }
    scaled.push(hi - lo === 0 ? 50 : (100 * (mom[i] - lo)) / (hi - lo));
  }
  const sig = ema(scaled, 9);
  // The first 21 bars are the EMAs warming up: not shown.
  const r1 = (v: number) => Math.round(v * 10) / 10;   // one decimal, as the scorecard
  return { mkm: scaled.map((v, i) => (i < 21 ? null : r1(v))), signal: sig.map((v, i) => (i < 21 ? null : r1(v))) };
}

/* ---- Advanced Market Breadth Momentum ("Adv Breadth Mom", the owner's Pine script "Market Breadth
   Analyzer [Highs vs Lows]", ported 1 Dec 2026 with its defaults) ----
   raw = highs − lows ("Net"); momentum = EMA fast − EMA slow of raw (McClellan style); signal = EMA of
   that. Pine's ta.ema seeds on the first value, so it reads from the first bar. Columns: dark blue above
   zero and rising, blue above and falling, light grey below and rising, dark grey below and falling.
   Dots: overbought (red) when it rolls back DOWN through +50, oversold (blue) when it climbs back UP
   through −50. The ±50 levels were set for TradingView's all-US counts; ours are smaller. */
export const BREADTH_MOM = { fast: 10, slow: 21, signal: 9, ob: 50, os: -50 } as const;
export const BREADTH_MOM_COLORS = { upRising: '#0033CC', upFalling: '#2962FF', dnRising: '#B2B5BE', dnFalling: '#5D606B', signal: '#FF9800', obDot: '#ef5350', osDot: '#2962FF' } as const;
export type BreadthMode = 'net' | 'ratio' | 'bound';

export function breadthMomentum(bars: { h: number; l: number }[], mode: BreadthMode = 'net', o = BREADTH_MOM) {
  const raw = bars.map(b => { const tot = b.h + b.l + 1e-10; return mode === 'net' ? b.h - b.l : mode === 'ratio' ? ((b.h - b.l) / tot) * 1000 : b.h / tot; });
  const f = ema(raw, o.fast), s = ema(raw, o.slow);
  const val = f.map((v, i) => v - s[i]);
  const signal = ema(val, o.signal);
  const color = val.map((v, i) => { const rising = i > 0 && v > val[i - 1]; return v >= 0 ? (rising ? BREADTH_MOM_COLORS.upRising : BREADTH_MOM_COLORS.upFalling) : (rising ? BREADTH_MOM_COLORS.dnRising : BREADTH_MOM_COLORS.dnFalling); });
  const ob: number[] = [], os: number[] = [];   // bar indexes of the dots
  for (let i = 1; i < val.length; i++) {
    if (val[i - 1] >= o.ob && val[i] < o.ob) ob.push(i);
    if (val[i - 1] <= o.os && val[i] > o.os) os.push(i);
  }
  return { val, signal, color, ob, os };
}
