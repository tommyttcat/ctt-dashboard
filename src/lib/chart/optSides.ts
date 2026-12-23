/* lib/chart/optSides.ts — how much of an option contract's trading was bought and how much sold (owner, 23 Dec 2026: "Yes, add it"). From
 * Webull's single trades, each marked with a side: B / NB = buy side, S / NS = sell side, N = neither. The split is Webull's guess from where
 * the trade printed. Trades may run 15 minutes behind. Pure. */
export interface Tick { volume?: unknown; time?: unknown; side?: unknown }
export interface Sides { bought: number; sold: number; all: number; full: boolean }
export const SIDES = { count: 1200, minAll: 50, cover: 0.5, buy: 0.55, sell: 0.45 };

/** The contract's standard name, which Webull uses: SOXL, 2027-02-19, put, 30 → SOXL270219P00030000. */
export function occ(sym: string, exp: string, call: boolean, strike: number): string {
  return `${sym.replace(/\./g, '')}${exp.slice(2).replace(/-/g, '')}${call ? 'C' : 'P'}${String(Math.round(strike * 1000)).padStart(8, '0')}`;
}

const etDay = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(t);
/** Contracts bought and sold on `day` (ET, YYYY-MM-DD). `full` = the list reaches back past that day's first trade. */
export function tally(ticks: unknown, day: string): Sides {
  const out: Sides = { bought: 0, sold: 0, all: 0, full: false };
  const list = Array.isArray(ticks) ? ticks as Tick[] : [];
  for (const t of list) {
    const v = Number(t?.volume), at = Number(t?.time), side = String(t?.side ?? '');
    if (!(v > 0) || !(at > 0)) continue;
    if (etDay(at) !== day) { out.full = true; continue; }
    out.all += v;
    if (side === 'B' || side === 'NB') out.bought += v; else if (side === 'S' || side === 'NS') out.sold += v;
  }
  if (list.length < SIDES.count) out.full = true;
  return out;
}

/** Percent bought of the trades that had a side, and what it leans to: calls bought or puts sold = up, the other way round = down.
 *  `part` = the trades cover under half of the contract's volume today (a very busy contract). Null when too few traded. */
export function lean(s: Sides | undefined, call: boolean, vol: number): { pct: number; to: 'up' | 'down' | 'even'; part: boolean } | null {
  if (!s || s.bought + s.sold < SIDES.minAll) return null;
  const pct = s.bought / (s.bought + s.sold), bought = pct >= SIDES.buy, sold = pct <= SIDES.sell;
  return { pct, to: bought ? (call ? 'up' : 'down') : sold ? (call ? 'down' : 'up') : 'even', part: s.all < vol * SIDES.cover };
}
