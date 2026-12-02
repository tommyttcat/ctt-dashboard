/* lib/largeOrders.ts — "Institutional Buys" on large stock orders (owner, 2 Dec 2026: "bring back institutional buys… large
 * orders", without Unusual Whales, which the 11-25 Nov card ran on).
 *
 * Source: Webull capital flow — each stock's dollars in and out today, split by order size (large / medium / small). Webull
 * decides what counts as large and which side a trade was on; it says nothing about WHO traded.
 * Who is checked: the 130 stocks with the most usual dollar volume in the Liquid Leaders universe, plus up to 20 of that
 * universe's biggest movers by dollar volume today. No ETFs.
 *   net = large bought − large sold;  share = large bought / (bought + sold)
 *   BUYING: share 55%+ and net +$2M or more.  SELLING: 45% or less and net −$2M or less.  Top 10 each side by net dollars.
 *   strong (green / red): 60%+ / 40% or less.  Otherwise mixed (yellow).
 *   days: sessions in a row on the same side of 50% (up to 5, the same Webull answer carries them).
 * The 16:00 closing auction counts as large orders, so late-day figures jump on index-rebalance days. The cut-offs are
 * judgement calls. Not tested. */

export const LARGE_ORDERS_KEY = 'large_orders_v1';
export const LO = { base: 130, movers: 20, perRun: 50, minNet: 2e6, buy: 0.55, sell: 0.45, strong: 0.6, top: 10, maxAgeMs: 75 * 60_000 } as const;

export interface LoUni { t: string; n?: string; prof?: number[]; pre?: number; rs?: number | null; stg?: string | null }
export interface LoName { at: number; d: string; i: number; o: number; mi: number; mo: number; si: number; so: number; hist: [string, number, number][] }   // hist: the sessions before, oldest first
export interface LoState { uniAt: number; uniDay: string; uni: LoUni[]; names: Record<string, LoName> }
export type LoTier = 'green' | 'yellow' | 'red';
export interface LoRow extends LoUni { dir: 'buy' | 'sell'; tier: LoTier; bought: number; sold: number; net: number; share: number; med: number; small: number; days: number; hist: [string, number][]; at: number }
export interface LoPayload { success: boolean; session: string | null; asOf: number | null; checked: number; universe: number; buy: LoRow[]; sell: LoRow[]; error?: string }

type Day = { date: string; largeIn: number; largeOut: number; mediumIn: number; mediumOut: number; smallIn: number; smallOut: number };
export function nameOf(days: Day[], at: number): LoName | null {
  const ok = days.filter(d => /^\d{8}$/.test(d.date) && d.largeIn + d.largeOut > 0).sort((a, b) => a.date.localeCompare(b.date));
  const x = ok[ok.length - 1];
  if (!x) return null;
  const r = Math.round;
  return { at, d: x.date, i: r(x.largeIn), o: r(x.largeOut), mi: r(x.mediumIn), mo: r(x.mediumOut), si: r(x.smallIn), so: r(x.smallOut), hist: ok.slice(-5, -1).map(h => [h.date, r(h.largeIn), r(h.largeOut)]) };
}

/** The names asked next: never-asked first, then the oldest answers. */
export function nextUp(uni: LoUni[], names: Record<string, LoName>, n: number): string[] {
  return uni.map(u => u.t).sort((a, b) => (names[a]?.at ?? 0) - (names[b]?.at ?? 0)).slice(0, n);
}

export function buildRows(state: LoState): LoPayload {
  const have = state.uni.flatMap(u => (state.names[u.t] ? [{ u, x: state.names[u.t] }] : []));
  const session = have.reduce((m, h) => (h.x.d > m ? h.x.d : m), '');
  // One session only, and nothing much older than the freshest answer (a name that stopped answering).
  const newest = have.reduce((m, h) => Math.max(m, h.x.d === session ? h.x.at : 0), 0);
  const live = have.filter(h => h.x.d === session && newest - h.x.at <= LO.maxAgeMs);
  const rows: LoRow[] = live.flatMap(({ u, x }) => {
    const net = x.i - x.o, share = x.i / (x.i + x.o);
    const dir = share >= LO.buy && net >= LO.minNet ? 'buy' : share <= LO.sell && net <= -LO.minNet ? 'sell' : null;
    if (!dir) return [];
    let days = 1;
    for (let k = x.hist.length - 1; k >= 0; k--) { const [, i, o] = x.hist[k]; if (dir === 'buy' ? i > o : i < o) days++; else break; }
    const tier: LoTier = dir === 'buy' ? (share >= LO.strong ? 'green' : 'yellow') : share <= 1 - LO.strong ? 'red' : 'yellow';
    return [{ ...u, dir, tier, bought: x.i, sold: x.o, net, share: Math.round(share * 1000) / 1000, med: x.mi - x.mo, small: x.si - x.so, days, hist: x.hist.map(([d, i, o]): [string, number] => [d, i - o]), at: x.at }];
  });
  const pick = (dir: 'buy' | 'sell') => rows.filter(r => r.dir === dir).sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, LO.top);
  return { success: true, session: session ? `${session.slice(0, 4)}-${session.slice(4, 6)}-${session.slice(6)}` : null, asOf: newest || null, checked: live.length, universe: state.uni.length, buy: pick('buy'), sell: pick('sell') };
}
