/* lib/chart/flip310.ts — the closing prices that flip the 3/10 on the forming candle (owner, 22 Dec 2026: "yes add the flip price").
 * fast = SMA(short) − SMA(long) of the close. Every close but the forming one is fixed, so fast is a straight line in that close:
 * fast(c) = c·(1/short − 1/long) + K. It solves for fast = the last closed bar's fast (the bars turn) and fast = 0 (the zero line).
 * Arithmetic, not a forecast: it says what the close has to be, not whether it gets there.
 */
export type Flip = {
  /** A close beyond this turns the bars: up when the last closed bar was falling, down when it was rising. */
  turn: number; dir: 'up' | 'down';
  /** The bars' colour after the turn: yellow = still below zero but easing, blue = still above zero but fading. */
  to: 'green' | 'blue' | 'yellow' | 'red';
  zero: number; aboveZero: boolean;
  /** The forming candle is past the turn price now. */
  turned: boolean;
};

/** `closes` oldest first, the forming candle last. Null without enough bars, or when short is not shorter than long. */
export function flip310(closes: number[], short = 3, long = 10): Flip | null {
  const n = closes.length;
  if (!(short >= 1 && long > short) || n < long + 2) return null;
  const sum = (from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += closes[i]; return s; };
  const fastAt = (i: number) => sum(i - short + 1, i + 1) / short - sum(i - long + 1, i + 1) / long;
  const last = n - 1, k = 1 / short - 1 / long;
  const K = sum(last - short + 1, last) / short - sum(last - long + 1, last) / long;
  const prev = fastAt(last - 1), prev2 = fastAt(last - 2), c = closes[last];
  const turn = (prev - K) / k, zero = -K / k;
  if (![turn, zero].every(x => Number.isFinite(x) && x > 0)) return null;
  const dir = prev > prev2 ? 'down' : 'up';
  return {
    turn, dir, zero, aboveZero: c >= zero,
    to: dir === 'up' ? (prev >= 0 ? 'green' : 'yellow') : (prev >= 0 ? 'blue' : 'red'),
    turned: dir === 'up' ? c > turn : c <= turn,
  };
}
