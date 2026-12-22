/* lib/chart/turning.ts — which watchlist tickers are reversing up today (owner, 22 Dec 2026: "color code these that are reversing,
 * say blue", then "stocks reversing only, not fades"). A red ticker that has won back a third or more of its worst drop today; the
 * drop must have reached 2% (1% on the index ETFs). A green one giving back its gain is a fade and is not marked. A description of
 * today's range, not a tested signal. */

const INDEX = new Set(['SPY', 'QQQ', 'IWM', 'DIA', 'RSP', 'VOO']);
export const TURN_SHARE = 1 / 3;

export function turning(sym: string, q: { price: number; pct: number; prevClose?: number; lo?: number; dayPct?: number } | undefined): boolean {
  const pc = q?.prevClose;
  if (!q || !(pc && pc > 0) || !(q.price > 0) || q.dayPct != null) return false;   // dayPct: before the open, no day yet
  if (!(q.pct < 0) || !(q.lo && q.lo > 0)) return false;
  const lo = Math.min(q.lo, q.price), drop = pc - lo;
  return (drop / pc) * 100 >= (INDEX.has(sym) ? 1 : 2) && (q.price - lo) / drop >= TURN_SHARE;
}
