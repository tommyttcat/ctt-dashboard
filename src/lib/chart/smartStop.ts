/* lib/chart/smartStop.ts — a stop placed just past a real level (owner, 2 Dec 2026: "intelligent stops based on the data we
 * capture"). Pure rules, no requests.
 *
 * 1. Levels on the losing side of the price: BDRD support / resistance, opening range, yesterday's and pre-market highs and
 *    lows (both edges: a broken ORH / PDH / PMH under a long counts, 14 Dec 2026), today's low / high, VWAP, the last swing on this chart, and the daily 10 / 21 / 50 averages. Close ones are one zone.
 * 2. The stop goes BUFFER past the far edge of the nearest zone that fits: 0.20 of a normal day's range (daily ATR), 0.25 before
 *    10:00 and outside regular hours. It must be past normal noise (`min`) and within `max`; no zone fits → no stop, and it says so.
 *    A tight range comes first of all (owner, 3 Dec 2026, two SOXL 3m charts: "I would put this stop under this range", "below the
 *    next range … like this"): on an intraday chart, just past the candle bodies of the newest tight range behind the price
 *    (tightRange), inside what rule 2 calls noise. Untested; small dips will take it out.
 *    Neither → under the last few candles (recentEdge), before the zones of rule 1.
 *    VWAP is next (owner, 3 Dec 2026: "I would put the stop just below VWAP, not all the way down"): on an intraday chart, VWAP
 *    on the losing side and in range → VWAP_BUFFER past it, whatever else is near. Closer than normal noise → the zones as before.
 *    Untested, and by the study below a cushion this thin is shaken out more often.
 * 3. Never on a round price (dodgeRound): a sell stop ends in 3 or 8 (two cents under a nickel or dime), a buy stop in 2 or 7.
 *
 * Where 2 and 3 come from: scripts/backtest/stops.ts, 2 Dec 2026, our own bars, two halves that agree.
 *   Buffer — of the level tests that went on to hold, 74-78% first poked more than 0.04 ATR past (the old buffer), about 24% more
 *     than 0.20, about 16% more than 0.25; pokes run larger before 10:00. Once it is 0.12 past it is a coin flip, at 0.25 27%.
 *   Cents — daily lows land on .00 2-3x and on .50 1.5-1.7x as often as an even spread, and least often just under (.97-.99 0.85x).
 *   What it did NOT show: levels hold no better than made-up ones (about 70% each); dodging round cents cut stop-outs by only about
 *   0.1 points; a wider buffer does not make more per trade (a little less per share), it just gets shaken out less. Daily and
 *   weekly charts use the same buffer untested. */

import { rthClose } from '../marketCalendar';
import { atr as atrOf, ema, sma, etClock, type Bar, type DayLevels } from './indicators';

export type StopSide = 'long' | 'short';
export interface StopLevel { p: number; name: string; w: number }
export interface SmartStop { ok: true; side: StopSide; stop: number; names: string[]; zone: [number, number]; dist: number; pct: number; atrs: number; past: number }
export interface NoStop { ok: false; side: StopSide; why: string }
export type SmartResult = SmartStop | NoStop;

const r2 = (v: number) => Math.round(v * 100) / 100;
/** Whole cents: the order route rounds to them, so a finer stop could land on a round price there. */
const tick = (v: number) => r2(v);
/** A stop in whole cents; under $1, where a cent is a lot, always rounded to the far side of the level. */
const stopTick = (v: number, s: number) => (v < 1 ? (s > 0 ? Math.floor(v * 100 + 1e-9) : Math.ceil(v * 100 - 1e-9)) / 100 : r2(v));

/** How far a stop may sit, in daily ATRs, by the chart it is read from. */
export const STOP_RANGE = { intraday: { min: 0.15, max: 1 }, D: { min: 0.75, max: 2 }, W: { min: 1.5, max: 4 } } as const;

/** How far past the level, in daily ATRs (early: before 10:00 ET and outside regular hours). */
export const BUFFER = { early: 0.25, late: 0.2 } as const;

/** Past VWAP, in daily ATRs: the owner's own rule, "just below". */
export const VWAP_BUFFER = 0.05;
/** Further than this (daily ATRs) VWAP is too far down: SOXL 3 Dec 2026, bought 45.16, stop 43.14. */
export const VWAP_FAR = 0.5;

