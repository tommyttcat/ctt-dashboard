/* lib/chart/deskPlan.ts — the Trading Desk's day-trade plan on the chart (owner, 26 Dec 2026: "how do we add these into the
 * chart?"). Entry, stop and target per ticker, kept in this browser until the day it is for is over. Lines only: no order. */

import { etDateString } from '../marketCalendar';

export interface DeskPlan { kind?: 'day' | 'swing'; day: string; long: boolean; entry: number; stop: number; target: number }   // day: the last session it is for (ET)
const KEY = 'ctt_desk_plans', EVT = 'ctt-desk-plan';

const good = (p: unknown): p is DeskPlan => {
  const x = p as DeskPlan | null;
  return !!x && typeof x === 'object' && /^\d{4}-\d{2}-\d{2}$/.test(x.day) && typeof x.long === 'boolean' && [x.entry, x.stop, x.target].every(n => Number.isFinite(n) && n > 0);
};
/** Plans still good today; past and broken ones drop out. */
export function livePlans(raw: string | null, today: string): Record<string, DeskPlan> {
  try {
    const all = JSON.parse(raw || '{}') as Record<string, unknown>;
    return Object.fromEntries(Object.entries(all && typeof all === 'object' ? all : {}).filter((x): x is [string, DeskPlan] => good(x[1]) && x[1].day >= today));
  } catch { return {}; }
}

const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
export function setDeskPlan(sym: string, p: DeskPlan | null) {
  const all = livePlans(read(), etDateString());
  if (p) all[sym] = p; else delete all[sym];
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage full or blocked */ }
  window.dispatchEvent(new Event(EVT));
}

/* For useSyncExternalStore: the plan as text, so an unchanged plan is the same value. */
export const planText = (sym: string): string => { const p = livePlans(read(), etDateString())[sym]; return p ? JSON.stringify(p) : ''; };
export const noPlan = () => '';
export function subscribePlans(cb: () => void) {
  const other = (e: StorageEvent) => { if (e.key === KEY) cb(); };   // another TapeDeck window
  window.addEventListener(EVT, cb); window.addEventListener('storage', other);
  return () => { window.removeEventListener(EVT, cb); window.removeEventListener('storage', other); };
}
