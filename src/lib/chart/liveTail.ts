/* lib/chart/liveTail.ts — the candles built from live ticks that a bar reload does not have yet.
 *
 * Owner, 30 Dec 2026 (SOXS 1m): "there are skips in the chart". Only the newest ticked candle was kept, so when the
 * minute turned before the reload caught up, the next redraw dropped the minute in between. Every ticked candle is kept
 * for a few minutes instead; the reload's own bar replaces it as soon as it arrives.
 */

export interface TailBar { t: number; o: number; h: number; l: number; c: number }
export interface LiveTail { key: string; at: number; rows: { b: TailBar; at: number }[] }

export const FRESH_MS = 20_000;    // how long a tick may override the reload's own candle
export const KEEP_MS = 180_000;    // how long a ticked candle stands in for one the reload is missing

/** Remember a ticked candle; the newest replaces itself, a new ticker or timeframe starts over. */
export function noteLive(tail: LiveTail | null, key: string, b: TailBar, now: number): LiveTail {
  const rows = (tail?.key === key ? tail.rows : []).filter(r => r.b.t < b.t && now - r.at < KEEP_MS);
  rows.push({ b, at: now });
  return { key, at: now, rows };
}

/** The reload's bars with the ticked ones laid over the last and after it. Times are ascending; `bars` is not changed. */
export function joinLive<B extends TailBar & { v: number }>(bars: B[], tail: LiveTail | null, key: string, now: number): (B | (TailBar & { v: number }))[] {
  if (!bars.length || !tail || tail.key !== key) return bars;
  const out: (B | (TailBar & { v: number }))[] = [...bars], end = bars[bars.length - 1];
  for (const { b, at } of tail.rows) {
    if (b.t === end.t && now - at < FRESH_MS) out[bars.length - 1] = { ...end, h: Math.max(end.h, b.h), l: Math.min(end.l, b.l), c: b.c };
    else if (b.t > end.t && now - at < KEEP_MS) out.push({ ...b, v: 0 });
  }
  return out;
}