/** Off the round prices, always to the far side, two cents past them (owner, 3 Dec 2026: "go two cents below"): a sell stop to the
 *  next price ending in 3 or 8, a buy stop in 2 or 7. Under $5 a few cents matter, so there it only leaves the nickels and dimes
 *  and the cent next to them. The same where this chart's candles (`atrC`) are so small that the 4 cents this can add are over a quarter
 *  of one (owner, 24 Dec 2026: "stops arent following candles"; MSTZ 8.56, candles 6 cents, last candle's low 8.52: 8.48, now 8.51). */
export function dodgeRound(p: number, side: StopSide, atrC?: number | null): number {
  let c = Math.round(p * 100);
  const d = side === 'long' ? -1 : 1, want = side === 'long' ? 3 : 2, near = side === 'long' ? 4 : 1;
  const ok = p < 5 || (atrC != null && atrC > 0 && atrC < 0.16) ? (x: number) => x % 5 !== 0 && x % 5 !== near : (x: number) => x % 5 === want;
  for (let i = 0; i < 5 && !ok(c); i++) c += d;
  return c / 100;
}

/** A stop placed by ⇧P or ⇧X (a dragged one stays where it is dropped): left alone unless it sits on a nickel or dime, then two cents past it. */
export function offRound(p: number, side: StopSide): number {
  const c = Math.round(p * 100);
  return c % 5 === 0 && c > 5 ? (c + (side === 'long' ? -2 : 2)) / 100 : p;
}

export interface TightRange { edge: number; lo: number; hi: number; n: number; two?: number | null }
/** The nearest tight range behind the price, newest first: 3+ finished candles of today in a row whose BODIES together are at
 *  most RANGE_TALL of this chart's normal candle tall, ending within the last RANGE_BACK candles. It still counts after the price
 *  has run away from it. Long wicks are ignored; a wick that barely leaves the bodies (RANGE_WICK) counts as the edge. */
export function tightRange(view: Bar[], atrC: number | null, side: StopSide, last: number): TightRange | null {
  if (!(atrC != null && atrC > 0) || view.length < 4) return null;
  const day = etClock(view[view.length - 1].t).date, end = view.length - 2;
  for (let j = end; j > end - RANGE_BACK && j >= 2 && etClock(view[j].t).date === day; j--) {
    let lo = Infinity, hi = -Infinity, n = 0;
    for (let i = j; i >= 0 && n < 20 && etClock(view[i].t).date === day; i--) {
      const l = Math.min(lo, view[i].o, view[i].c), h = Math.max(hi, view[i].o, view[i].c);
      if (h - l > RANGE_TALL * atrC) break;
      lo = l; hi = h; n++;
    }
    if (n < 3) continue;
    const run = view.slice(j - n + 1, j + 1), near = RANGE_WICK * atrC;
    const edge = side === 'long' ? Math.min(lo, ...run.map(b => b.l).filter(v => lo - v <= near)) : Math.max(hi, ...run.map(b => b.h).filter(v => v - hi <= near));
    if (side === 'long' ? edge >= last : edge <= last) continue;
    // Once two finished candles have left the range behind, the stop goes past those two instead, if that is closer
    // (owner, 3 Dec 2026: "after range shift p should move two candles before").
    const pair = view.slice(end - 1, end + 1), two = side === 'long' ? Math.min(...pair.map(b => b.l)) : Math.max(...pair.map(b => b.h));
    const moved = end - j >= 2 && (side === 'long' ? two > edge && two < last : two < edge && two > last);
    return { edge, lo, hi, n, two: moved ? two : null };
  }
  return null;
}
/** The low (high for a short) of the last 3 finished candles of today, or of as many more, up to 12, as it takes to be a quarter
 *  of a normal candle away from the price: what ⇧P falls back on, so a fast move still gets a stop (owner, 3 Dec 2026, LAES). */
