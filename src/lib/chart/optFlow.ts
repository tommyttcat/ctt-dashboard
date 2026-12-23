/* lib/chart/optFlow.ts — the busiest option contracts of one ticker (owner, 23 Dec 2026: "something like we had with unusual whales… large
 * orders… as well"). Pure, from the chain the GEX levels already read, so it asks TradeStation for nothing more.
 * What it can't do: TradeStation's chain has totals per contract, not single trades, so this is money traded in a contract, not one order, and
 * nobody can tell from it who bought. `now` = traded since the look before (about 5 minutes). Cut-offs are mine, untested. */
import type { OptRow } from '@/lib/broker/options';

export interface FlowRow { id: string; exp: string; strike: number; call: boolean; vol: number; oi: number; usd: number; now: number | null }
export interface Flow { rows: FlowRow[]; calls: number; puts: number; prevAt: number | null }
export const FLOW = { minUsd: 100_000, minNow: 100_000, maxDelta: 0.85, top: 6, keep: 60 };

const price = (r: OptRow) => (r.bid != null && r.ask != null && r.ask > 0 ? (r.bid + r.ask) / 2 : r.last ?? 0);

/** The day's biggest contracts, up to `keep`. Deep in-the-money ones are left out: they stand in for the stock. */
export function optFlow(chain: { exp: string; r: OptRow }[]): Flow {
  let calls = 0, puts = 0;
  const all: FlowRow[] = [];
  for (const { exp, r } of chain) {
    const vol = r.volume ?? 0, p = price(r);
    if (!(vol > 0 && p > 0) || Math.abs(r.delta ?? 0) > FLOW.maxDelta) continue;
    const usd = vol * p * 100, call = r.type === 'call';
    if (call) calls += usd; else puts += usd;
    all.push({ id: r.symbol, exp, strike: r.strike, call, vol, oi: r.oi ?? 0, usd: Math.round(usd), now: null });
  }
  return { rows: all.sort((a, b) => b.usd - a.usd).slice(0, FLOW.keep), calls: Math.round(calls), puts: Math.round(puts), prevAt: null };
}

/** `now` for each row, from the look before. The browser holds that look (lib/chart/gexFeed): a server's memory is lost at every restart.
 *  A contract that was not in it, or whose volume started over, stays unknown. */
export function sinceLast(f: Flow, prev: { at: number; flow: Flow } | null): Flow {
  if (!prev) return f;
  const had = new Map(prev.flow.rows.map(r => [r.id, r.vol]));
  const now = (r: FlowRow) => { const v = had.get(r.id); return v == null || r.vol < v ? null : Math.round(((r.vol - v) * r.usd) / r.vol); };
  return { ...f, prevAt: prev.at, rows: f.rows.map(r => ({ ...r, now: now(r) })) };
}

/** What the calls list or the puts list shows: the busiest right now first, then the day's biggest. */
export function shown(f: Flow, call: boolean): FlowRow[] {
  const mine = f.rows.filter(x => x.call === call);
  const hot = mine.filter(x => (x.now ?? 0) >= FLOW.minNow).sort((a, b) => b.now! - a.now!).slice(0, FLOW.top / 2);
  const day = mine.filter(x => x.usd >= FLOW.minUsd && !hot.includes(x)).sort((a, b) => b.usd - a.usd).slice(0, FLOW.top - hot.length);
  return [...hot, ...day];
}
