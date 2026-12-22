/* lib/chart/turning.ts — which watchlist tickers are reversing up today (owner, 22 Dec 2026: "color code these that are reversing,
 * say blue", then "stocks reversing only, not fades"). A ticker that has won back a third or more of its worst drop today; the
 * drop must have reached 2% (1% on the index ETFs). It stays marked after going red to green ("keep it blue"), until it has given
 * back a third of that gain: a fade is never marked. A description of today's range, not a tested signal. */

const INDEX = new Set(['SPY', 'QQQ', 'IWM', 'DIA', 'RSP', 'VOO']);
export const TURN_SHARE = 1 / 3;

export function turning(sym: string, q: { price: number; pct: number; prevClose?: number; hi?: number; lo?: number; dayPct?: number } | undefined): boolean {
  const pc = q?.prevClose;
  if (!q || !(pc && pc > 0) || !(q.price > 0) || q.dayPct != null) return false;   // dayPct: before the open, no day yet
  if (!(q.lo && q.lo > 0)) return false;
  const min = INDEX.has(sym) ? 1 : 2, lo = Math.min(q.lo, q.price), drop = pc - lo, hi = Math.max(q.hi ?? 0, q.price), gain = hi - pc;
  if (q.price >= pc && (gain / pc) * 100 >= min && (hi - q.price) / gain >= TURN_SHARE) return false;   // now fading
  return (drop / pc) * 100 >= min && (q.price - lo) / drop >= TURN_SHARE;
}
