/* lib/chart/brokerSel.ts — which broker the chart on screen trades (owner, 10 Dec 2026: "one tab will be TradeStation and the other
 * Webull so I can trade two brokers at the same time"). Each chart tab keeps its own (CttChart's ChartTab.broker); the phone keeps
 * one in this browser. Every broker call from the page goes through `bq`, which adds ?b=wb for Webull. TradeStation is the
 * default and its URLs are unchanged. */

export type BrokerId = 'ts' | 'wb';
export const BROKER_NAME: Record<BrokerId, string> = { ts: 'TradeStation', wb: 'Webull' };
export const isBroker = (v: unknown): v is BrokerId => v === 'ts' || v === 'wb';

let cur: BrokerId = 'ts';
const subs = new Set<() => void>();
export const getBroker = (): BrokerId => cur;
export function setBroker(b: BrokerId): void { if (b === cur) return; cur = b; subs.forEach(f => f()); }
export const subscribeBroker = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** For useSyncExternalStore on the server render. */
export const serverBroker = (): BrokerId => 'ts';

/** A broker URL for `b` (default: the one on screen). */
export function bq(url: string, b: BrokerId = cur): string {
  return b === 'wb' ? `${url}${url.includes('?') ? '&' : '?'}b=wb` : url;
}
