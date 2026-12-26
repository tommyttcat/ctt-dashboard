/* lib/timeMachine.ts — the Trading Desk's Time Machine (owner, 26 Dec 2026).
 *
 * The method is the trader-timemachine skill's from github.com/Jakeschincariol/day-trader-skill (MIT), written fresh
 * here on our own bars: rebuild the rest of the day 10,000 times from the stock's own 5-minute bars at the same time of
 * day (give or take two bars), checking the stop before the target in every bar, then run the same trade on each real past day.
 *
 * What it can say: how far this stock tends to travel in the time left, so whether the stop and target are realistic.
 * What it cannot: direction. Shuffled bars have no memory, so equal distances come out near a coin flip by design.
 */

/** [date YYYY-MM-DD, bar 0-77 from 9:30, open, high, low, close] */
export type Bar5 = [string, number, number, number, number, number];
export const FULL_DAY = 78;
export const MIN_DAYS = 20;

export interface Replay {
  days: number; n: number; barsLeft: number;
  target: number; stop: number; neither: number; green: number;   // % of replays
  end: { mid: number; lo: number; hi: number };                   // price at the close, middle and the 90% range
  real: { days: number; target: number; stop: number; neither: number };   // counts on the real past days
  needs: number; got: number | null;                               // % target-first needed to break even, and got, of the replays that hit a side
  verdict: string;
}

/** Bars stamped 'YYYY-MM-DD HH:MM:SS' New York time → full regular sessions only, before `before`. */
export function fullSessions(rows: { date: string; open: number; high: number; low: number; close: number }[], before: string): Map<string, Bar5[]> {
  const by = new Map<string, (Bar5 | undefined)[]>();
  for (const r of rows) {
    const d = r.date.slice(0, 10), m = Number(r.date.slice(11, 13)) * 60 + Number(r.date.slice(14, 16)) - 570;
    if (d >= before || m < 0 || m >= 390 || m % 5 || !(r.open > 0 && r.low > 0 && r.high >= r.low && r.close > 0)) continue;
    const a = by.get(d) ?? new Array(FULL_DAY).fill(undefined);
    a[m / 5] = [d, m / 5, r.open, r.high, r.low, r.close]; by.set(d, a);
  }
  const out = new Map<string, Bar5[]>();
  for (const d of [...by.keys()].sort()) { const a = by.get(d)!; if (a.every(Boolean)) out.set(d, a as Bar5[]); }
  return out;
}

/** Small seeded generator (mulberry32): the same trade on the same bars always gives the same numbers. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Why a plan cannot be replayed, or null when it can. */
export function planProblem(entry: number, stop: number, target: number): string | null {
  if (![entry, stop, target].every(v => Number.isFinite(v) && v > 0)) return 'Fill in the entry, stop and target.';
  if (stop === entry || target === entry) return 'The stop and target must differ from the entry.';
  if (stop < entry !== target > entry) return 'The stop and target must be on opposite sides of the entry.';
  return null;
}

export function replay({ sessions, entry, stop, target, startBar, endBar = FULL_DAY, n = 10_000, seed = 19 }: {
  sessions: Map<string, Bar5[]>; entry: number; stop: number; target: number; startBar: number; endBar?: number; n?: number; seed?: number;
}): Replay | null {
  const days = [...sessions.values()], left = endBar - startBar;
  if (days.length < MIN_DAYS || left < 1 || startBar < 1 || planProblem(entry, stop, target)) return null;
  const long = stop < entry;
  /* 0 nothing, 1 stop, 2 target. A bar touching both counts as the stop. */
  const hit = (h: number, l: number, s: number, t: number) => (long ? (l <= s ? 1 : h >= t ? 2 : 0) : h >= s ? 1 : l <= t ? 2 : 0);

  const pools: Float64Array[] = [];   // per bar left: high, low, close over the bar before's close
  for (let b = startBar; b < endBar; b++) {
    const p: number[] = [];
    for (const d of days) for (let k = Math.max(1, b - 2); k <= Math.min(FULL_DAY - 1, b + 2); k++) { const c = d[k - 1][5]; p.push(d[k][3] / c, d[k][4] / c, d[k][5] / c); }
    pools.push(Float64Array.from(p));
  }
  const rand = rng(seed), ends = new Float64Array(n);
  let T = 0, S = 0, G = 0;
  for (let i = 0; i < n; i++) {
    let px = entry, done = 0;
    for (const p of pools) {
      const j = Math.floor(rand() * (p.length / 3)) * 3;
      if (!done) done = hit(px * p[j], px * p[j + 1], stop, target);
      px *= p[j + 2];
    }
    ends[i] = px;   // the price at the close either way
    if (done === 2) { T++; G++; } else if (done === 1) S++; else if (long ? px > entry : px < entry) G++;
  }
  ends.sort();

  /* The same trade, by percent, at the same time on each real day. */
  const real = { days: days.length, target: 0, stop: 0, neither: 0 };
  for (const d of days) {
    const e = d[startBar - 1][5], s = e * (stop / entry), t = e * (target / entry);
    let r = 0;
    for (let b = startBar; b < endBar && !r; b++) r = hit(d[b][3], d[b][4], s, t);
    if (r === 2) real.target++; else if (r === 1) real.stop++; else real.neither++;
  }

  const ratio = Math.abs(target - entry) / Math.abs(entry - stop), needs = 100 / (1 + ratio), got = T + S ? (100 * T) / (T + S) : null;
  /* Against what THIS plan needs: 4% where 6% is needed is a third short, not "close" (the owner's SOXL plan, 26 Dec 2026). */
  const gap = got == null ? 0 : got / needs - 1, side = gap > 0 ? 'the target' : 'the stop';
  /* A lean built on the few replays that hit something would mislead (GNRC, 26 Dec: 80% neither, yet "leans toward the target"). */
  const verdict = got == null || (n - T - S) / n >= 0.6 ? 'Most likely to reach neither level by the close.'
    : Math.abs(gap) < 0.1 ? 'Close to break-even: the odds give no edge either way.'
    : Math.abs(gap) < 0.3 ? `Leans toward ${side}.` : `Strongly toward ${side}.`;
  const pc = (x: number) => Math.round((1000 * x) / n) / 10;
  return { days: days.length, n, barsLeft: left, target: pc(T), stop: pc(S), neither: pc(n - T - S), green: pc(G),
    end: { mid: ends[n >> 1], lo: ends[Math.floor(n * 0.05)], hi: ends[Math.floor(n * 0.95)] }, real, needs, got, verdict };
}
