/* lib/voice/calls.ts — Baxtor's own calls, kept so they can be scored (owner, 2 Jan 2027: "Scores his own calls"). Pure.
 *
 * The same rules and scoring as Plan a Trade (lib/platLog), fixed before the first record. The difference is what is scored: what Baxtor said, which can be a
 * pass where the plan said Worth a look, because he also reads the chart. His long and short calls are kept as 'Worth a look', his passes as 'Pass'. First call
 * on a stock each day only, so asking twice cannot pile one stock up. */
import type { PlanResult } from '../planResult';
import type { Call } from '../planRead';
import { NEED, NEED_EACH, type Exit, type Leg, type PlatRec, type Row, type tally } from '../platLog';

export const CALLS_KEY = 'baxtor_calls_v1';
interface Took { lean: string; mainReasonAgainst?: string }
const against = (t: Took) => (t.mainReasonAgainst ? { no: t.mainReasonAgainst.slice(0, 160) } : {});
/** null: nothing with a price to score. */
export function callRec(p: PlanResult, day: Took, swing: Took, now: number): PlatRec | null {
  const w = p.log;
  if (!w) return null;
  const c = (t: Took): Call => (t.lean === 'pass' ? 'Pass' : 'Worth a look'), rec: PlatRec = { s: p.s, at: now, live: p.live, bar: w.bar, end: w.end };
  if (p.live && p.day) rec.day = { c: c(day), long: p.day.plan.long, e: p.day.plan.entry, st: p.day.plan.stop, tg: p.day.plan.target, on: w.on, until: w.on, pT: p.day.r.target, pS: p.day.r.stop, ...against(day) };
  if (p.swing) rec.swing = { c: c(swing), long: true, e: p.swing.plan.entry, st: p.swing.plan.stop, tg: p.swing.plan.target, on: w.on, until: p.swing.until, pT: p.swing.plan.odds.target, pS: p.swing.plan.odds.stop, ...against(swing) };
  return rec.day || rec.swing ? rec : null;
}
/** A record from the page, rebuilt field by field. null: something is off. `today` and `next`: the only days a call can be for. */
export function readCall(v: unknown, now: number, days: string[]): PlatRec | null {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, int = (x: unknown) => Number.isInteger(x) && (x as number) >= 0 && (x as number) <= 78;
  if (typeof o.s !== 'string' || !/^[A-Z][A-Z0-9.\-]{0,9}$/.test(o.s) || typeof o.live !== 'boolean' || !int(o.bar) || !int(o.end)) return null;
  const leg = (x: unknown): Leg | null | undefined => {
    if (x === undefined) return undefined;
    const l = (x && typeof x === 'object' ? x : {}) as Record<string, unknown>, n = [l.e, l.st, l.tg, l.pT, l.pS];
    if (!n.every(y => typeof y === 'number' && Number.isFinite(y) && y >= 0) || (l.c !== 'Pass' && l.c !== 'Worth a look') || typeof l.long !== 'boolean') return null;
    const [e, st, tg, pT, pS] = n as number[], on = String(l.on), until = String(l.until);
    if (!(e > 0) || (l.long ? !(st < e && e < tg) : !(tg < e && e < st)) || !days.includes(on) || !/^\d{4}-\d\d-\d\d$/.test(until) || until < on || Date.parse(until) - Date.parse(on) > 30 * 86400_000) return null;
    return { c: l.c, long: l.long, e, st, tg, on, until, pT, pS, ...(typeof l.no === 'string' && l.no.trim() ? { no: l.no.slice(0, 160) } : {}) };
  };
  const day = leg(o.day), swing = leg(o.swing);
  if (day === null || swing === null || (!day && !swing)) return null;
  return { s: o.s, at: now, live: o.live, bar: o.bar as number, end: o.end as number, ...(day ? { day } : {}), ...(swing ? { swing } : {}) };
}

/** His long and short calls, newest first: the Recommendations list. Passes are only counted in the score. */
export interface CallLine { s: string; kind: 'day' | 'swing'; on: string; long: boolean; e: number; st: number; tg: number; x?: Exit; p?: number; no?: string }
export const callList = (recs: PlatRec[], keep = 20): CallLine[] => [...recs].sort((a, b) => b.at - a.at).flatMap(r => (['day', 'swing'] as const).flatMap(kind => { const l = r[kind]; return l?.c === 'Worth a look' ? [{ s: r.s, kind, on: l.on, long: l.long, e: l.e, st: l.st, tg: l.tg, x: l.x, p: l.p, no: l.no }] : []; })).slice(0, keep);

export interface CallScore { calls?: CallLine[]; day: ReturnType<typeof tally>; swing: ReturnType<typeof tally>; recent: PlatRec[]; left: number }
const END: Record<Exit, string> = { target: 'hit target', stop: 'hit stop', close: 'ran out of time', void: 'not counted' }, two = (n: number) => Math.round(n * 100) / 100;
/** The score in words Baxtor can say. Too few finished calls are never summed up as good or bad. */
export function scoreWords(x: CallScore) {
  const side = (t: CallScore['day']) => {
    const [yes, , no] = t.rows, part = (r: Row) => (r.n ? { finished: r.n, hitTargetPct: r.target, hitStopPct: r.stop, averagePct: two(r.avg) } : { finished: 0 });
    const few = t.done < NEED || yes.n < NEED_EACH || no.n < NEED_EACH, gap = two(yes.avg - no.avg);
    return { longAndShortCalls: part(yes), passes: part(no), stillRunning: t.waiting, verdict: few ? `Too few to judge: ${t.done} finished, and it needs about ${NEED} with at least ${NEED_EACH} of each` : gap > 0 ? `The calls beat the passes by ${gap}% a trade so far` : `The calls did no better than the passes so far (${gap}% a trade)` };
  };
  return { dayTrades: side(x.day), swingTrades: side(x.swing), latest: x.recent.slice(0, 6).map(r => { const l = (r.swing && !r.day ? r.swing : r.day)!; return { ticker: r.s, date: l.on, kind: r.day ? 'day trade' : 'swing', said: l.c === 'Pass' ? 'pass' : l.long ? 'long' : 'short', result: l.x ? END[l.x] : 'still running', ...(l.x && l.x !== 'void' ? { pct: l.p } : {}) }; }), how: 'The first call on a stock each day. Before costs. A pass is scored as if it had been taken, for comparison' };
}
