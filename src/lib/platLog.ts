/* lib/platLog.ts — did the Plan a Trade verdicts mean anything? (owner, 26 Dec 2026)
 *
 * Every PLAT press saves its two plans; once their time is up they are scored on real prices: target first, stop first, or
 * out at the close. Pass plans are scored too: they are the comparison. Pure: the routes do the reading and writing.
 *
 * RULES, fixed before the first record
 *   - First press per ticker per trading day only, so pressing again cannot pile up one stock. A press while the market is
 *     open replaces one made while it was shut.
 *   - Market shut: only the swing is kept, bought at the next open; void when that open is already past its stop or target.
 *     The day plan is dropped, because its price would be made up.
 *   - A bar that touches both levels counts as the stop. A gap through the stop sells at the open, not at the stop.
 *   - A swing waits for its last day even when it is decided sooner; scoring winners and losers early would tilt the count.
 *   - A split during the swing voids it. Costs are not taken off.
 */

import type { Call } from './planRead';

export const PLAT_LOG_KEY = 'plat_log_v1';
export type Exit = 'target' | 'stop' | 'close' | 'void';
export interface Leg { c: Call; long: boolean; e: number; st: number; tg: number; on: string; until: string; pT: number; pS: number; x?: Exit; p?: number; no?: string }   // no: the main reason against, on Baxtor's calls
export interface PlatRec { s: string; at: number; live: boolean; bar: number; end: number; day?: Leg; swing?: Leg }
export interface OHLC { o: number; h: number; l: number; c: number }

export const recKey = (on: string, s: string, live: boolean) => `${on}|${s}|${live ? 'L' : 'C'}`;

/** Walk the bars in order from an entry. */
export function walk(l: Leg, entry: number, bars: OHLC[]): { x: Exit; p: number } | null {
  if (!bars.length) return null;
  const pct = (px: number) => Math.round(((l.long ? px / entry - 1 : 1 - px / entry)) * 10000) / 100;
  for (const b of bars) {
    if (l.long ? b.l <= l.st : b.h >= l.st) return { x: 'stop', p: pct(l.long ? Math.min(b.o, l.st) : Math.max(b.o, l.st)) };
    if (l.long ? b.h >= l.tg : b.l <= l.tg) return { x: 'target', p: pct(l.tg) };
  }
  return { x: 'close', p: pct(bars[bars.length - 1].c) };
}

/** Swing: the rest of the press day (when live), then daily bars. Shut: in at the first day's open. */
export function scoreSwing(l: Leg, live: boolean, rest: OHLC[], daily: OHLC[], split: boolean): { x: Exit; p: number } | null {
  if (split) return { x: 'void', p: 0 };
  if (!daily.length) return null;
  if (live) return walk(l, l.e, [...rest, ...daily]);
  const o = daily[0].o;
  return o <= l.st || o >= l.tg ? { x: 'void', p: 0 } : walk(l, o, daily);
}

export interface Row { call: Call; n: number; target: number; stop: number; close: number; avg: number; said: number }
export const CALLS: Call[] = ['Worth a look', 'Mixed', 'Pass'];

/** One press per ticker per day: the live one wins over one made while the market was shut. */
export function dedupe(all: Record<string, PlatRec>): PlatRec[] {
  return Object.entries(all).filter(([k]) => !(k.endsWith('|C') && all[k.slice(0, -1) + 'L'])).map(([, r]) => r);
}

export function tally(recs: PlatRec[], kind: 'day' | 'swing'): { rows: Row[]; done: number; waiting: number; voids: number } {
  const legs = recs.map(r => r[kind]).filter((l): l is Leg => !!l), done = legs.filter(l => l.x && l.x !== 'void');
  const rows = CALLS.map(call => {
    const a = done.filter(l => l.c === call), n = a.length, share = (x: Exit) => (n ? Math.round((100 * a.filter(l => l.x === x).length) / n) : 0);
    return { call, n, target: share('target'), stop: share('stop'), close: share('close'), avg: n ? a.reduce((t, l) => t + (l.p ?? 0), 0) / n : 0, said: n ? Math.round(a.reduce((t, l) => t + l.pT, 0) / n) : 0 };
  });
  return { rows, done: done.length, waiting: legs.filter(l => !l.x).length, voids: legs.filter(l => l.x === 'void').length };
}

export const NEED = 50, NEED_EACH = 15;
/** What the count can support so far, in plain words. */
export function reading(t: ReturnType<typeof tally>, yes = 'Worth a look'): string {
  const [w, , p] = t.rows;
  if (t.done < NEED || w.n < NEED_EACH || p.n < NEED_EACH) return `Too few to judge: ${t.done} finished. It needs about ${NEED}, with at least ${NEED_EACH} each of ${yes} and Pass.`;
  const gap = w.avg - p.avg;
  return gap > 0 ? `So far ${yes} beats Pass by ${gap.toFixed(2)}% a trade. Still a small sample.` : `So far ${yes} does no better than Pass (${gap.toFixed(2)}% a trade). The verdicts are not helping.`;
}

type Bars = Record<string, unknown>[];
const ohlc = (b: Record<string, unknown>): OHLC => ({ o: Number(b.open), h: Number(b.high), l: Number(b.low), c: Number(b.close) });
const asc = (a: Bars) => [...a].filter(b => Number(b.low) > 0).sort((x, y) => String(x.date).localeCompare(String(y.date)));
export const due = (l: Leg | undefined, over: (d: string) => boolean): l is Leg => !!l && !l.x && over(l.until);

/** Score what has finished, from FMP bars (`get` returns null when a call fails). The record back, or null when nothing changed. */
export async function settle(r: PlatRec, get: (path: string) => Promise<Bars | null>, over: (d: string) => boolean): Promise<PlatRec | null> {
  const day = due(r.day, over) ? r.day : null, swing = due(r.swing, over) ? r.swing : null, on = (r.day ?? r.swing)?.on;
  if (!on || (!day && !swing)) return null;
  const [five, daily, splits] = await Promise.all([
    r.live ? get(`historical-chart/5min?symbol=${r.s}&from=${on}&to=${on}`) : null,
    swing ? get(`historical-price-eod/full?symbol=${r.s}&from=${on}&to=${swing.until}`) : null,
    swing ? get(`splits?symbol=${r.s}`) : null,
  ]);
  const rest = asc(five ?? []).filter(b => { const t = String(b.date), i = (Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)) - 570) / 5; return t.startsWith(on) && i >= r.bar && i < r.end; }).map(ohlc);
  const enough = rest.length >= (r.end - r.bar) * 0.8, out = { ...r };
  const d = day && enough ? walk(day, day.e, rest) : null;
  if (day && d) out.day = { ...day, ...d };
  if (swing && daily && splits && (!r.live || enough || r.end <= r.bar)) {
    const bars = asc(daily).filter(b => (r.live ? String(b.date) > on : String(b.date) >= on));
    /* The last session's bar has to be in, or an early look would call it over too soon. */
    const w = String(bars[bars.length - 1]?.date) === swing.until ? scoreSwing(swing, r.live, rest, bars.map(ohlc), splits.some(x => String(x.date) > on && String(x.date) <= swing.until)) : null;
    if (w) out.swing = { ...swing, ...w };
  }
  return out.day !== r.day || out.swing !== r.swing ? out : null;
}