export function recentEdge(view: Bar[], atrC: number | null, side: StopSide, last: number): { edge: number; n: number } | null {
  if (!(atrC != null && atrC > 0) || view.length < 4) return null;
  const day = etClock(view[view.length - 1].t).date, long = side === 'long';
  let edge = long ? Infinity : -Infinity;
  for (let n = 1; n <= 12; n++) {
    const b = view[view.length - 1 - n];
    if (!b || etClock(b.t).date !== day) return null;
    edge = long ? Math.min(edge, b.l) : Math.max(edge, b.h);
    if (n >= 3 && (long ? last - edge : edge - last) >= 0.25 * atrC) return { edge, n };
  }
  return null;
}
/** Where a stop goes under the last 12, 11 … 1 finished candles of today (over them for a short): each one closer to the price than
 *  the one before. ⇧P walks along these once a stop is working (owner, 3 Dec 2026: "shift P should move by candles"). */
export function candleStops(finished: Bar[], atrC: number | null, side: StopSide, last: number): { n: number; stop: number }[] {
  if (!(atrC != null && atrC > 0) || !finished.length || !(last > 0)) return [];
  const day = etClock(finished[finished.length - 1].t).date, long = side === 'long', s = long ? 1 : -1;
  const all: { n: number; stop: number }[] = [];
  let edge = long ? Infinity : -Infinity;
  for (let n = 1; n <= 12; n++) {
    const b = finished[finished.length - n];
    if (!b || etClock(b.t).date !== day) break;
    edge = long ? Math.min(edge, b.l) : Math.max(edge, b.h);
    const stop = dodgeRound(stopTick(edge - s * Math.max(RANGE_PAD * atrC, last < 1 ? 0.0005 : 0.01), s), side, atrC);
    if (stop > 0 && s * (last - stop) >= last * 0.001) all.push({ n, stop });
  }
  const out: { n: number; stop: number }[] = [];
  for (const x of all.reverse()) if (!out.length || s * (x.stop - out[out.length - 1].stop) > 0.004) out.push(x); else out[out.length - 1] = x;
  return out;
}
/** The walk's last step, n 0: past the candle now forming (owner, 3 Dec 2026: "keep going up to the candle its on"). */
export function withForming(steps: { n: number; stop: number }[], forming: Bar | undefined, atrC: number | null, side: StopSide, last: number): { n: number; stop: number }[] {
  if (!forming || !(atrC != null && atrC > 0) || !(last > 0)) return steps;
  const s = side === 'long' ? 1 : -1, edge = side === 'long' ? Math.min(forming.l, last) : Math.max(forming.h, last);
  const stop = dodgeRound(stopTick(edge - s * Math.max(RANGE_PAD * atrC, last < 1 ? 0.0005 : 0.01), s), side, atrC);
  const top = steps[steps.length - 1];
  return stop > 0 && s * (last - stop) >= last * 0.001 && (!top || s * (stop - top.stop) > 0.004) ? [...steps, { n: 0, stop }] : steps;
}
/** The next stop up from the one working: under 2 candles first, then 1, then the one forming; null when it is already there. */
export function nextCandleStop(steps: { n: number; stop: number }[], had: number, side: StopSide): { n: number; stop: number } | null {
  const s = side === 'long' ? 1 : -1, up = steps.filter(x => s * (x.stop - had) > 0.004);
  return up.find(x => x.n <= 2) ?? up[up.length - 1] ?? null;
}

/** The break-even stop: the average cost to the nearest cent; on a nickel or dime one cent short of it, so it is never past break-even
 *  (owner, 24 Dec 2026: "it went right past break even"). It was rounded up (MSTZ 8.5109 → 8.52), and two cents off a round price: FLNC,
 *  cost 6.40, stop already at 6.38, counted as done and the press went on to 6.43. */
export function evenStop(avg: number, side: StopSide): number {
  const c = Math.round(avg * 100);
  return (c % 5 === 0 && c > 5 ? c - (side === 'long' ? 1 : -1) : c) / 100;
}
/** Break-even, when it lies between the working stop and the stop's next step: ⇧P stops there first (owner, 3 Dec 2026: "if break
 *  even is between candles … it should hit break even on shift p"). The next press sees it as done and walks on. Null when it is not between. */
export function breakEvenStep(had: number, next: number, avg: number | null | undefined, side: StopSide): number | null {
  if (!(avg != null && avg > 0)) return null;
  const s = side === 'long' ? 1 : -1, be = evenStop(avg, side);
  return s * (be - had) > 0.004 && s * (next - be) > 0.004 ? be : null;
}

