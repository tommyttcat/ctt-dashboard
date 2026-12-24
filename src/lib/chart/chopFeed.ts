/* lib/chart/chopFeed.ts — which reversing (blue) watchlist tickers are only chopping around VWAP (owner, 24 Dec 2026: "showing reversal for
 * SOXL however its been doing VWAP chop"). Same count as the chart's VWAP X tag (lib/chart/vwapChop): 4+ crosses today and not 30 minutes on
 * one side. An open chart hands its count in for free; any other blue ticker's 1-minute bars are asked for once every 5 minutes, 3
 * tickers a minute at most (of Webull's 60; no KV, admin page only), favorites first. Not known yet → the row stays blue. */
import { etClock, type Bar } from './indicators';
import { VWAP_CHOP_AT, vwapChop, type VwapChop } from './vwapChop';

export const CHOP_EVERY = 5 * 60_000, CHOP_MAX = 3;
type Note = { at: number; chop: boolean };
const notes = new Map<string, Note>(), asked = new Map<string, number>(), subs = new Set<() => void>();
let version = 0;
export const chopVersion = () => version;
export const subscribeChop = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export const isChop = (c: VwapChop) => c.crosses >= VWAP_CHOP_AT && !c.holding;
/** `at` = the newest bar behind the count; an older one than already held is ignored. */
export function noteChop(sym: string, c: VwapChop | null, at: number) {
  const had = notes.get(sym);
  if (!c || (had && had.at > at)) return;
  const chop = isChop(c);
  notes.set(sym, { at, chop });
  if (!had || had.chop !== chop) { version++; subs.forEach(f => f()); }
}
/** Chopping today, as far as is known; yesterday's count never carries over. */
export function chopKnown(sym: string, now = Date.now()): boolean {
  const n = notes.get(sym), day = (ms: number) => etClock(Math.floor(ms / 60_000) * 60_000).date;
  return !!n && day(n.at) === day(now);
}
export const chopping = (sym: string, now = Date.now()): boolean => chopKnown(sym, now) && notes.get(sym)!.chop;
/** Which of the blue tickers to ask for now: no count from the last 5 minutes, and not asked for in that time; 3 at a time, so a long list takes turns. */
export function chopDue(syms: string[], now = Date.now()): string[] {
  return syms.filter(s => now - (notes.get(s)?.at ?? 0) >= CHOP_EVERY + 60_000 && now - (asked.get(s) ?? 0) >= CHOP_EVERY).slice(0, CHOP_MAX);
}
export async function askChop(syms: string[]) {
  for (const s of chopDue(syms)) {   // one after another: Webull's allowance is shared with the charts
    asked.set(s, Date.now());
    const j = await fetch(`/api/admin/chart/bars?s=${encodeURIComponent(s)}&tf=1m`).then(r => (r.ok ? r.json() : null)).catch(() => null) as { bars?: number[][] } | null;
    const bars: Bar[] = (j?.bars ?? []).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v }));
    if (bars.length) noteChop(s, vwapChop(bars), bars[bars.length - 1].t);
  }
}
