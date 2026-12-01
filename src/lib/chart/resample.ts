/* lib/chart/resample.ts — intraday bars the feeds don't serve natively (3m, 45m, 65m; owner, 30 Nov 2026).
 *
 * Built from a smaller bar size that divides them (1m → 3m, 15m → 45m, 5m → 65m) and anchored to the
 * regular session the way traders expect: bars start at 9:30 ET and step forward to 16:00 (65m gives
 * 9:30 10:35 11:40 12:45 13:50 14:55 — six bars, the last ending at the close). Pre-market bars count
 * backwards from 9:30 and after-hours bars forwards from 16:00, so no bar ever straddles the open or
 * the close. A bar is stamped with its bucket's start (never before 4:00 ET).
 *
 * Polygon can serve 45 / 65-minute aggregates itself, but it buckets from UTC midnight, so they land
 * at 9:15 / 9:20 instead of 9:30 — hence resampling here for both feeds.
 */

import { etClock, type Bar } from './indicators';

const OPEN = 570, CLOSE = 960, PRE = 240;   // 9:30, 16:00, 4:00 ET in minutes

/** The bucket start (ET minutes) holding minute-of-day `m` for an `n`-minute bar. */
export function bucketStart(m: number, n: number): number {
  if (m < OPEN) return Math.max(PRE, OPEN - Math.ceil((OPEN - m) / n) * n);
  if (m < CLOSE) return OPEN + Math.floor((m - OPEN) / n) * n;
  return CLOSE + Math.floor((m - CLOSE) / n) * n;
}

/** Fold oldest-first intraday bars (opening-time UTC ms) into `n`-minute session-anchored bars. */
export function resampleIntraday(bars: Bar[], n: number): Bar[] {
  const out: Bar[] = [];
  let key = '';
  for (const b of bars) {
    const { date, mins } = etClock(b.t);
    const start = bucketStart(mins, n);
    const k = `${date}|${start}`;
    const last = out[out.length - 1];
    if (last && k === key) {
      last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v;
    } else {
      out.push({ t: b.t - (mins - start) * 60000, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      key = k;
    }
  }
  return out;
}

/** Chart timeframes served by resampling: the bar size to fetch and how many minutes to fold into. */
export const RESAMPLED: Record<string, { base: '1m' | '5m' | '15m'; n: number }> = {
  '3m': { base: '1m', n: 3 }, '45m': { base: '15m', n: 45 }, '65m': { base: '5m', n: 65 },
};
