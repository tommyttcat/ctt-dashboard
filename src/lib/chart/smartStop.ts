/* lib/chart/smartStop.ts — a stop placed just past a real level (owner, 2 Dec 2026: "intelligent stops based on the data we
 * capture"). Pure rules, no requests.
 *
 * 1. Levels on the losing side of the price: BDRD support / resistance, opening range, yesterday's and pre-market highs and
 *    lows, today's low / high, VWAP, the last swing on this chart, and the daily 10 / 21 / 50 averages.
 * 2. Levels close together count as one zone (10% of the daily ATR apart).
 * 3. The stop goes just past the far edge of a zone, at least `min` from the price (normal noise) and at most `max`.
 *    The nearest zone that fits wins, unless one with more levels sits within a third of an ATR behind it.
 * 4. No zone fits → no stop, and it says so. Nothing is guessed from a percentage.
 * The distances are judgement calls. Not tested; every one placed is logged (api/admin/broker/hotkey) so it can be checked. */

import { atr as atrOf, ema, sma, etClock, type Bar, type DayLevels } from './indicators';

export type StopSide = 'long' | 'short';
export interface StopLevel { p: number; name: string; w: number }
export interface SmartStop { ok: true; side: StopSide; stop: number; names: string[]; zone: [number, number]; dist: number; pct: number; atrs: number }
export interface NoStop { ok: false; side: StopSide; why: string }
export type SmartResult = SmartStop | NoStop;

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Sub-dollar names need the fourth decimal; the rest trade in cents. */
const tick = (v: number) => (v < 1 ? Math.round(v * 1e4) / 1e4 : r2(v));

/** How far a stop may sit, in daily ATRs, by the chart it is read from. */
export const STOP_RANGE = { intraday: { min: 0.15, max: 1 }, D: { min: 0.75, max: 2 }, W: { min: 1.5, max: 4 } } as const;

export function smartStop(input: { side: StopSide; last: number; atrD: number | null; atrC: number | null; kind: keyof typeof STOP_RANGE; levels: StopLevel[] }): SmartResult {
  const { side, last, atrD, atrC, kind, levels } = input, s = side === 'long' ? 1 : -1;
  const no = (why: string): NoStop => ({ ok: false, side, why });
  if (!(last > 0)) return no('no price yet');
  if (!(atrD != null && atrD > 0)) return no('not enough daily history');
  const range = STOP_RANGE[kind];
  // Intraday, "normal noise" is also 1.5 of this chart's own bars.
  const min = Math.max(range.min * atrD, kind === 'intraday' && atrC ? 1.5 * atrC : 0, last * 0.001), max = range.max * atrD;
  if (min > max) return no('this chart swings too much for a stop within one day’s range');
  const pad = Math.max(0.04 * atrD, last * 0.0005, last < 1 ? 0.0005 : 0.01);

  const below = levels.filter(l => Number.isFinite(l.p) && l.p > 0 && s * (last - l.p) > 0).sort((a, b) => s * (b.p - a.p));   // nearest first
  const zones: { lo: number; hi: number; names: string[]; w: number }[] = [];
  for (const l of below) {
    const z = zones[zones.length - 1];
    // A zone is at most 25% of an ATR tall, or a ladder of levels would merge into one.
    if (z && Math.abs(l.p - (side === 'long' ? z.lo : z.hi)) <= 0.1 * atrD && Math.abs(l.p - (side === 'long' ? z.hi : z.lo)) <= 0.25 * atrD) {
      z.lo = Math.min(z.lo, l.p); z.hi = Math.max(z.hi, l.p); z.w += l.w; if (!z.names.includes(l.name)) z.names.push(l.name);
    } else zones.push({ lo: l.p, hi: l.p, names: [l.name], w: l.w });
  }
  const fit = zones.map(z => ({ z, stop: tick((side === 'long' ? z.lo : z.hi) - s * pad) }))
    .map(x => ({ ...x, dist: s * (last - x.stop) })).filter(x => x.stop > 0 && x.dist >= min && x.dist <= max);
  if (!fit.length) return no(`no level ${(min / atrD).toFixed(2)}–${(max / atrD).toFixed(1)} ATR ${side === 'long' ? 'below' : 'above'} the price`);
  const near = fit[0], better = fit.filter(x => x.dist - near.dist <= atrD / 3 && x.z.w >= near.z.w + 1.5).sort((a, b) => b.z.w - a.z.w || a.dist - b.dist)[0];
  const x = better ?? near;
  return { ok: true, side, stop: x.stop, names: x.z.names, zone: [tick(x.z.lo), tick(x.z.hi)], dist: x.dist, pct: (x.dist / last) * 100, atrs: x.dist / atrD };
}

