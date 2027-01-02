/* lib/voice/findCalls.ts — one call on one stock, and a run of them over today's names for the Trading Desk's Baxtor Recommendations (owner, 2 Jan 2027).
 * The list and his spoken answer come from this same function, so they cannot disagree. Runs only when asked. */
import type { PlanResult } from '../planResult';
import type { PlatRec } from '../platLog';
import type { DeskLive } from '../deskLive';
import { callRec } from './calls';
import { barsOf, leanOf, readChart } from './chartRead';

type Bars = ReturnType<typeof barsOf>;
export function takeOf(p: PlanResult, five: Bars, daily: Bars, now: number) {
  const c5 = readChart('5m', five, daily, now), cD = readChart('D', daily, daily, now), dayTrade = leanOf(p, 'day', c5), swingTrade = leanOf(p, 'swing', cD);
  return { c5, cD, dayTrade, swingTrade, rec: callRec(p, dayTrade, swingTrade, now) };
}
export const FIND_MAX = 8;
/** Who gets looked at: the Desk's own ideas, then the biggest gaps that have a reason, then Favorites. Eight at most, once each. */
export function namesToCheck(d: Pick<DeskLive, 'day' | 'swing' | 'gappers'> | null, favorites: string[] = []): string[] {
  const gaps = [...(d?.gappers?.up ?? []), ...(d?.gappers?.down ?? [])].filter(g => g.why).sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, 3);
  return [...new Set([...(d?.day ?? []).map(i => i.t), ...(d?.swing ?? []).map(i => i.t), ...gaps.map(g => g.t), ...favorites])].slice(0, FIND_MAX);
}
export interface FindDeps { plan: (s: string) => Promise<PlanResult | string>; bars: (s: string, tf: '5m' | 'D') => Promise<unknown>; add: (r: PlatRec) => Promise<unknown> }
/** Two at a time: each one is a full plan. Every call is kept, passes too, so the score cannot flatter him. */
export async function findCalls(names: string[], d: FindDeps, onStep: (done: number) => void = () => undefined) {
  const todo = [...names], out = { checked: 0, failed: [] as string[], recs: [] as PlatRec[] };
  const worker = async () => {
    for (let s = todo.shift(); s; s = todo.shift()) {
      try {
        const t = s, [p, five, day] = await Promise.all([d.plan(t), d.bars(t, '5m').catch(() => null), d.bars(t, 'D').catch(() => null)]);
        if (typeof p === 'string') throw new Error(p);
        const { rec } = takeOf(p, barsOf(five), barsOf(day), Date.now());
        if (rec) { await d.add(rec); out.recs.push(rec); }
      } catch { out.failed.push(s); }
      onStep(++out.checked);
    }
  };
  await Promise.all([worker(), worker()]);
  return out;
}
