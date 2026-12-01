/* lib/chart/vpci/htf.ts — higher-timeframe buckets for the VPCI V12.3 port (request.security).
 *
 * Bars are bucketed by a sortable integer key: the ET calendar day ('D'), the ET Monday of the
 * week ('W'), or an N-minute slot inside the ET day counted from the session anchor (intraday).
 * A chart bar's "last completed higher-timeframe bar" (Pine's `expr[1]` with lookahead_on) is the
 * last bucket whose key is below the chart bar's own key.
 */

import { etClock, type Bar } from '../indicators';

const dayNumOf = (date: string): number =>
  Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / 86400000;

/** ET calendar day as a day number. */
export const dayKey = (t: number): number => dayNumOf(etClock(t).date);

/** ET week (Monday's day number). */
export const weekKey = (t: number): number => {
  const d = dayKey(t);
  const dow = new Date(d * 86400000).getUTCDay();
  return d - ((dow + 6) % 7);
};

/** N-minute slot of the ET day, counted from `anchor` minutes after midnight (TradingView starts
 *  intraday buckets at the session open: 4:00 on an extended-hours chart, 9:30 otherwise). */
export const intraKey = (t: number, n: number, anchor: number): number => {
  const { date, mins } = etClock(t);
  return dayNumOf(date) * 10000 + 5000 + Math.floor((mins - anchor) / n);
};

/** Consecutive bars with the same key merged into one OHLCV bar (time = the first bar's). */
export function aggregate(bars: Bar[], keyOf: (t: number) => number): { bars: Bar[]; keys: number[] } {
  const out: Bar[] = [], keys: number[] = [];
  for (const b of bars) {
    const k = keyOf(b.t);
    const last = out[out.length - 1];
    if (last && keys[keys.length - 1] === k) {
      last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v;
    } else { out.push({ ...b }); keys.push(k); }
  }
  return { bars: out, keys };
}

/** Index of the last key strictly below k (keys ascending); -1 when none. */
export function lastBelow(keys: number[], k: number): number {
  let lo = 0, hi = keys.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (keys[m] < k) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

/** Index of the last key at or below k; -1 when none. */
export function lastAtOrBelow(keys: number[], k: number): number {
  let lo = 0, hi = keys.length - 1, ans = -1;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (keys[m] <= k) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}
