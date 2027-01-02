/* lib/planResult.ts — one Plan a Trade answer as the page gets it, shared by the Trading Desk (PlanTrade) and the CTT Read
 * card (ReadPlan). Each fetch costs about 860 KB of the price feed, so it runs only when asked (owner, 26 Dec 2026). */

import type { Replay } from './timeMachine';
import type { Suggestion } from './tradePlan';
import type { Swing } from './swingPlan';
import type { Call, PlanFacts, Verdict } from './planRead';
import type { DeskPlan } from './chart/deskPlan';
import type { Wall } from './planLevels';
import { isChop, vwapChop, type VwapChop } from './chart/vwapChop';
import { unpackBars } from './chart/soxRead';
import { etClock } from './chart/indicators';

export const CALL: Record<Call, string> = { 'Worth a look': 'text-[var(--up)]', Mixed: 'text-[var(--warn)]', Pass: 'text-[var(--down)]' };

export interface PlanResult {
  s: string; name: string; basis: string; live: boolean; price: number; chg: number | null;
  facts: PlanFacts & { halfDay: boolean; hadScans: boolean; earningsChecked: boolean };
  day: (Verdict & { plan: Suggestion; r: Replay; on: string; from: string; close: string; minute: number | null; closeMin: number; wall?: Wall | null }) | null; dayWhy: string;
  swing: (Verdict & { plan: Swing; until: string; wall?: Wall | null }) | null; swingWhy: string;
  log?: { on: string; bar: number; end: number };   // the day and 5-minute bar the plan starts on, for scoring Baxtor's calls
  chop?: VwapChop | null;   // today's crosses of VWAP while the market is open; null = could not be read
}

/** Today's VWAP crosses, the same count as the chart's VWAP X tag. One bars call (Webull) a press; no KV. */
async function todayChop(s: string): Promise<VwapChop | null> {
  try {
    const r = await fetch(`/api/admin/chart/bars?s=${encodeURIComponent(s)}&tf=1m`, { signal: AbortSignal.timeout(8000) }), b = unpackBars((r.ok ? await r.json() : null)?.bars);
    return b.length && etClock(b[b.length - 1].t).date === etClock(Date.now()).date ? vwapChop(b) : null;
  } catch { return null; }
}
/** A caution beside the day verdict, never part of it. `warn` = chopping around VWAP now. */
export function chopText(c: VwapChop | null): { warn: boolean; text: string } {
  if (!c) return { warn: false, text: 'It could not be read this time. Look at the chart.' };
  const n = `Crossed VWAP ${c.crosses} time${c.crosses === 1 ? '' : 's'} today`;
  if (isChop(c)) return { warn: true, text: `${n}. Your big overtrading losses came on days like this. Consider waiting.` };
  return { warn: false, text: c.crosses < 4 ? `${n}. No chop so far.` : c.holding ? `${n}, but it has held ${c.holding} for the last 30 minutes.` : `${n}, but price has moved away from it.` };
}

/** The plan, or why there is none, in words for the page. */
export async function fetchPlan(s: string, fixture: boolean): Promise<PlanResult | string> {
  if (fixture) return sample(s);
  try {
    const [r, chop] = await Promise.all([fetch(`/api/admin/chart/replay?s=${encodeURIComponent(s)}`), todayChop(s)]), j = await r.json();
    return r.ok ? { ...(j as PlanResult), chop } : j.error || 'That did not work. Try again.';
  } catch { return 'That did not work. Try again.'; }
}

export const dayLines = (d: NonNullable<PlanResult['day']>): DeskPlan => ({ kind: 'day', day: d.on, long: d.plan.long, entry: d.plan.entry, stop: d.plan.stop, target: d.plan.target });
export const swingLines = (w: NonNullable<PlanResult['swing']>): DeskPlan => ({ kind: 'swing', day: w.until, long: true, entry: w.plan.entry, stop: w.plan.stop, target: w.plan.target });

/* Made-up numbers for sample mode (?fixture=1). */
const sample = (s: string): PlanResult => ({
  s, name: 'Sample stock', basis: '2026-12-24', live: true, chop: { crosses: 6, side: 1, run: 2, holding: null, away: false }, price: 38.25, chg: 2.1,
  facts: { live: false, vol: 1.8, base: { days: 13, high: 38.1, low: 35.4, at: 'above' }, news: { text: 'Sample headline: a new supply deal with a large customer', url: null, when: '1d ago', strong: true }, scans: [{ label: 'Swing', tier: 'green' }, { label: 'VCP', tier: 'yellow' }], earnings: { date: '2099-01-12', sessions: 7 }, marketUp: false, inverse: false, buyout: false, halfDay: false, hadScans: true, earningsChecked: true },
  day: { call: 'Mixed', pros: ['Traded 1.8x its usual volume last session'], cons: ['The trend checks disagree. Splits like this made about nothing on past SOXL and SOXS days'], on: '2099-01-02', wall: { price: 38.94, names: ['Thursday’s high', '45-minute BDRD'], way: 0.43, more: 1 }, from: '10:00 AM', close: '4:00 PM', minute: null, closeMin: 960,
    plan: { long: true, entry: 38.25, stop: 37.12, target: 39.86, agree: 2, votes: [{ up: true, text: 'Above the day’s open, $37.90' }, { up: false, text: 'Below the prior close, $38.60' }, { up: true, text: 'Above its 20-day average, $36.44' }] },
    r: { days: 61, n: 10000, barsLeft: 72, target: 38, stop: 52, neither: 10, green: 44, end: { mid: 38.1, lo: 33.74, hi: 42.67 }, real: { days: 61, target: 24, stop: 31, neither: 6 }, needs: 41, got: 42.2, verdict: 'Close to break-even: the odds give no edge either way.' } }, dayWhy: '',
  swing: { call: 'Worth a look', pros: ['Uptrend: above its 21, 50 and 200-day averages', 'Passes the Swing checks'], cons: ['Reports earnings in 7 trading days, inside the trade'], until: '2099-01-15', wall: null,
    plan: { ok: true, entry: 38.25, stop: 35.9, target: 41.8, agree: 3, votes: [], odds: { n: 251, target: 33, stop: 46, neither: 21 } } }, swingWhy: '',
});