/** Shares so that being stopped out loses about `risk` dollars (before slippage or a gap). */
export function sharesFor(risk: number, dist: number, last: number, buyingPower: number | null): { qty: number; capped: boolean } {
  if (!(risk > 0) || !(dist > 0) || !(last > 0)) return { qty: 0, capped: false };
  const want = Math.floor(risk / dist), can = buyingPower != null && buyingPower > 0 ? Math.floor(buyingPower / last) : want;
  return { qty: Math.max(0, Math.min(want, can)), capped: can < want };
}

/** Today's volume-weighted average price from intraday bars (hlc3), from the first bar of the last date. */
export function todayVwap(bars: Bar[]): number | null {
  if (!bars.length) return null;
  const day = etClock(bars[bars.length - 1].t).date;
  let pv = 0, v = 0;
  for (let i = bars.length - 1; i >= 0 && etClock(bars[i].t).date === day; i--) { pv += ((bars[i].h + bars[i].l + bars[i].c) / 3) * bars[i].v; v += bars[i].v; }
  return v > 0 ? pv / v : null;
}

/** The swing low / high: the furthest price of the last `n` finished bars. */
const swing = (bars: Bar[], n: number, side: StopSide): number | null => {
  const b = bars.slice(Math.max(0, bars.length - 1 - n), Math.max(0, bars.length - 1));
  return b.length < 3 ? null : side === 'long' ? Math.min(...b.map(x => x.l)) : Math.max(...b.map(x => x.h));
};

export function collectLevels(side: StopSide, x: {
  view: Bar[]; daily: Bar[]; intraday: boolean; today: DayLevels | null | undefined;
  bdrd: { p: number; tf: string; w: number }[];
}): StopLevel[] {
  const out: StopLevel[] = [], long = side === 'long';
  const add = (p: number | null | undefined, name: string, w: number) => { if (p != null && Number.isFinite(p) && p > 0) out.push({ p, name, w }); };
  for (const b of x.bdrd) add(b.p, `BDRD ${b.tf}`, b.w);
  const closes = x.daily.map(b => b.c), last = <T,>(a: T[]) => (a.length ? a[a.length - 1] : null);
  if (closes.length >= 30) { add(last(ema(closes, 10)), '10-day', 1); add(last(ema(closes, 21)), '21-day', 1.5); }
  if (closes.length >= 60) add(last(sma(closes, 50)), '50-day', 2);
  add(swing(x.view, x.intraday ? 12 : 10, side), x.intraday ? `swing ${long ? 'low' : 'high'}` : `10-bar ${long ? 'low' : 'high'}`, 1);
  if (x.intraday && x.today) {
    const t = x.today;
    add(long ? t.orl : t.orh, long ? 'opening range low' : 'opening range high', 2);
    add(long ? t.pdl : t.pdh, long ? 'yesterday’s low' : 'yesterday’s high', 2);
    add(long ? t.pml : t.pmh, long ? 'pre-market low' : 'pre-market high', 1);
    add(t.pdc, 'yesterday’s close', 1);
    add(todayVwap(x.view), 'VWAP', 1.5);
    const day = x.view.length ? etClock(x.view[x.view.length - 1].t).date : '', d = x.view.filter(b => etClock(b.t).date === day);
    if (d.length > 2) add(long ? Math.min(...d.map(b => b.l)) : Math.max(...d.map(b => b.h)), long ? 'today’s low' : 'today’s high', 2);
  }
  return out;
}

/** Both sides for a chart. The daily ATR uses finished days only. */
export function smartStops(x: { view: Bar[]; daily: Bar[]; kind: keyof typeof STOP_RANGE; today: DayLevels | null | undefined; bdrd: { p: number; tf: string; w: number }[]; last: number | null }): { long: SmartResult; short: SmartResult } {
  const done = x.daily.slice(0, -1);
  const end = (a: (number | null)[]) => (a.length ? a[a.length - 1] : null);
  const atrD = done.length >= 20 ? end(atrOf(done, 14)) : null, atrC = x.view.length >= 20 ? end(atrOf(x.view, 14)) : null;
  const of = (side: StopSide) => smartStop({ side, last: x.last ?? 0, atrD, atrC, kind: x.kind, levels: collectLevels(side, { view: x.view, daily: done, intraday: x.kind === 'intraday', today: x.today, bdrd: x.bdrd }) });
  return { long: of('long'), short: of('short') };
}
