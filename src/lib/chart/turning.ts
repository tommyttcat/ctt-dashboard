/* lib/chart/turning.ts — which watchlist tickers are reversing today (owner, 22 Dec 2026: "color code these that are reversing, say
 * blue"). A red ticker that has won back a third or more of its worst drop today, or a green one that has given back a third or more
 * of its best gain. The drop or gain must have reached 2% (1% on the index ETFs). A description of today's range, not a tested signal. */

const INDEX = new Set(['SPY', 'QQQ', 'IWM', 'DIA', 'RSP', 'VOO']);
export const TURN_SHARE = 1 / 3;

export function turning(sym: string, q: { price: number; pct: number; prevClose?: number; hi?: number; lo?: number; dayPct?: number } | undefined): 'up' | 'down' | null {
  const pc = q?.prevClose;
  if (!q || !(pc && pc > 0) || !(q.price > 0) || q.dayPct != null) return null;   // dayPct: before the open, no day yet
  const min = INDEX.has(sym) ? 1 : 2;
  if (q.pct < 0 && q.lo && q.lo > 0) {
    const lo = Math.min(q.lo, q.price), drop = pc - lo;
    return (drop / pc) * 100 >= min && (q.price - lo) / drop >= TURN_SHARE ? 'up' : null;
  }
  if (q.pct > 0 && q.hi && q.hi > 0) {
    const hi = Math.max(q.hi, q.price), gain = hi - pc;
    return (gain / pc) * 100 >= min && (hi - q.price) / gain >= TURN_SHARE ? 'down' : null;
  }
  return null;
}
