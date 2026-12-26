/* lib/swingPlan.ts — the swing half of Plan a Trade (owner, 26 Dec 2026: "recommendations for day trade, swing trade …
 * is it consolidating"). Daily bars only, oldest first, today's last.
 *
 *   Trend   three plain votes: price against its 21-day, 50-day and 200-day averages. Long, or no swing: 2 of 3 needed
 *   Stop    the middle 10-session fall below the entry over the past year: past normal wiggle
 *   Target  a 10-session rise that 4 past windows in 10 reached, never closer than the stop
 *   Odds    what those past windows did with the same stop and target. A bar touching both counts as the stop
 *
 * Tested by scripts/backtest/swing-plan.ts. The levels come from how the stock moves; the side is a trend read. */

export interface DBar { d: string; o: number; h: number; l: number; c: number; v: number }
export interface Swing {
  ok: boolean; entry: number; stop: number; target: number; agree: number; votes: { up: boolean; text: string }[];
  odds: { n: number; target: number; stop: number; neither: number };   // % of past windows
}
export interface Base { days: number; high: number; low: number; at: 'inside' | 'above' | 'below' }

export const HOLD = 10;
const cents = (n: number) => Math.round(n * 100) / 100;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const at = (s: number[], p: number) => s[Math.round(p * (s.length - 1))];

export function swingPlan(bars: DBar[], price: number): Swing | null {
  const n = bars.length;
  if (n < 200 || !(price > 0)) return null;
  const c = bars.map(b => b.c), avg = (k: number) => mean([...c.slice(n - k, n - 1), price]);
  const votes = ([[21, '21-day'], [50, '50-day'], [200, '200-day']] as const).map(([k, name]) => {
    const a = avg(k);
    return { up: price >= a, text: `${price >= a ? 'Above' : 'Below'} its ${name} average, $${a.toFixed(2)}` };
  });
  const agree = votes.filter(v => v.up).length;

  const from = Math.max(0, n - 1 - HOLD - 250), up: number[] = [], down: number[] = [];
  for (let i = from; i + HOLD < n; i++) {
    let h = c[i], l = c[i];
    for (let j = i + 1; j <= i + HOLD; j++) { h = Math.max(h, bars[j].h); l = Math.min(l, bars[j].l); }
    up.push(h / c[i] - 1); down.push(1 - l / c[i]);
  }
  const risk = Math.max(at([...down].sort((a, b) => a - b), 0.5), 0.005);
  const gain = Math.max(at([...up].sort((a, b) => a - b), 0.6), risk);
  let t = 0, s = 0;
  for (let i = from; i + HOLD < n; i++) for (let j = i + 1; j <= i + HOLD; j++) {
    if (bars[j].l <= c[i] * (1 - risk)) { s++; break; }
    if (bars[j].h >= c[i] * (1 + gain)) { t++; break; }
  }
  const N = up.length, pct = (x: number) => (100 * x) / N;
  const entry = cents(price), stop = cents(price * (1 - risk)), target = cents(price * (1 + gain));
  if (stop <= 0 || stop >= entry || target <= entry) return null;
  return { ok: agree >= 2, entry, stop, target, agree, votes, odds: { n: N, target: pct(t), stop: pct(s), neither: pct(N - t - s) } };
}

/** The longest recent pause: at least 5 sessions, before today, whose whole range is well under what that many days
 *  normally cover (a random walk's range grows with the square root of time). Null = not consolidating. */
export const BASE_TIGHT = 0.65;
export function consolidation(bars: DBar[], price: number): Base | null {
  const past = bars.slice(0, -1), n = past.length;
  if (n < 60) return null;
  let best: Base | null = null, hi = -Infinity, lo = Infinity;
  for (let k = 1; k <= 30; k++) {
    const b = past[n - k];
    hi = Math.max(hi, b.h); lo = Math.min(lo, b.l);
    if (k < 5) continue;
    const before = past.slice(n - k - 20, n - k), adr = mean(before.map(x => x.h / x.l - 1));
    if (adr > 0 && hi / lo - 1 <= BASE_TIGHT * adr * Math.sqrt(k)) best = { days: k, high: cents(hi), low: cents(lo), at: price > hi ? 'above' : price < lo ? 'below' : 'inside' };
  }
  return best;
}

/** Today's volume against a usual full day (20-day average), scaled to the share of a day normally done by now. */
export function volumeVsUsual(bars: DBar[], today: number, share: number): number | null {
  const v = bars.slice(-21, -1).map(b => b.v).filter(x => x > 0);
  return v.length >= 15 && today > 0 && share > 0 ? today / share / mean(v) : null;
}