/** The first stop is never wide (owner, 22 Dec 2026: "initial stop is too wide … should be under that range"; SOXS 3m 11:14 ET,
 *  bought 38.86: 37.63, halfway into the pre-market range, when the pullback just before it bottomed at 38.465). When the stop
 *  the rules pick is further away than the last pullback's low, it goes just under that low instead (pullbackEdge). No such
 *  pullback → at most FIRST_MAX of the chart's own candles (14-bar ATR) from the price. A nearer stop is left alone.
 *  Replayed on the owner's own 497 trades, 3-22 Dec: the widest tenth went from 3.4% away to 2.0%, stopped out a little more often
 *  (34% vs 32%), and the result per trade was no worse (not proven better). */
export const FIRST_MAX = 1.25, PULL_MIN = 0.5, PULL_MAX = 2;
/** The newest pullback low of today (high for a short) in the last 12 finished candles: no higher than the two candles before it,
 *  under both finished candles after it, and not undercut since, the forming candle included. With its stop PULL_MIN to PULL_MAX
 *  candles from the price. */
export function pullbackEdge(view: Bar[], atrC: number | null, side: StopSide, last: number): number | null {
  if (!(atrC != null && atrC > 0) || !(last > 0) || view.length < 6) return null;
  const s = side === 'long' ? 1 : -1, day = etClock(view[view.length - 1].t).date, at = (i: number) => s * (side === 'long' ? view[i].l : view[i].h);
  const end = view.length - 2;   // the last finished candle
  let since = at(view.length - 1);
  for (let j = end; j > end - 12 && j >= 2 && etClock(view[j - 2].t).date === day; j--) {
    const p = at(j);
    if (end - j >= 2 && p < since && p <= at(j - 1) && p <= at(j - 2)) {
      const dist = s * last - p + Math.max(RANGE_PAD * atrC, last < 1 ? 0.0005 : 0.01);
      if (dist >= PULL_MIN * atrC && dist <= PULL_MAX * atrC) return s * p;
    }
    since = Math.min(since, p);
  }
  return null;
}
export function capFirst<T extends SmartStop>(r: T, last: number, atrC: number | null | undefined, pull?: number | null): T {
  if (!(atrC != null && atrC > 0) || !(last > 0)) return r;
  const long = r.side === 'long', s = long ? 1 : -1, far = FIRST_MAX * atrC;
  if (pull == null && s * (last - r.stop) <= far) return r;
  const raw = pull != null ? pull - s * Math.max(RANGE_PAD * atrC, last < 1 ? 0.0005 : 0.01) : last - s * far;
  const stop = dodgeRound(stopTick(raw, s), r.side, atrC), dist = s * (last - stop);
  // Only ever nearer than the rules' own stop.
  if (!(stop > 0) || dist < last * 0.001 || s * (stop - r.stop) <= 0.004) return r;
  const names = pull != null ? [`the last pullback ${long ? 'low' : 'high'}`] : [`${FIRST_MAX} candles, nearer than ${r.names.join(' + ')}`];
  return { ...r, stop, names, zone: [stop, stop], dist, pct: (dist / last) * 100, atrs: r.dist > 0 ? r.atrs * (dist / r.dist) : 0, past: 0 };
}

/** ⇧P's whole choice, shared by the big chart and the phone's Stop button (owner, 9 Dec 2026: "something to set fast stops").
 *  No stop working yet → the first stop by the kind of trade (`typed`), else the rules. A stop working → the candle walk, then
 *  break-even when it lies between. `where` is the price and its reason, as the flash and the confirm sheet say it. */
export type StopPlan =
  | { ok: true; r: SmartStop; kind: string | null; be: number | null; where: string; fix?: true }   // fix: same price, new share count
  | { ok: false; why: string; already?: boolean };
/* The waiting orders were part of this 22-23 Dec 2026 (bdbc603 … 52440db) and are out again (owner, 24 Dec 2026: "go back to what the smart
   stops did prior to adding the orders. SMB rules then by candle / range"). */
