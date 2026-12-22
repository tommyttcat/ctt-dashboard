/* lib/chart/brokerBus.ts — the paper account's open orders and positions, shared from the Trade panel
   (components/chart/TradePanel, which polls /api/admin/broker) to every chart pane, which draws them as
   price lines like TradingView (owner, 1 Dec 2026: "it should show on the chart even if pending"). */

export type BusOrder = { id: string; symbol: string; side: string; qty: number | null; filled: number | null; type: string; limit: number | null; stop: number | null; status: string };
export type BusPos = { symbol: string; qty: number | null; avg: number | null; pl: number | null; plPct: number | null };
export type BrokerState = { orders: BusOrder[]; positions: BusPos[] };

/* Each held stock's open profit as the broker streams it, for the position tag on the chart. */
export type LivePl = { pl: number; at: number };
const pls = new Map<string, LivePl>();
const plSubs = new Set<() => void>();
export const publishPl = (symbol: string, pl: number) => { pls.set(symbol, { pl, at: Date.now() }); plSubs.forEach(f => f()); };
export const getPl = (symbol: string): number | null => { const x = pls.get(symbol); return x && Date.now() - x.at < 6000 ? x.pl : null; };
export const subscribePl = (f: () => void) => { plSubs.add(f); return () => { plSubs.delete(f); }; };
/** A Ctrl-1 / Ctrl-2 flip: the other account's streamed P&L must not linger on the chart's position tag (owner, 14 Dec 2026). */
export const clearPl = () => { pls.clear(); plSubs.forEach(f => f()); };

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

/* Each account's day: P&L since yesterday's close and buys filled today (TradeStation only; Webull keeps no list we read),
   from the Trade panel's reads, for the active chart's "Day" line (owner, 21 Dec 2026). */
export type DayStat = { pl: number | null; buys: number | null; at: number };
const days = new Map<'ts' | 'wb', DayStat>();
const daySubs = new Set<() => void>();
let daySnap: Partial<Record<'ts' | 'wb', DayStat>> = {};
export const publishDay = (b: 'ts' | 'wb', d: { pl: number | null; buys: number | null }) => {
  days.set(b, { ...d, at: Date.now() }); daySnap = Object.fromEntries(days); daySubs.forEach(f => f());
};
export const getDays = () => daySnap;
export const subscribeDay = (f: () => void) => { daySubs.add(f); return () => { daySubs.delete(f); }; };

/* Which account the Trade panel is on ("TradeStation LIVE ··6696"), for the phone's chart Buy / Sell / Stop confirm sheet. */
let acct = '';
export const publishAcct = (s: string) => { acct = s; };
export const getAcct = () => acct;
