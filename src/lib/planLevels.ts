/* lib/planLevels.ts — what stands between a PLAT entry and its target (owner, 30 Dec 2026: "add the resistance warning to PLAT").
 *
 *   Day     the last full session's high / low, today's high / low so far, and unbroken BDRD levels on 15m, 45m, 1H5, D and W
 *   Swing   unbroken BDRD levels on D and W, and past daily highs no later day has closed above
 *
 * A buy looks up (resistance), a short looks down (support). Levels within 0.15% of each other count as one. A level in the last
 * 5% of the way is the target itself, not something in front of it. A warning only: it adds no points, so the verdicts and their
 * log (lib/platLog) mean the same as before. Uses prices the route already has: no extra fetch.
 *
 * Tested on SOXL and SOXS, 2012 to 2026 (scripts/backtest/plan-walls.mts): day trades with a clear path reached the target 41-43% of the
 * time, against 33-35% with a level in the way, in both halves and at like-for-like target distances. About 85% of day plans had one.
 * Swings: no steady difference.
 *
 * BDRD here reads regular hours only, so a level can differ a little from a chart showing extended hours. */

import { etClock, type Bar } from './chart/indicators';
import { bdrd } from './chart/bdrd';
import type { Bar5 } from './timeMachine';
import type { DBar } from './swingPlan';

export interface Level { p: number; name: string }
/** `way`: how far from the entry to the target the level sits, 0 to 1. `more`: other levels after it, still before the target. */
export interface Wall { price: number; names: string[]; way: number; more: number }

const TFS: Record<string, string> = { '15': '15-minute', '45': '45-minute', '1H5': '65-minute', D: 'daily', W: 'weekly' };
const PIVOT = 2;   // a past high must top this many days on each side, or every day since when there have been fewer

/** Milliseconds for an ET date and minute of the day, summer or winter time. */
function etMs(d: string, min: number): number {
  const t = Date.parse(`${d}T00:00:00-05:00`) + min * 60_000;
  return etClock(t).mins === min ? t : t - 3600_000;
}
const five = (b: Bar5): Bar => ({ t: etMs(b[0], 570 + b[1] * 5), o: b[2], h: b[3], l: b[4], c: b[5], v: 0 });
const daily = (b: DBar): Bar => ({ t: etMs(b.d, 570), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
const weekday = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
const monthDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Unbroken BDRD levels, from the same settings the chart uses (only turns past 20 / 80). */
function bdrdLv(chart: Bar[], chartTf: 5 | 'D', d: Bar[], now: number, keep: (tf: string) => boolean): Level[] {
  if (chart.length < 40) return [];
  const r = bdrd({ chart, chartTf, daily: d, now, opts: { extendedHours: false, extreme: 20 } }), out: Level[] = [];
  const add = (tf: string, p: number | null, broken: boolean) => { if (p != null && !broken && keep(tf)) out.push({ p, name: `${TFS[tf]} BDRD` }); };
  for (const c of r.cluster) if (c.enabled && c.role !== 'base') { add(c.tf, c.bdLevel, c.bdBroken); add(c.tf, c.rdLevel, c.rdBroken); }
  if (chartTf === 'D') for (const l of r.levels) if (l.active && l.scope === 'base') add('D', l.price, l.broken);
  return out;
}

/** `bars5`: the full sessions before the plan's day, then that day's bars so far. `days`: daily bars, the plan's day last.
 *  `today`: the plan's day while it trades, else null. */
export function dayLevels(bars5: Bar5[], days: DBar[], today: string | null, now: number): Level[] {
  const out = bdrdLv(bars5.map(five), 5, days.map(daily), now, tf => tf in TFS);
  const last = today ? days.filter(b => b.d < today).pop() : days[days.length - 1], live = today ? days.find(b => b.d === today) : undefined;
  if (last) out.push({ p: last.h, name: `${weekday(last.d)}’s high` }, { p: last.l, name: `${weekday(last.d)}’s low` });
  if (live) out.push({ p: live.h, name: 'today’s high so far' }, { p: live.l, name: 'today’s low so far' });
  return out;
}

/** Swings are buys only, so only past highs are needed. */
export function swingLevels(days: DBar[], now: number): Level[] {
  const out = bdrdLv(days.map(daily), 'D', days.map(daily), now, tf => tf === 'D' || tf === 'W');
  let top = 0;   // the highest close after bar i
  for (let i = days.length - 1; i >= PIVOT; i--) {
    const h = days[i].h;
    if (i < days.length - 1 && h > top && days.slice(i - PIVOT, i).every(b => b.h <= h) && days.slice(i + 1, i + PIVOT + 1).every(b => b.h <= h)) out.push({ p: h, name: `the ${monthDay(days[i].d)} high` });
    top = Math.max(top, days[i].c);
  }
  return out;
}

/** The first level the trade has to get through, or null. */
export function wallFor(levels: Level[], entry: number, target: number): Wall | null {
  const span = target - entry;
  if (!span) return null;
  const xs = levels.map(l => ({ ...l, way: (l.p - entry) / span })).filter(l => l.way > 0 && l.way < 0.95).sort((a, b) => a.way - b.way);
  const zones: { price: number; names: string[]; way: number }[] = [];
  for (const l of xs) {
    const z = zones[zones.length - 1];
    if (z && Math.abs(l.p - z.price) <= entry * 0.0015) { if (!z.names.includes(l.name)) z.names.push(l.name); }
    else zones.push({ price: l.p, names: [l.name], way: l.way });
  }
  return zones.length ? { ...zones[0], price: Math.round(zones[0].price * 100) / 100, more: zones.length - 1 } : null;
}

const join = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
/** "Resistance at $41.20, 35% of the way to the target (Tuesday’s high)." */
export function wallText(w: Wall, long: boolean): string {
  const pct = Math.max(1, Math.round(w.way * 100));
  return `${long ? 'Resistance' : 'Support'} at $${w.price.toFixed(2)}, ${pct}% of the way to the target (${join(w.names)}).${w.more ? ` ${w.more} more level${w.more === 1 ? '' : 's'} after it.` : ''}`;
}