export function planSmartStop(x: {
  smart: { long: SmartResult; short: SmartResult; steps: Record<StopSide, { n: number; stop: number }[]>; atrC?: number | null; pull?: Record<StopSide, number | null>; typed?: (side: StopSide, entry: number) => (SmartStop & { kind: string }) | null };
  side: StopSide; last: number; avg: number | null | undefined; had: number | null;
}): StopPlan {
  const { smart, side, last, avg, had } = x;
  let r: SmartResult = smart[side];
  const closer = (v: number) => had != null && (side === 'long' ? v > had + 0.004 : v < had - 0.004);
  if (had != null && smart.steps[side].length) {
    const next = nextCandleStop(smart.steps[side], had, side);
    if (!next && !(r.ok && closer(r.stop))) {
      /* Nothing closer by candles → break even, when the average cost is still past the stop on the winning side and the price is
         past it too (owner, 16 Dec 2026: "when that happens it should go to break even"). Else the old message. */
      const be = avg != null && avg > 0 ? evenStop(avg, side) : null;
      const s = side === 'long' ? 1 : -1;
      if (be != null && s * (be - had) > 0.004 && s * (last - be) > 0.004) {
        const rb: SmartStop = { ok: true, side, stop: be, names: ['break-even'], zone: [be, be], dist: Math.abs(last - be), pct: (Math.abs(last - be) / last) * 100, atrs: 0, past: 0 };
        return { ok: true, r: rb, kind: null, be, where: `${be < 1 ? be.toFixed(4) : be.toFixed(2)} (break-even)` };
      }
      return { ok: false, why: `stop ${had.toFixed(2)} is already as close as this candle allows${be != null && s * (be - had) <= 0.004 ? ' (at or past break-even)' : ''}`, already: true };
    }
    if (next) r = { ok: true, side, stop: next.stop, names: [next.n === 0 ? 'this candle' : next.n === 1 ? 'the last candle' : `the last ${next.n} candles`], zone: [next.stop, next.stop], dist: Math.abs(last - next.stop), pct: (Math.abs(last - next.stop) / last) * 100, atrs: 0, past: 0 };
  }
  let kind: string | null = null;
  if (had == null) {
    const typed = smart.typed?.(side, avg && avg > 0 ? avg : last);
    if (typed) { r = typed; kind = typed.kind; }
    if (r.ok) r = capFirst(r, last, smart.atrC, smart.pull?.[side]);
  }
  const be = had != null && r.ok ? breakEvenStep(had, r.stop, avg, side) : null;
  if (be != null) r = { ok: true, side, stop: be, names: ['break-even'], zone: [be, be], dist: Math.abs(last - be), pct: (Math.abs(last - be) / last) * 100, atrs: 0, past: 0 };
  if (!r.ok) return { ok: false, why: r.why };
  const where = `${r.stop < 1 ? r.stop.toFixed(4) : r.stop.toFixed(2)} (${be != null ? 'break-even' : kind ? `${kind}: ${r.names.join(' + ')}` : `${r.side === 'long' ? 'below' : 'above'} ${r.names.join(' + ')}`})`;
  return { ok: true, r, kind, be, where };
}

/** The key levels a candle stop must not sit just in front of, and how close counts, in daily ATRs (owner, 14 Dec 2026). */
export const KEY_LEVEL = /^(ORH|ORL|PDH|PDL|PMH|PML)$/, KEY_NEAR = 0.1;
/** A candle stop (tight range, VWAP, last few candles) with a key level just past it: a dip that tests the level would take the
 *  stop first, so the stop moves past the level too (each next key level within KEY_NEAR of the last, in turn). Untested. */
export function pastKey(raw: number, side: StopSide, below: StopLevel[], atrD: number): { edge: number; names: string[] } {
  const s = side === 'long' ? 1 : -1, names: string[] = [];
  let edge = raw;
  for (const l of below) {
    if (!KEY_LEVEL.test(l.name)) continue;
    const gap = s * (edge - l.p);
    if (gap >= 0 && gap <= KEY_NEAR * atrD) { edge = l.p; if (!names.includes(l.name)) names.push(l.name); }
  }
  return { edge, names };
}

/** In this chart's own candles (14-bar ATR); RANGE_BACK in candles. */
export const RANGE_TALL = 0.6, RANGE_WICK = 0.15, RANGE_PAD = 0.05, RANGE_BACK = 12;

