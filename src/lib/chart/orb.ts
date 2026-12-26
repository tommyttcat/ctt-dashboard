/* lib/chart/orb.ts — ORB & Targets V1.0 (owner, 26 Dec 2026: "I want to add an ORB indicator", from the 30-minute opening range
 * breakout shown 16 minutes into LuxAlgo's "First Candle Rule" video). Written fresh; none of their code is used.
 *
 *   Range    high, low and middle of the first 30 regular-hours minutes. Nothing is drawn before 10:00: the range is still moving.
 *   Break    a bar CLOSING outside the range. One break at a time; a close back through the middle ends it, and the next close
 *            outside either side is a new one.
 *   Targets  every half range past the edge that broke. Each is reached by a wick; the next one is then drawn.
 *
 * The forming bar can still take a break back, so `lastBarOpen` leaves it out. Chart bars must divide 30 minutes (1m to 15m).
 *
 * Evidence (scripts/backtest/orb.ts, 5-minute bars, before costs, first break each day, stop at the middle, held to the close):
 * SOXL +0.46% a trade to 2018, +0.21% 2019-22, +0.10% 2023-26 and -0.09% in 2026; SOXS much the same. */

import { inRth } from '../marketCalendar';
import { etClock, type Bar } from './indicators';

export const ORB30 = 30, ORB_STEP = 0.5;

export interface OrbTarget { n: number; price: number; from: number; hit: number | null }   // from / hit: bar times
export interface OrbBreak { t: number; up: boolean; close: number; end: number | null; targets: OrbTarget[]; tip: string }
export interface OrbDay { date: string; t0: number; t1: number; hi: number; lo: number; mid: number; breaks: OrbBreak[] }

export function orbDays(bars: Bar[], tfMin: number, lastBarOpen = false): OrbDay[] {
  if (!(tfMin > 0) || ORB30 % tfMin !== 0) return [];
  const byDay = new Map<string, { b: Bar; m: number }[]>();
  for (const b of bars) {
    const { date, mins } = etClock(b.t);
    if (!inRth(date, mins)) continue;
    const d = byDay.get(date);
    if (d) d.push({ b, m: mins }); else byDay.set(date, [{ b, m: mins }]);
  }
  const out: OrbDay[] = [], last = bars[bars.length - 1];
  for (const [date, day] of byDay) {
    const open = day.filter(x => x.m < 570 + ORB30), rest = day.filter(x => x.m >= 570 + ORB30);
    if (day[0].m !== 570 || !rest.length) continue;   // the chart starts mid-morning, or the range is not finished
    const hi = Math.max(...open.map(x => x.b.h)), lo = Math.min(...open.map(x => x.b.l)), r = hi - lo, mid = (hi + lo) / 2;
    if (!(r > 0)) continue;
    const breaks: OrbBreak[] = [];
    let cur: OrbBreak | null = null;
    const target = (up: boolean, n: number, from: number): OrbTarget => ({ n, price: (up ? hi : lo) + (up ? 1 : -1) * n * ORB_STEP * r, from, hit: null });
    for (const { b } of rest) {
      if (cur) {
        for (let next = cur.targets[cur.targets.length - 1]; cur.up ? b.h >= next.price : b.l <= next.price; next = cur.targets[cur.targets.length - 1]) {
          next.hit = b.t; cur.targets.push(target(cur.up, next.n + 1, b.t));
        }
      }
      if (lastBarOpen && b === last) break;   // still forming: its wick can reach a target, its close decides nothing yet
      if (cur && (cur.up ? b.c < mid : b.c > mid)) { cur.end = b.t; cur = null; }
      if (!cur && (b.c > hi || b.c < lo)) {
        const up = b.c > hi;
        /* Targets the breaking bar already closed past are skipped: they were never ahead of the trade. */
        let n = 1; while (up ? b.c >= target(up, n, 0).price : b.c <= target(up, n, 0).price) n++;
        cur = { t: b.t, up, close: b.c, end: null, targets: [target(up, n, b.t)], tip: '' };
        breaks.push(cur);
      }
    }
    for (const k of breaks) {
      const hits = k.targets.filter(x => x.hit != null).length;
      k.tip = `ORB 30 ${k.up ? '↑' : '↓'}: closed ${k.up ? `above ${hi.toFixed(2)}` : `below ${lo.toFixed(2)}`}\nTargets reached: ${hits}${k.end != null ? ' · then closed back through the middle' : ''}`;
    }
    out.push({ date, t0: day[0].b.t, t1: day[day.length - 1].b.t, hi, lo, mid, breaks });
  }
  return out;
}
