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

/* Webull orders were slow (owner, 14 Dec 2026: "orders are slow compared to TS"). Webull allows 2 position / open-order reads
   per 2 s, and the panel's own reads right after a fill used them up, so the next order's position check got 429 and waited
   0.7 + 1.4 + 2.1 s (one was refused outright at 07:42 ET that day). Every Webull call from the page goes through here:
   - an order (any non-GET) goes at once, and marks Webull busy until it answers;
   - a read waits while an order is in flight, and keeps 2 s after the last read, so one slot is always left for an order;
   - reads of the same URL asked for while one is waiting share its answer.
   - `priority` (the read just before an order: ⇧P, the phone's buttons, a trailing step) skips the 2 s spacing — it waits only for
     an order already in flight (owner, 14 Dec 2026: "still slow": ⇧P in Both mode sat up to 2 s in this queue before sending);
   - an order counts as a read when it answers (its server side read the account), so the panel's next read waits 2 s after it.
   TradeStation calls pass straight through. One browser tab only (other tabs keep their own). */
const isWbUrl = (u: string) => /[?&]b=wb(?:&|$)/.test(u);
let wbBusy = 0, wbReadAt = 0;
const wbWaiting = new Map<string, Promise<Response>>();
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
export function brokerFetch(url: string, init?: RequestInit, priority = false): Promise<Response> {
  if (!isWbUrl(url)) return fetch(url, init);
  if ((init?.method ?? 'GET').toUpperCase() !== 'GET') {
    wbBusy++;
    return fetch(url, init).finally(() => { wbBusy--; wbReadAt = Date.now(); });
  }
  if (priority) {
    return (async () => {
      while (wbBusy) await pause(150);
      wbReadAt = Date.now();
      return fetch(url, init);
    })();
  }
  const had = wbWaiting.get(url);
  if (had) return had.then(r => r.clone());
  const p = (async () => {
    await null;   // listed in wbWaiting before anything below runs, so the entry is always removed when the read goes out
    for (;;) {
      const wait = wbBusy ? 200 : wbReadAt + 2000 - Date.now();
      if (wait <= 0) break;
      await pause(wait);
    }
    wbReadAt = Date.now();
    wbWaiting.delete(url);
    return fetch(url, init);
  })();
  wbWaiting.set(url, p);
  return p.then(r => r.clone());
}

/** One read of a broker account for a hotkey (⇧P, ⇧T, a dragged stop in Both mode). Webull answers 429 when its 2-reads-per-2-s
 *  window is used up (another TapeDeck tab, the trailer, the panel), and that answer used to read as "no position", so the Webull
 *  leg was skipped without a word (owner, 15 Dec 2026: "TS stop moved but WB didn't", 11:51:50 ET). A failed read is tried again
 *  after 0.7 s and 1.4 s; null only when all three fail, and callers then say the account couldn't be read. Webull: ?fast=1 —
 *  positions and orders only, no balances, from a read made in the last 2.5 s when there is one (22 Dec 2026, slow stops). */
export async function readAccount<T = Record<string, unknown>>(b: BrokerId, priority = true): Promise<T | null> {
  for (let i = 0; i < 3; i++) {
    if (i) await pause(700 * i);
    const j = await brokerFetch(bq(b === 'wb' ? '/api/admin/broker?fast=1' : '/api/admin/broker', b), { cache: 'no-store' }, priority).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (j && (j as { account?: unknown }).account) return j as T;
  }
  return null;
}