export function smartStop(input: { side: StopSide; last: number; atrD: number | null; atrC: number | null; kind: keyof typeof STOP_RANGE; levels: StopLevel[]; early?: boolean; range?: TightRange | null; recent?: { edge: number; n: number } | null }): SmartResult {
  const { side, last, atrD, atrC, kind, levels, early = false, range: tight = null, recent = null } = input, s = side === 'long' ? 1 : -1;
  const no = (why: string): NoStop => ({ ok: false, side, why });
  if (!(last > 0)) return no('no price yet');
  if (!(atrD != null && atrD > 0)) return no('not enough daily history');
  const range = STOP_RANGE[kind];
  // Intraday, "normal noise" is also 1.5 of this chart's own bars.
  const min = Math.max(range.min * atrD, kind === 'intraday' && atrC ? 1.5 * atrC : 0, last * 0.001), max = range.max * atrD;
  const pad = Math.max(BUFFER[early ? 'early' : 'late'] * atrD, last < 1 ? 0.0005 : 0.01);

  const below = levels.filter(l => Number.isFinite(l.p) && l.p > 0 && s * (last - l.p) > 0).sort((a, b) => s * (b.p - a.p));   // nearest first
  if (tight && kind === 'intraday' && atrC) {
    const k = pastKey(tight.two ?? tight.edge, side, below, atrD);
    const stop = dodgeRound(stopTick(k.edge - s * Math.max(RANGE_PAD * atrC, last < 1 ? 0.0005 : 0.01), s), side, atrC), dist = s * (last - stop);
    if (stop > 0 && dist >= last * 0.001 && dist <= max) return { ok: true, side, stop, names: [tight.two != null ? 'the last 2 candles' : `the ${tight.n}-candle range`, ...k.names], zone: [tick(Math.min(tight.lo, k.edge)), tick(Math.max(tight.hi, k.edge))], dist, pct: (dist / last) * 100, atrs: dist / atrD, past: (RANGE_PAD * atrC) / atrD };
  }
  const vw = kind === 'intraday' ? below.find(l => l.name === 'VWAP') : undefined;
  if (vw) {
    const k = pastKey(vw.p, side, below, atrD);
    const stop = dodgeRound(stopTick(k.edge - s * Math.max(VWAP_BUFFER * atrD, last < 1 ? 0.0005 : 0.01), s), side, atrC), dist = s * (last - stop);
    if (stop > 0 && dist >= min && dist <= VWAP_FAR * atrD) return { ok: true, side, stop, names: ['VWAP', ...k.names], zone: [tick(Math.min(vw.p, k.edge)), tick(Math.max(vw.p, k.edge))], dist, pct: (dist / last) * 100, atrs: dist / atrD, past: VWAP_BUFFER };
  }
  if (recent && kind === 'intraday' && atrC) {
    const k = pastKey(recent.edge, side, below, atrD);
    const stop = dodgeRound(stopTick(k.edge - s * Math.max(RANGE_PAD * atrC, 0.01), s), side, atrC), dist = s * (last - stop);
    // A stock running far past its usual day still gets one: up to three of this chart's candles away.
    if (stop > 0 && dist >= last * 0.001 && dist <= Math.max(max, 3 * atrC)) return { ok: true, side, stop, names: [`the last ${recent.n} candles`, ...k.names], zone: [tick(Math.min(recent.edge, k.edge)), tick(Math.max(recent.edge, k.edge))], dist, pct: (dist / last) * 100, atrs: dist / atrD, past: (RANGE_PAD * atrC) / atrD };
  }
  if (min > max) return no('this chart swings too much for a stop within one day’s range');
  const zones: { lo: number; hi: number; names: string[]; w: number }[] = [];
  for (const l of below) {
    const z = zones[zones.length - 1];
    // A zone is at most 25% of an ATR tall, or a ladder of levels would merge into one.
    if (z && Math.abs(l.p - (side === 'long' ? z.lo : z.hi)) <= 0.1 * atrD && Math.abs(l.p - (side === 'long' ? z.hi : z.lo)) <= 0.25 * atrD) {
      z.lo = Math.min(z.lo, l.p); z.hi = Math.max(z.hi, l.p); z.w += l.w; if (!z.names.includes(l.name)) z.names.push(l.name);
    } else zones.push({ lo: l.p, hi: l.p, names: [l.name], w: l.w });
  }
  const fit = zones.map(z => ({ z, stop: dodgeRound(stopTick((side === 'long' ? z.lo : z.hi) - s * pad, s), side, atrC) }))
    .map(x => ({ ...x, dist: s * (last - x.stop) })).filter(x => x.stop > 0 && x.dist >= min && x.dist <= max);
  if (!fit.length) return no(`no level ${(min / atrD).toFixed(2)}–${(max / atrD).toFixed(1)} ATR ${side === 'long' ? 'below' : 'above'} the price`);
  const x = fit[0];   // the nearest that fits: more levels in a zone did not make it hold better
  return { ok: true, side, stop: x.stop, names: x.z.names, zone: [tick(x.z.lo), tick(x.z.hi)], dist: x.dist, pct: (x.dist / last) * 100, atrs: x.dist / atrD, past: BUFFER[early ? 'early' : 'late'] };
}

