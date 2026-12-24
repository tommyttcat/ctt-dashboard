/* lib/chart/tradeType.ts — the FIRST Smart STP of a trade, set by the kind of trade it is (owner, 5 Dec 2026: "analyze this
 * video and implement into smart stops", SMB Capital, "cut your losses short" is three different stops; owner chose
 * auto-detect only, and "keep shift P after initial stop to move stop": once a stop is working, ⇧P walks by candles as before).
 *
 * The video's rule: name the trade, and the stop goes where THAT trade is proven wrong.
 *   BREAK  price leaves a range (pre-market range, opening range, a box of candles) → stop HALFWAY back into the range, not just
 *          under the break level ("give it halfway of that range"). Widest of the three.
 *   TURN   price bounces off a key level (VWAP, yesterday's / pre-market / opening-range low, a daily average, BDRD) → stop
 *          just under that level ("2 cents below"). Tightest.
 *   CURL   price had moved, pulled back, and goes on again → stop just past the pullback ("right above the high" of the
 *          failed bounce for a short; under the pullback low for a long).
 *
 * Detected from today's candles around the entry (the position's average cost, or the price with no position): the entry
 * candle is the newest one that traded through it. BREAK if that entry sits just past the top of a range the price was inside
 * a few candles before; else TURN if the dip before the entry (from the last swing high) touched a key level; else CURL if
 * that swing high ended a move up today, so the dip was a pullback; else nothing, and ⇧P uses the older Smart STP rules. A stop already past the price, or more than one daily ATR away,
 * is not used.
 *
 * Untested on past trades. The video itself says to check each type's stop size against your own trades of that type. */

import { atr as atrOf, etClock, type Bar, type DayLevels } from './indicators';
import { collectLevels, dodgeRound, type SmartStop, type StopLevel, type StopSide } from './smartStop';

export type TradeKind = 'break' | 'curl' | 'turn';
export type TypedStop = SmartStop & { kind: TradeKind };

/** "Just past": two cents, as in the video, or a hair under $1. */
const JUST = (p: number) => (p < 1 ? 0.0005 : 0.02);
const BREAK_PAST = 1.0;    // entry at most this many chart candles (ATR) past the range top
const TOUCH = 0.25;        // a dip within this many chart ATRs of a level touched it
const DIP_BACK = 8;        // candles before the entry searched for the dip
const LEVEL_NAMES = /VWAP|yesterday|pre-market|opening range|\d+-day|BDRD/;   // key levels for a turn (not the swing or today's low: they ARE the dip)

type B = { t: number; h: number; l: number; c: number; o: number };
const flip = (b: Bar): B => ({ t: b.t, o: -b.o, h: -b.l, l: -b.h, c: -b.c });

