/* lib/deskLog.ts — the Trading Desk keeps score of its own picks (owner, 29 Dec 2026). Pure; api/desk/log does the reading and writing.
 *
 * RULES, fixed before the first record
 *   - The list is saved at set times, whether or not anyone is looking: premarket 9:25 ET, day trades 11:00, swings 15:50.
 *   - Premarket picks: in at the 9:30 open. Day trades: in at the open of the first 5-minute bar after the save. Both out at the close.
 *   - Swings: in at the next open, out at the close of the 10th session. A name still running is not logged again.
 *   - QQQ over the same window is the comparison. Before costs, no stops: this scores the choice of stock, not the trade management.
 *   - A record that cannot be priced stays open and is tried again; after 5 sessions past its end it is void. */
import type { Desk } from './desk';

export const DESK_LOG_KEY = 'desk_log_v1', DESK_RECAP_KEY = 'desk_recap_v1';
export type Kind = 'pre' | 'day' | 'swing';
export const KIND_NAME: Record<Kind, string> = { pre: 'Premarket', day: 'Day trades', swing: 'Swings' };
export const SLOTS = { pre: 565, day: 660, swing: 950, score: 995 } as const;
export type Slot = keyof typeof SLOTS;
export interface PickRec { t: string; k: Kind; on: string; at: number; p: number; until: string; r?: number; q?: number; v?: true }
export interface Tally { k: Kind; n: number; up: number; avg: number; qqq: number; open: number }
export interface Recap { on: string; rows: { t: string; k: Kind; from: string; r: number; q: number }[]; totals: Tally[] }

/** The slot a run at `min` (ET minutes) belongs to: up to 10 minutes late, never early. */
export const slotAt = (min: number, close = 960): Slot | null =>
  (Object.entries(SLOTS) as [Slot, number][]).find(([s, m]) => min >= m && min < m + 10 && (s === 'score' || m < close))?.[0] ?? null;
export const recKey = (r: PickRec) => `${r.on}|${r.k}|${r.t}`;

/** New records from the list on screen. `until`: the swing's 10th session. */
export function picksOf(d: Pick<Desk, 'day' | 'swing'>, k: Kind, on: string, at: number, until: string, all: Record<string, PickRec>): PickRec[] {
  const running = new Set(Object.values(all).filter(r => r.k === 'swing' && r.r == null && !r.v).map(r => r.t));
  return (k === 'swing' ? d.swing : d.day).filter(i => i.price != null && !(k === 'swing' && running.has(i.t)))
    .map(i => ({ t: i.t, k, on, at, p: i.price!, until: k === 'swing' ? until : on }));
}
interface B { t: number; o: number; c: number }
const pct = (a: number, b: number) => Math.round((b / a - 1) * 10000) / 100;
/** One session's 5-minute regular-hours bars, stamped at their start. */
export function intradayMove(bars: B[], after: number): number | null {
  const x = bars.filter(b => b.t >= after);
  return x.length >= 6 && x[0].o > 0 ? pct(x[0].o, x[x.length - 1].c) : null;
}
/** Daily bars dated YYYY-MM-DD, oldest first: next open to the close of `until`. */
export function swingMove(bars: { d: string; o: number; c: number }[], on: string, until: string): number | null {
  const x = bars.filter(b => b.d > on && b.d <= until);
  return x.length && x[x.length - 1].d === until && x[0].o > 0 ? pct(x[0].o, x[x.length - 1].c) : null;
}
/** `just`: keys scored in this run; a swing whose last bar came in a day late still shows. */
export function recapOf(all: Record<string, PickRec>, on: string, just: string[] = []): Recap {
  const recs = Object.values(all), avg = (a: number[]) => (a.length ? Math.round((a.reduce((x, y) => x + y, 0) / a.length) * 100) / 100 : 0);
  return {
    on, rows: recs.filter(r => (r.until === on || just.includes(recKey(r))) && r.r != null && r.q != null).map(r => ({ t: r.t, k: r.k, from: r.on, r: r.r!, q: r.q! })).sort((a, b) => b.r - a.r),
    totals: (['pre', 'day', 'swing'] as Kind[]).map(k => { const m = recs.filter(r => r.k === k), done = m.filter(r => r.r != null && r.q != null); return { k, n: done.length, up: done.filter(r => r.r! > 0).length, avg: avg(done.map(r => r.r!)), qqq: avg(done.map(r => r.q!)), open: m.filter(r => r.r == null && !r.v).length }; }),
  };
}
export const NEED = 50;
/** What the count supports so far, in plain words. */
export function verdictOf(t: Tally): string {
  if (t.n < NEED) return `${t.n} of ${NEED} needed to judge`;
  return t.avg > t.qqq && t.avg > 0 ? 'Ahead of QQQ so far' : 'Not beating QQQ';
}