/** Shares so that being stopped out loses about `risk` dollars (before slippage or a gap). */
export function sharesFor(risk: number, dist: number, last: number, buyingPower: number | null): { qty: number; capped: boolean } {
  if (!(risk > 0) || !(dist > 0) || !(last > 0)) return { qty: 0, capped: false };
  const want = Math.floor(risk / dist), can = buyingPower != null && buyingPower > 0 ? Math.floor(buyingPower / last) : want;
  return { qty: Math.max(0, Math.min(want, can)), capped: can < want };
}

/** Today's VWAP as the chart draws it (hlc3; owner, 2 Jan 2027: "White, 9:30"): from 9:30 ET on, the white line, which starts fresh
 *  at the open; before 9:30 the orange one, from the day's first bar. Crypto (bars before 4:00 ET) has no open: the whole day. */
export function todayVwap(bars: Bar[]): number | null {
  if (!bars.length) return null;
  const end = etClock(bars[bars.length - 1].t), day: Bar[] = [];
  for (let i = bars.length - 1; i >= 0 && etClock(bars[i].t).date === end.date; i--) day.push(bars[i]);
  const open = end.mins >= 570 && etClock(day[day.length - 1].t).mins >= 240;
  let pv = 0, v = 0;
  for (const b of day) if (!open || etClock(b.t).mins >= 570) { pv += ((b.h + b.l + b.c) / 3) * b.v; v += b.v; }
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
    /* Both edges of each (owner, 14 Dec 2026: "ORH PDH etc should be in the logic too"): above a broken ORH / PDH / PMH that
       high is the support under a long, and below a broken low it is the lid over a short. Only the losing side is used. */
    add(t.orl, 'ORL', 2); add(t.orh, 'ORH', 2);
    add(t.pdl, 'PDL', 2); add(t.pdh, 'PDH', 2);
    add(t.pml, 'PML', 1); add(t.pmh, 'PMH', 1);
    add(t.pdc, 'yesterday’s close', 1);
    add(todayVwap(x.view), 'VWAP', 1.5);
    const day = x.view.length ? etClock(x.view[x.view.length - 1].t).date : '', d = x.view.filter(b => etClock(b.t).date === day);
    if (d.length > 2) add(long ? Math.min(...d.map(b => b.l)) : Math.max(...d.map(b => b.h)), long ? 'today’s low' : 'today’s high', 2);
  }
  return out;
}

/** Both sides for a chart. The daily ATR uses finished days only. */
export function smartStops(x: { view: Bar[]; daily: Bar[]; kind: keyof typeof STOP_RANGE; today: DayLevels | null | undefined; bdrd: { p: number; tf: string; w: number }[]; last: number | null }): { long: SmartResult; short: SmartResult; steps: Record<StopSide, { n: number; stop: number }[]>; atrC: number | null; pull: Record<StopSide, number | null> } {
  const done = x.daily.slice(0, -1);
  const end = (a: (number | null)[]) => (a.length ? a[a.length - 1] : null);
  const atrD = done.length >= 20 ? end(atrOf(done, 14)) : null, atrC = x.view.length >= 20 ? end(atrOf(x.view, 14)) : null;
  const k = x.view.length && x.kind === 'intraday' ? etClock(x.view[x.view.length - 1].t) : null, early = k != null && (k.mins < 600 || k.mins >= rthClose(k.date));
  const of = (side: StopSide) => smartStop({ side, range: x.kind === 'intraday' ? tightRange(x.view, atrC, side, x.last ?? 0) : null, recent: x.kind === 'intraday' ? recentEdge(x.view, atrC, side, x.last ?? 0) : null, last: x.last ?? 0, atrD, atrC, kind: x.kind, early, levels: collectLevels(side, { view: x.view, daily: done, intraday: x.kind === 'intraday', today: x.today, bdrd: x.bdrd }) });
  const steps = (side: StopSide) => (x.kind === 'intraday' ? withForming(candleStops(x.view.slice(0, -1), atrC, side, x.last ?? 0), x.view[x.view.length - 1], atrC, side, x.last ?? 0) : []);
  return { long: of('long'), short: of('short'), steps: { long: steps('long'), short: steps('short') }, atrC: x.kind === 'intraday' ? atrC : null, pull: x.kind === 'intraday' ? { long: pullbackEdge(x.view, atrC, 'long', x.last ?? 0), short: pullbackEdge(x.view, atrC, 'short', x.last ?? 0) } : { long: null, short: null } };
}

