/* lib/fundPairs.ts — funds that bet opposite ways on the same thing (owner, 28 Dec 2026: "PLAT wants me to short both SOXL
 * and SOXS"). Both lose value in chop, so each can sit under its own 20-day average on the same day; read apart, both came
 * out short. Each pair now shares one read, taken on the up fund's prices and flipped for the down fund. */

/** [up fund, down fund]. */
const PAIRS: [string, string][] = [
  ['SOXL', 'SOXS'], ['TQQQ', 'SQQQ'], ['QLD', 'QID'], ['QQQ', 'PSQ'], ['SPXL', 'SPXS'], ['UPRO', 'SPXU'], ['SSO', 'SDS'], ['SPY', 'SH'],
  ['TNA', 'TZA'], ['UWM', 'TWM'], ['URTY', 'SRTY'], ['IWM', 'RWM'], ['UDOW', 'SDOW'], ['DDM', 'DXD'], ['DIA', 'DOG'], ['TECL', 'TECS'],
  ['FAS', 'FAZ'], ['LABU', 'LABD'], ['ERX', 'ERY'], ['GUSH', 'DRIP'], ['DRN', 'DRV'], ['YINN', 'YANG'], ['NUGT', 'DUST'], ['JNUG', 'JDST'],
  ['BOIL', 'KOLD'], ['UCO', 'SCO'], ['AGQ', 'ZSL'], ['UGL', 'GLL'], ['TMF', 'TMV'], ['UBT', 'TBT'], ['TSLL', 'TSLQ'], ['BITX', 'SBIT'],
];
const UP = new Map(PAIRS.map(([u, d]) => [d, u])), HAS_DOWN = new Set(PAIRS.map(p => p[0]));

/** The fund whose prices decide the side, or null for an ordinary ticker. */
export function pairOf(s: string): { lead: string; flip: boolean } | null {
  const u = UP.get(s);
  return u ? { lead: u, flip: true } : HAS_DOWN.has(s) ? { lead: s, flip: false } : null;
}

export interface Lead { name: string; flip: boolean; price: number; open: number; prevClose: number; avg: number }

/** Both funds must build this from the same numbers, so it uses only the up fund's quote and daily bars. `basis`: the
 *  session the price belongs to. Null when anything is missing or a split sits between: better no side than a guess. */
export function leadOf(pair: { lead: string; flip: boolean }, q: { price?: number; open?: number; previousClose?: number } | undefined,
  daily: { date: string; open: number; close: number }[], basis: string, live: boolean): Lead | null {
  const past = daily.filter(b => b.date < basis && b.close > 0).sort((a, b) => a.date.localeCompare(b.date)).slice(-20);
  const last = past[past.length - 1]?.close, prevClose = q?.previousClose || last;
  const open = live ? q?.open : daily.find(b => b.date === basis)?.open || q?.open;
  if (!q?.price || !open || !prevClose || past.length < 20 || Math.abs(prevClose / last - 1) > 0.35) return null;
  return { name: pair.lead, flip: pair.flip, price: q.price, open, prevClose, avg: past.reduce((a, b) => a + b.close, 0) / 20 };
}
