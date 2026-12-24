/* lib/chart/control.ts — are buyers or sellers in control of this stock (owner, 23 Dec 2026: "I need to know if buying or selling is in
 * control", on the Control tab). From the STOCK's own trades, not the options: Webull's money flow, dollars bought against dollars sold today,
 * all order sizes. Webull decides which side a trade was on; every trade has both a buyer and a seller, so this is who was in a hurry.
 * 55%+ bought = buyers, 45% or less = sellers, between = even: the rows on the Control tab.
 *
 * The word itself is a vote since 24 Dec 2026 (owner: "make it more reliable"): judge() below. Tested on 40 sessions (28 Oct-23 Dec 2026) of
 * 1-second bars of SOXL SOXS QQQ NVDA TSLA, buys and sells told apart by the tick rule (not Webull's own sides): against the 10-minute share
 * alone, SOXS went from 60 changes a day to 32, words gone within 5 minutes from 64% to 28% (SOXL 53 to 31, 68% to 25%). It says who IS pushing: over the next 10
 * minutes price went the word's way 48-50% of the time, no better than a coin flip, in every version tried (SOXL + SOXS read together too). Pure. */
import { inRth } from '../marketCalendar';
import { etClock, type Bar } from './indicators';

export interface FlowDay { date: string; in: number; out: number; bigIn: number; bigOut: number }
export interface FlowRead extends FlowDay { at: number }
export type Side = 'buyers' | 'sellers' | 'even';
export interface Control { side: Side; share: number; bought: number; sold: number }
export const CONTROL = { buy: 0.55, sell: 0.45, winMs: 10 * 60_000, minMs: 4 * 60_000, keepMs: 35 * 60_000, minUsd: 50_000 };

export function control(bought: number, sold: number): Control | null {
  const all = bought + sold;
  if (!(all >= CONTROL.minUsd) || bought < 0 || sold < 0) return null;
  const share = bought / all;
  return { side: share >= CONTROL.buy ? 'buyers' : share <= CONTROL.sell ? 'sellers' : 'even', share, bought, sold };
}

/** Add a read, dropping old ones and any from another session. */
export function addRead(list: FlowRead[], r: FlowRead): FlowRead[] {
  return [...list.filter(x => x.date === r.date && x.at < r.at && r.at - x.at <= CONTROL.keepMs), r];
}

/** What traded over about the last `win` (10 minutes): the newest read less the one closest to that long before it. Null until 4 minutes are held. */
export function recent(list: FlowRead[], win = CONTROL.winMs): (Control & { min: number }) | null {
  const now = list[list.length - 1];
  if (!now) return null;
  const old = list.filter(x => now.at - x.at >= CONTROL.minMs && now.at - x.at <= win * 1.5)
    .sort((a, b) => Math.abs(now.at - a.at - win) - Math.abs(now.at - b.at - win))[0];
  const c = old && control(now.in - old.in, now.out - old.out);
  return c ? { ...c, min: Math.round((now.at - old.at) / 60_000) } : null;
}

export type Way = 1 | 0 | -1;
/** The price's two checks: up or down over 10 minutes, above or below today's VWAP. `at` = the end of the newest bar used. */
export interface PriceRead { at: number; move: Way; vwap: Way; pct: number; fast: number }   // pct: the 10-minute move; fast: the last 4 minutes, %
export interface Verdict { side: Side; flow10: Way; flow30: Way; move: Way; vwap: Way; fast: Way; big: Way; no: string[] }   // no: what stops the dollars' side from being the word

/** From a chart's own bars (any size up to 15 minutes), the newest regular session in them. */
export function priceRead(bars: Bar[], tfMin: number): PriceRead | null {
  let pv = 0, vol = 0, last: Bar | null = null, ref: number | null = null, ref4: number | null = null, day = '';
  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i], k = etClock(b.t);
    if (!inRth(k.date, k.mins)) { if (last && k.date !== day) break; continue; }
    if (!last) { last = b; day = k.date; } else if (k.date !== day) break;
    if (ref4 == null && last.t - b.t >= 4 * 60_000) ref4 = b.c;
    if (ref == null && last.t - b.t >= 10 * 60_000) ref = b.c;
    pv += ((b.h + b.l + b.c) / 3) * b.v; vol += b.v;
  }
  if (!last || !(vol > 0)) return null;
  return { at: last.t + tfMin * 60_000, pct: ref ? (last.c / ref - 1) * 100 : 0, fast: ref4 ? (last.c / ref4 - 1) * 100 : 0, move: ref == null ? 0 : Math.sign(last.c - ref) as Way, vwap: Math.sign(last.c - pv / vol) as Way };
}

/** Dollars over about 10 and 30 minutes, the price over 10 minutes and the price against VWAP: three on one side and none against, the 10-minute
 *  dollars among them, start a word. It stays until the checks lean the other way or those dollars turn.
 *  The word is never said against what the owner can see (24 Dec 2026: "if buyers are in control then why is the price doing the opposite",
 *  MSTZ "Buyers" at 84% bought while it fell under VWAP and big orders sold): price on the wrong side of VWAP, price going the other way by
 *  AGAINST % over 4 or 10 minutes, or today's big orders on the other side → "even", with the reasons in `no`. Before 4 minutes of reads are
 *  held, today's dollars stand in. No price → no word. */
export const AGAINST = 0.15;
export function judge(list: FlowRead[], price: PriceRead | null, was: Side | null): Verdict | null {
  const d = list[list.length - 1], day = d && control(d.in, d.out);
  if (!day || !price) return null;
  const way = (c: Control, edge: number): Way => (c.share >= 0.5 + edge ? 1 : c.share <= 0.5 - edge ? -1 : 0);
  const flow10 = way(recent(list) ?? day, 0.03), flow30 = way(recent(list, 30 * 60_000) ?? day, 0.02), { move, vwap } = price;
  const fast: Way = price.fast > AGAINST ? 1 : price.fast < -AGAINST ? -1 : 0, bigs = control(d.bigIn, d.bigOut)?.side, big: Way = bigs === 'buyers' ? 1 : bigs === 'sellers' ? -1 : 0;
  const v = flow10 + flow30 + move + vwap, p = was === 'buyers' ? 1 : was === 'sellers' ? -1 : 0, lean = flow10 || p, no: string[] = [];
  if (lean) {
    if (fast === -lean || lean * price.pct < -AGAINST) no.push(lean > 0 ? 'price is falling' : 'price is rising');
    if (vwap === -lean) no.push(lean > 0 ? 'below VWAP' : 'above VWAP');
    if (big === -lean) no.push(lean > 0 ? 'big orders are selling' : 'big orders are buying');
  }
  const now = no.length ? 0 : flow10 && flow10 * v >= 3 ? flow10 : p && p * v >= 0 && flow10 !== -p ? p : 0;
  return { side: now > 0 ? 'buyers' : now < 0 ? 'sellers' : 'even', flow10, flow30, move, vwap, fast, big, no };
}