/** Both accounts (owner, 15 Dec 2026: "if theres a stop set on one account and not the other, when the new one is set should
 *  match the other"): an account holding the ticker with no stop gets the other account's stop, where this press leaves it
 *  (its new candle stop, or where it already is), instead of a first Smart STP of its own. Only on the right side of the last
 *  price; otherwise its own plan stands. */
export function matchStops<T extends { name: string; qty: number; had: number | null; plan: StopPlan }>(legs: T[], last: number): T[] {
  return legs.map(l => {
    if (!l.qty || l.had != null) return l;
    const o = legs.find(x => x !== l && x.qty && Math.sign(x.qty) === Math.sign(l.qty) && x.had != null);
    if (!o) return l;
    const side: StopSide = l.qty > 0 ? 'long' : 'short';
    const at = o.plan.ok ? o.plan.r.stop : o.had!;
    if (side === 'long' ? at >= last : at <= last) return l;
    const r: SmartStop = { ok: true, side, stop: at, names: [`${o.name}'s stop`], zone: [at, at], dist: Math.abs(last - at), pct: (Math.abs(last - at) / last) * 100, atrs: 0, past: 0 };
    return { ...l, plan: { ok: true, r, kind: null, be: null, where: `${at < 1 ? at.toFixed(4) : at.toFixed(2)} (matches ${o.name}'s stop)` } };
  });
}

/** The stop working against a position: its price (the tightest, if there are several) and the shares they cover together. */
export function workingStop(exits: { type: string; stop: number | null; qty: number | null; filled?: number | null }[], long: boolean): { at: number | null; qty: number | null } {
  const l = exits.filter(o => (o.type === 'stop' || o.type === 'stop_limit') && o.stop != null);
  if (!l.length) return { at: null, qty: null };
  const p = l.map(o => o.stop!);
  return { at: long ? Math.max(...p) : Math.min(...p), qty: l.some(o => o.qty == null) ? null : l.reduce((a, o) => a + o.qty! - (o.filled ?? 0), 0) };
}

/** A stop that covers more or fewer shares than are held gets its share count put right first, at the SAME price; the next press moves it
 *  (owner, 24 Dec 2026: "position is 500 and stop is 250, shift P first changes the stop to 500. its doing that and moving the stop").
 *  Both accounts: while one is being put right, the other's stop waits too, so a press never does both things. */
export function sharesFirst<T extends { qty: number; had: number | null; stopQty: number | null; plan: StopPlan }>(legs: T[], last: number): T[] {
  const off = (l: T) => l.qty !== 0 && l.had != null && l.stopQty != null && l.stopQty !== Math.abs(l.qty);
  if (!legs.some(off)) return legs;
  return legs.map(l => {
    if (!l.qty || l.had == null) return l;
    const at = l.had, px = at < 1 ? at.toFixed(4) : at.toFixed(2), dist = Math.abs(last - at);
    if (!off(l)) return { ...l, plan: { ok: false, already: true, why: `stop ${px} already covers all ${Math.abs(l.qty)}, left there` } };
    const r: SmartStop = { ok: true, side: l.qty > 0 ? 'long' : 'short', stop: at, names: ['same price'], zone: [at, at], dist, pct: (dist / last) * 100, atrs: 0, past: 0 };
    return { ...l, plan: { ok: true, fix: true, r, kind: null, be: null, where: `${px} (same price, ${l.stopQty} → ${Math.abs(l.qty)} shares)` } };
  });
}
