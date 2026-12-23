/* lib/chart/control.ts — are buyers or sellers in control of this stock (owner, 23 Dec 2026: "I need to know if buying or selling is in
 * control", on the Control tab). From the STOCK's own trades, not the options: Webull's money flow, dollars bought against dollars sold today,
 * all order sizes. Webull decides which side a trade was on; every trade has both a buyer and a seller, so this is who was in a hurry.
 * 55%+ bought = buyers, 45% or less = sellers, between = even. Cut-offs are mine, untested. Pure. */
export interface FlowDay { date: string; in: number; out: number; bigIn: number; bigOut: number }
export interface FlowRead extends FlowDay { at: number }
export type Side = 'buyers' | 'sellers' | 'even';
export interface Control { side: Side; share: number; bought: number; sold: number }
export const CONTROL = { buy: 0.55, sell: 0.45, winMs: 10 * 60_000, minMs: 4 * 60_000, keepMs: 30 * 60_000, minUsd: 50_000 };

export function control(bought: number, sold: number): Control | null {
  const all = bought + sold;
  if (!(all >= CONTROL.minUsd) || bought < 0 || sold < 0) return null;
  const share = bought / all;
  return { side: share >= CONTROL.buy ? 'buyers' : share <= CONTROL.sell ? 'sellers' : 'even', share, bought, sold };
}

/** Add a read, dropping old ones and any from another session. */
export function addRead(list: FlowRead[], r: FlowRead): FlowRead[] {
  return [...list.filter(x => x.date === r.date && x.at < r.at && r.at - x.at <= CONTROL.keepMs), r];
}

/** What traded over about the last 10 minutes: the newest read less the one closest to 10 minutes before it. Null until 4 minutes are held. */
export function recent(list: FlowRead[]): (Control & { min: number }) | null {
  const now = list[list.length - 1];
  if (!now) return null;
  const old = list.filter(x => now.at - x.at >= CONTROL.minMs && now.at - x.at <= CONTROL.winMs * 1.5)
    .sort((a, b) => Math.abs(now.at - a.at - CONTROL.winMs) - Math.abs(now.at - b.at - CONTROL.winMs))[0];
  const c = old && control(now.in - old.in, now.out - old.out);
  return c ? { ...c, min: Math.round((now.at - old.at) / 60_000) } : null;
}
