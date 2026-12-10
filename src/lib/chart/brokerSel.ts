/* lib/chart/brokerSel.ts — which broker the chart on screen trades (owner, 10 Dec 2026: "one tab will be TradeStation and the other
 * Webull so I can trade two brokers at the same time"). Each chart tab keeps its own (CttChart's ChartTab.broker); the phone keeps
 * one in this browser. Every broker call from the page goes through `bq`, which adds ?b=wb for Webull. TradeStation is the
 * default and its URLs are unchanged. */

export type BrokerId = 'ts' | 'wb';
export const BROKER_NAME: Record<BrokerId, string> = { ts: 'TradeStation', wb: 'Webull' };
export const isBroker = (v: unknown): v is BrokerId => v === 'ts' || v === 'wb';

/** A chart tab's setting: one broker, or 'both' (owner, 10 Dec 2026: "excute orders at the same time for both account if the QTY is
 *  set"). In 'both' the panel, ticket and chart lines are TradeStation's (cur = 'ts') and the hotkeys ⇧B ⇧S ⇧F ⇧P ⇧T go to both. */
export type TabBroker = BrokerId | 'both';
export const isTabBroker = (v: unknown): v is TabBroker => isBroker(v) || v === 'both';

let cur: BrokerId = 'ts', both = false;
const subs = new Set<() => void>();
export const getBroker = (): BrokerId => cur;
export const getBoth = (): boolean => both;
/** The brokers a hotkey goes to: both in 'both', else the one on screen. */
export const hotTargets = (): BrokerId[] => (both ? ['ts', 'wb'] : [cur]);
export function setBroker(b: BrokerId): void { if (b === cur && !both) return; cur = b; both = false; subs.forEach(f => f()); }
export function setTabBroker(b: TabBroker): void {
  const nb: BrokerId = b === 'wb' ? 'wb' : 'ts', nboth = b === 'both';
  if (nb === cur && nboth === both) return;
  cur = nb; both = nboth; subs.forEach(f => f());
}
/** For useSyncExternalStore: the tab's setting as one value. */
export const getTabBroker = (): TabBroker => (both ? 'both' : cur);
export const serverTabBroker = (): TabBroker => 'ts';
export const subscribeBroker = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
/** For useSyncExternalStore on the server render. */
export const serverBroker = (): BrokerId => 'ts';

/** A broker URL for `b` (default: the one on screen). */
export function bq(url: string, b: BrokerId = cur): string {
  return b === 'wb' ? `${url}${url.includes('?') ? '&' : '?'}b=wb` : url;
}
