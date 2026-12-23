/* lib/chart/optFlow.ts — the busiest option contracts of one ticker (owner, 23 Dec 2026: "something like we had with unusual whales… large
 * orders… as well"). Pure, from the chain the GEX levels already read, so it asks TradeStation for nothing more.
 * What it can't do: TradeStation's chain has totals per contract, not single trades, so this is money traded in a contract, not one order, and
 * nobody can tell from it who bought. `now` = traded since the look before (about 5 minutes). Cut-offs are mine, untested. */
import type { OptRow } from '@/lib/broker/options';

export interface FlowRow { id: string; exp: string; strike: number; call: boolean; vol: number; oi: number; usd: number; now: number | null }
export interface Flow { rows: FlowRow[]; calls: number; puts: number; prevAt: number | null }
export const FLOW = { minUsd: 100_000, minNow: 100_000, maxDelta: 0.85, top: 8 };

const price = (r: OptRow) => (r.bid != null && r.ask != null && r.ask > 0 ? (r.bid + r.ask) / 2 : r.last ?? 0);

/** `prev` = each contract's volume at the look before. Deep in-the-money contracts are left out: they stand in for the stock. */
export function optFlow(chain: { exp: string; r: OptRow }[], prev: { at: number; vol: Map<string, number> } | null): Flow {
  let calls = 0, puts = 0;
  const all: FlowRow[] = [];
  for (const { exp, r } of chain) {
    const vol = r.volume ?? 0, p = price(r);
    if (!(vol > 0 && p > 0) || Math.abs(r.delta ?? 0) > FLOW.maxDelta) continue;
    const usd = vol * p * 100, had = prev?.vol.get(r.symbol), call = r.type === 'call';
    if (call) calls += usd; else puts += usd;
    all.push({ id: r.symbol, exp, strike: r.strike, call, vol, oi: r.oi ?? 0, usd: Math.round(usd), now: had == null || vol < had ? null : Math.round((vol - had) * p * 100) });
  }
  // The busiest right now first, then the day's biggest.
  const hot = all.filter(x => (x.now ?? 0) >= FLOW.minNow).sort((a, b) => b.now! - a.now!).slice(0, FLOW.top / 2);
  const day = all.filter(x => x.usd >= FLOW.minUsd && !hot.includes(x)).sort((a, b) => b.usd - a.usd).slice(0, FLOW.top - hot.length);
  return { rows: [...hot, ...day], calls: Math.round(calls), puts: Math.round(puts), prevAt: prev?.at ?? null };
}