export function typedStop(x: {
  side: StopSide; view: Bar[]; entry: number; last: number; atrC: number | null; atrD: number | null;
  today: DayLevels | null | undefined; levels: StopLevel[];
}): TypedStop | null {
  const { side, atrC, atrD } = x;
  if (!(atrC != null && atrC > 0 && atrD != null && atrD > 0 && x.entry > 0 && x.last > 0) || x.view.length < 4) return null;
  // Work as a long; a short is the same picture upside down.
  const s = side === 'long' ? 1 : -1;
  const day = etClock(x.view[x.view.length - 1].t).date;
  const D: B[] = x.view.filter(b => etClock(b.t).date === day).map(b => (s > 0 ? { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c } : flip(b)));
  const entry = s * x.entry, last = s * x.last;
  let e = -1;
  for (let i = D.length - 1; i >= 0; i--) if (D[i].l <= entry + 1e-9 && D[i].h >= entry - 1e-9) { e = i; break; }
  if (e < 0) return null;
  const before = D.slice(0, e);
  const t = x.today;
  const orDone = t?.orStart != null && D[e].t >= t.orStart + 15 * 60_000;

  const make = (kind: TradeKind, raw: number, names: string[], zone: [number, number]): TypedStop | null => {
    const real = s * raw;
    const stop = dodgeRound(real < 1 ? (s > 0 ? Math.floor(real * 1e4) / 1e4 : Math.ceil(real * 1e4) / 1e4) : Math.round(real * 100) / 100, side, atrC);
    const dist = s * (x.last - stop);
    if (!(stop > 0) || dist < x.last * 0.001 || dist > atrD) return null;
    const z: [number, number] = s > 0 ? [zone[0], zone[1]] : [-zone[1], -zone[0]];
    return { ok: true, side, kind, stop, names, zone: [Math.round(z[0] * 100) / 100, Math.round(z[1] * 100) / 100], dist, pct: (dist / x.last) * 100, atrs: dist / atrD, past: 0 };
  };

  // ---- BREAK: just past the top of a range the price was inside a few candles ago → halfway back into it.
  const ranges: { top: number; bot: number; name: string }[] = [];
  const pair = (hi: number | null | undefined, lo: number | null | undefined, name: string) => {
    if (hi == null || lo == null || !(hi > 0 && lo > 0) || hi <= lo) return;
    ranges.push(s > 0 ? { top: hi, bot: lo, name } : { top: -lo, bot: -hi, name });
  };
  pair(t?.pmh, t?.pml, 'pre-market range');
  if (orDone) pair(t?.orh, t?.orl, 'opening range');
  // A box: the last 4+ candles before the entry candle, at most two normal candles tall.
  {
    let hi = -Infinity, lo = Infinity, n = 0;
    for (let i = e - 1; i >= 0 && n < 20; i--) {
      const h = Math.max(hi, D[i].h), l = Math.min(lo, D[i].l);
      if (h - l > 2 * atrC) break;
      hi = h; lo = l; n++;
    }
    if (n >= 4) ranges.push({ top: hi, bot: lo, name: `${n}-candle range` });
  }
  const wasInside = (top: number) => before.slice(-3).some(b => b.c <= top);
  const breaks = ranges.filter(r => entry > r.top && entry - r.top <= BREAK_PAST * atrC && (before.length === 0 ? true : wasInside(r.top)))
    .sort((a, b) => b.top - a.top);
  for (const r of breaks) {
    const mid = (r.top + r.bot) / 2;
    const st = make('break', mid, [`halfway into the ${r.name}`], [r.bot, r.top]);
    if (st && s * (x.last - st.stop) > 0) return st;
  }

  // ---- The dip before the entry: the swing high of the last DIP_BACK candles before the entry candle, then the lowest low
  // from there to the entry candle.
  const from = Math.max(0, e - DIP_BACK);
  if (e - from < 1) return null;
  let hAt = from;
  for (let i = from + 1; i < e; i++) if (D[i].h > D[hAt].h) hAt = i;
  let dip = Infinity;
  for (let i = hAt; i <= e; i++) dip = Math.min(dip, D[i].l);
  if (!(entry > dip) || !(last > dip)) return null;

  // ---- TURN: that dip touched a key level → just under the level (or the dip, if it poked further).
  const keys = x.levels.filter(l => LEVEL_NAMES.test(l.name) && Number.isFinite(l.p) && l.p > 0)
    .map(l => ({ p: s * l.p, name: l.name })).filter(l => l.p < entry && Math.abs(l.p - dip) <= TOUCH * atrC)
    .sort((a, b) => Math.abs(a.p - dip) - Math.abs(b.p - dip));
  if (keys.length) {
    const lv = keys[0], under = Math.min(lv.p, dip);
    const st = make('turn', under - JUST(x.last), [`just under ${lv.name}`], [under, lv.p]);
    if (st) return st;
  }

  // ---- CURL: that swing high was the end of a move up (a low at least one normal candle under it earlier today), so the dip
  // was a pullback in the move → just under the pullback.
  const prior = D.slice(0, hAt);
  if (prior.length && Math.min(...prior.map(b => b.l)) <= D[hAt].h - atrC) {
    const st = make('curl', dip - JUST(x.last), [`just under the pullback ${s > 0 ? 'low' : 'high'}`], [dip, dip]);
    if (st) return st;
  }
  return null;
}

/** typedStop with what the chart has: its bars, the daily bars, today's levels and BDRD; ATRs as smartStops works them out. */
export function typedFor(x: { side: StopSide; view: Bar[]; daily: Bar[]; today: DayLevels | null | undefined; bdrd: { p: number; tf: string; w: number }[]; entry: number; last: number }): TypedStop | null {
  const done = x.daily.slice(0, -1), end = (a: (number | null)[]) => (a.length ? a[a.length - 1] : null);
  const atrD = done.length >= 20 ? end(atrOf(done, 14)) : null, atrC = x.view.length >= 20 ? end(atrOf(x.view, 14)) : null;
  const levels = collectLevels(x.side, { view: x.view, daily: done, intraday: true, today: x.today, bdrd: x.bdrd });
  return typedStop({ side: x.side, view: x.view, entry: x.entry, last: x.last, atrC, atrD, today: x.today, levels });
}
