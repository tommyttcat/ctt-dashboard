/* lib/chart/dayRange.ts — SOXL / SOXS likely high and low for the day (owner, 26 Dec 2026: "add the SOXL/SOXS range lines").
 *
 * At 10:00 ET, from the first 30 minutes and the last month of daily bars, how far will the day travel from low to high? A straight
 * line fit in logs: yesterday's range, the 5- and 22-day average range, the opening gap and the first 30 minutes' range. The lines are
 * then set once, from the 10:00 price, and do not move. It says nothing about direction.
 *
 * Test (rules set first; fitted on earlier years only, scored 2019-2026, about 1,980 days each): 7-8% less error than the best plain
 * guess in both halves, better in 7 of 8 years on SOXL and 8 of 8 on SOXS; the "usually" span held 80% of days. Each line was crossed on
 * about 1 day in 5, one or the other on 4 in 10. A version that also reads VIX was 1-2 points better; this one needs no extra request.
 * WEIGHTS are fitted on 2012 to 23 Dec 2026, spans on the last 750 days. Refit about once a year. Half days were not tested: no lines. */

import { inRth, rthClose } from '../marketCalendar';
import { etClock, type Bar } from './indicators';

export const RANGE_SYM = /^(SOXL|SOXS)$/;
/** w: constant, yesterday, 5-day, 22-day, gap, first 30 minutes. mid / lo / hi: median and 10th / 90th percentile miss. up / dn: share of the
 *  expected range that 80% of days stay within, above and below the 10:00 price. */
const WEIGHTS: Record<string, { w: number[]; mid: number; lo: number; hi: number; up: number; dn: number }> = {
  SOXL: { w: [0.0343, 0.078, 0.2049, 0.1299, 1.3179, 0.5024], mid: -0.0631, lo: -0.4442, hi: 0.5015, up: 0.6937, dn: 0.8228 },
  SOXS: { w: [-0.0386, 0.0704, 0.2167, 0.1094, 1.2086, 0.4892], mid: -0.0555, lo: -0.4202, hi: 0.4549, up: 0.7584, dn: 0.7198 },
};

export interface DayRange {
  date: string; t0: number; t1: number;   // the 10:00 bar and the day's last bar
  high: number; low: number;
  likely: number; from: number; to: number;   // the day's range, % of its low: middle guess and the span 80% of days fell in
  used: number;                               // % so far
}

/** The latest session in `bars`, once its first 30 minutes are done; null before that, on a half day, or without a month of daily bars. */
export function dayRange(sym: string, bars: Bar[], daily: Bar[], tfMin: number): DayRange | null {
  const m = WEIGHTS[sym];
  if (!m || !bars.length || !(tfMin > 0) || 30 % tfMin !== 0) return null;
  let date = '', day: { b: Bar; m: number }[] = [];
  for (let i = bars.length - 1; i >= 0; i--) {
    const k = etClock(bars[i].t);
    if (!inRth(k.date, k.mins)) { if (date) break; continue; }
    if (date && k.date !== date) break;
    date = k.date; day.push({ b: bars[i], m: k.mins });
  }
  day = day.reverse();
  // Pre-market of a new day: the last session's lines are over.
  if (!date || etClock(bars[bars.length - 1].t).date !== date || rthClose(date) !== 960) return null;
  const open = day.filter(x => x.m < 600), rest = day.filter(x => x.m >= 600);
  if (day[0].m !== 570 || !rest.length) return null;
  const past = daily.filter(b => etClock(b.t).date < date).slice(-22);
  if (past.length < 22 || past.some(b => !(b.l > 0 && b.h > b.l))) return null;
  const r = past.map(b => Math.log(b.h / b.l)), avg = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const oh = Math.max(...open.map(x => x.b.h)), ol = Math.min(...open.map(x => x.b.l)), first = Math.log(oh / ol), p = open[open.length - 1].b.c;
  if (!(first > 0)) return null;
  const x = [1, Math.log(r[21]), Math.log(avg(r.slice(-5))), Math.log(avg(r)), Math.abs(Math.log(day[0].b.o / past[21].c)), Math.log(first)];
  const y = x.reduce((s, v, i) => s + v * m.w[i], 0), likely = Math.max(Math.exp(y + m.mid), first), pct = (v: number) => (Math.exp(v) - 1) * 100;
  return {
    date, t0: rest[0].b.t, t1: day[day.length - 1].b.t,
    high: Math.max(p * Math.exp(m.up * likely), oh), low: Math.min(p * Math.exp(-m.dn * likely), ol),
    likely: pct(likely), from: pct(Math.max(Math.exp(y + m.lo), first)), to: pct(Math.exp(y + m.hi)),
    used: pct(Math.log(Math.max(...day.map(d => d.b.h)) / Math.min(...day.map(d => d.b.l)))),
  };
}
