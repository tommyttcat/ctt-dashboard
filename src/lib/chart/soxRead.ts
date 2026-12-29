/* lib/chart/soxRead.ts — the Trading Desk's SOXL / SOXS box (owner, 29 Dec 2026): today's likely range and how much is used, the levels
 * nearest the price, and where it stands against VWAP. Pure, from the chart's own 5-minute and daily bars. */
import { dayRange } from './dayRange';
import { etClock, sessionLevels, type Bar } from './indicators';
import { inRth } from '../marketCalendar';

/** The bars route sends each bar as [t, o, h, l, c, v]; anything without a usable time and price is dropped. */
export const unpackBars = (raw: unknown): Bar[] => (Array.isArray(raw) ? raw as number[][] : []).filter(b => Array.isArray(b) && Number.isFinite(b[0]) && b[4] > 0).map(b => ({ t: b[0], o: b[1], h: b[2], l: b[3], c: b[4], v: b[5] || 0 }));

export interface SoxLevel { name: string; at: number }
export interface SoxRead { price: number; chg: number | null; date: string; live: boolean; range: { likely: number; used: number; high: number; low: number } | null; above: SoxLevel | null; below: SoxLevel | null; vwap: number | null }

export function soxRead(sym: string, bars: Bar[], daily: Bar[]): SoxRead | null {
  const last = bars[bars.length - 1];
  if (!last) return null;
  const { date } = etClock(last.t), prior = daily.filter(b => etClock(b.t).date < date), pd = prior[prior.length - 1], lv = sessionLevels(bars, 30).get(date);
  let pv = 0, vol = 0, hi = -Infinity, lo = Infinity;
  for (const b of bars) { const k = etClock(b.t); if (k.date !== date || !inRth(k.date, k.mins)) continue; pv += ((b.h + b.l + b.c) / 3) * b.v; vol += b.v; hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); }
  const r = dayRange(sym, bars, daily, 5), range = r && r.date === date ? { likely: r.likely, used: r.used, high: r.high, low: r.low } : null, vwap = vol > 0 ? pv / vol : null, price = last.c;
  const orDone = etClock(last.t).mins >= 600;
  const all: [string, number | null | undefined][] = [['yesterday’s high', pd?.h], ['yesterday’s low', pd?.l], ['yesterday’s close', pd?.c], ['premarket high', lv?.pmh], ['premarket low', lv?.pml],
    ['first 30 minutes’ high', orDone ? lv?.orh : null], ['first 30 minutes’ low', orDone ? lv?.orl : null], ['today’s high', hi > 0 ? hi : null], ['today’s low', lo < Infinity ? lo : null], ['likely high', range?.high], ['likely low', range?.low]];
  const lvls = all.filter((x): x is [string, number] => typeof x[1] === 'number' && x[1] > 0).map(([name, at]) => ({ name, at }));
  /* 0.1% away or more: a level the price is sitting on is neither above nor below. */
  const above = lvls.filter(l => l.at > price * 1.001).sort((a, b) => a.at - b.at)[0] ?? null, below = lvls.filter(l => l.at < price * 0.999).sort((a, b) => b.at - a.at)[0] ?? null;
  return { price, chg: pd ? (price / pd.c - 1) * 100 : null, date, live: hi > 0, range, above, below, vwap };
}
