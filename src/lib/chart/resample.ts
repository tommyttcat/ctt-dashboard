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

import { rthClose } from '../marketCalendar';
import { etClock, type Bar } from './indicators';

const OPEN = 570, CLOSE = 960, PRE = 240;   // 9:30, 16:00, 4:00 ET in minutes

/** The bucket start (ET minutes) holding minute-of-day `m` for an `n`-minute bar. */
export function bucketStart(m: number, n: number, close = CLOSE): number {
  if (m < OPEN) return Math.max(PRE, OPEN - Math.ceil((OPEN - m) / n) * n);
  if (m < close) return OPEN + Math.floor((m - OPEN) / n) * n;
  return close + Math.floor((m - close) / n) * n;
}

/** ET minute the bar holding minute `m` ends: session-anchored, cut at 9:30 and 4:00 like the bars themselves. */
export function bucketEnd(m: number, n: number, close = CLOSE): number {
  if (m < OPEN) return OPEN - (Math.ceil((OPEN - m) / n) - 1) * n;
  if (m < close) return Math.min(close, OPEN + (Math.floor((m - OPEN) / n) + 1) * n);
  return close + (Math.floor((m - close) / n) + 1) * n;
}

/** Seconds left in the forming candle (countdown on the price axis), or null when none is forming: `n` = minutes, 0 = daily.
 *  Stocks: 4 am - 8 pm ET on trading days, only 9:30 - 4 (`ext` false, and daily); crypto never stops. */
export function secondsLeft(now: number, n: number, o: { crypto: boolean; ext: boolean; trading: boolean; close?: number }): number | null {
  if (o.crypto) { const d = n ? n * 60 : 86_400; return d - Math.floor(now / 1000) % d; }
  const { mins } = etClock(now), sec = Math.floor(now / 1000) % 60, close = o.close ?? CLOSE;
  if (!o.trading || mins < PRE || mins >= 1200) return null;
  const rth = mins >= OPEN && mins < close;
  if (!rth && (!n || !o.ext)) return null;
  return (n ? bucketEnd(mins, n, close) - mins : close - mins) * 60 - sec;
}
export const clockText = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60, p = (v: number) => String(v).padStart(2, '0'); return h ? `${h}:${p(m)}:${p(x)}` : `${p(m)}:${p(x)}`; };

/** Fold oldest-first intraday bars (opening-time UTC ms) into `n`-minute session-anchored bars. */
export function resampleIntraday(bars: Bar[], n: number): Bar[] {
  const out: Bar[] = [];
  let key = '';
  for (const b of bars) {
    const { date, mins } = etClock(b.t);
    const start = bucketStart(mins, n, rthClose(date));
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

/** Bad ticks out of intraday bars (owner, 1 Dec 2026: a new listing's first bars carried a print
 *  three times the price, so the chart scaled to it and squashed every candle). A bad tick is far
 *  from the bars on BOTH sides of it; a real gap is near one side. So each bar is compared with the
 *  median close of up to three bars before it and of up to three after (one side at the ends):
 *  more than 30% from every side it has → dropped; a wick more than 30% past its body and every
 *  side → clipped to the body. */
export function dropBadTicks(bars: Bar[], k = 0.3): Bar[] {
  const n = bars.length;
  if (n < 4) return bars;
  const med = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };
  const out: Bar[] = [];
  for (let i = 0; i < n; i++) {
    const refs = [bars.slice(Math.max(0, i - 3), i), bars.slice(i + 1, i + 4)].filter(s => s.length).map(s => med(s.map(b => b.c))).filter(r => r > 0);
    const b = bars[i];
    if (!refs.length) { out.push(b); continue; }
    const farAll = (p: number) => refs.every(r => Math.abs(p / r - 1) > k);
    if (farAll(b.o) || farAll(b.c)) continue;
    const top = Math.max(b.o, b.c), bot = Math.min(b.o, b.c);
    const h = b.h > top * (1 + k) && refs.every(r => b.h > r * (1 + k)) ? top : b.h;
    const l = b.l < bot * (1 - k) && refs.every(r => b.l < r * (1 - k)) ? bot : b.l;
    out.push(h === b.h && l === b.l ? b : { ...b, h, l });
  }
  return out;
}

/** Round-the-clock bars (crypto) into `n`-minute bars counted from midnight UTC each day — there
 *  is no session to anchor to. */
export function resampleClock(bars: Bar[], n: number): Bar[] {
  const out: Bar[] = [];
  let key = -1;
  for (const b of bars) {
    const day = Math.floor(b.t / 86400000) * 86400000, m = Math.floor((b.t - day) / 60000);
    const start = day + Math.floor(m / n) * n * 60000;
    const last = out[out.length - 1];
    if (last && start === key) { last.h = Math.max(last.h, b.h); last.l = Math.min(last.l, b.l); last.c = b.c; last.v += b.v; }
    else { out.push({ t: start, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }); key = start; }
  }
  return out;
}
