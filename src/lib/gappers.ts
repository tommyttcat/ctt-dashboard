/* lib/gappers.ts — the Trading Desk's Gappers (owner, 2 Jan 2027): stocks that opened far from yesterday's close, up or down, with the reason when one is known. Pure.
 *
 * Before the open: Webull's premarket ranking, both ways, against yesterday's close. From 9:30: the regular-session open against yesterday's close, from the minute
 * tick's quotes (kept in the runners record, so no extra KV call). Where to look, not a signal; the rules below are untested. */
import type { LiveRow } from './liveQuotes';

export const GAP_RULES = { gap: 4, price: 3, dollars: 5e6, preShares: 50_000 }, GAP_SHOW = 10;
const KEEP = 18, JUNK = /^[A-Z]{4}[RUW]$/;   // a few spare: funds are dropped later
/** gap: open (or premarket price) against yesterday's close, %. pct: the change now. filled: it has traded back to yesterday's close. */
export interface Gap { t: string; gap: number; price: number; pct: number; vol: number; filled: boolean }
export interface GapRow extends Gap { rvol: number | null; why: string | null; url: string | null }
export interface Gappers { at: number; pre: boolean; up: GapRow[]; down: GapRow[] }
const r2 = (v: number) => +v.toFixed(2), sides = (all: Gap[]) => [...all.filter(g => g.gap > 0).sort((a, b) => b.gap - a.gap).slice(0, KEEP), ...all.filter(g => g.gap < 0).sort((a, b) => a.gap - b.gap).slice(0, KEEP)];

export function gapsOf(live: Pick<LiveRow, 'sym' | 'price' | 'open' | 'high' | 'low' | 'volume' | 'prevClose'>[]): Gap[] {
  const R = GAP_RULES, out: Gap[] = [];
  for (const q of live) {
    if (!(q.prevClose > 0) || !(q.open > 0) || q.price < R.price || q.price * q.volume < R.dollars || JUNK.test(q.sym)) continue;
    const gap = (q.open / q.prevClose - 1) * 100;
    if (Math.abs(gap) >= R.gap) out.push({ t: q.sym, gap: r2(gap), price: q.price, pct: r2((q.price / q.prevClose - 1) * 100), vol: Math.round(q.volume), filled: gap > 0 ? q.low > 0 && q.low <= q.prevClose : q.high >= q.prevClose });
  }
  return sides(out);
}
export function preGaps(rows: { symbol: string; price: number; preClose: number; volume: number }[]): Gap[] {
  const seen = new Set<string>();
  return sides(rows.filter(r => r.symbol && !seen.has(r.symbol) && !!seen.add(r.symbol) && !JUNK.test(r.symbol) && r.preClose > 0 && r.price >= GAP_RULES.price && r.volume >= GAP_RULES.preShares)
    .map(r => { const g = r2((r.price / r.preClose - 1) * 100); return { t: r.symbol, gap: g, price: r.price, pct: g, vol: Math.round(r.volume), filled: false }; }).filter(g => Math.abs(g.gap) >= GAP_RULES.gap));
}
/** No funds, the reason added, ten a side. `rvol` is null before the open: the usual premarket volume is not known. */
export function finishGaps(all: Gap[], o: { at: number; pre: boolean; fund: (t: string) => boolean; rvol: (g: Gap) => number | null; why: (t: string) => { text: string; url: string | null } | null }): Gappers {
  const rows = all.filter(g => !o.fund(g.t)).map((g): GapRow => { const w = o.why(g.t); return { ...g, rvol: o.pre ? null : o.rvol(g), why: w?.text ?? null, url: w?.url ?? null }; });
  return { at: o.at, pre: o.pre, up: rows.filter(g => g.gap > 0).slice(0, GAP_SHOW), down: rows.filter(g => g.gap < 0).slice(0, GAP_SHOW) };
}
