/* lib/chart/brokerBus.ts — the paper account's open orders and positions, shared from the Trade panel
   (components/chart/TradePanel, which polls /api/admin/broker) to every chart pane, which draws them as
   price lines like TradingView (owner, 1 Dec 2026: "it should show on the chart even if pending"). */

export type BusOrder = { id: string; symbol: string; side: string; qty: number | null; filled: number | null; type: string; limit: number | null; stop: number | null; status: string };
export type BusPos = { symbol: string; qty: number | null; avg: number | null; pl: number | null; plPct: number | null };
export type BrokerState = { orders: BusOrder[]; positions: BusPos[] };

let state: BrokerState = { orders: [], positions: [] };
const subs = new Set<(s: BrokerState) => void>();

export function publishBroker(next: BrokerState): void {
  state = next;
  for (const f of subs) f(state);
}
export function subscribeBroker(fn: (s: BrokerState) => void): () => void {
  subs.add(fn);
  fn(state);
  return () => { subs.delete(fn); };
}
