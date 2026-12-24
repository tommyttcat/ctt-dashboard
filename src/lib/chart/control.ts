/* lib/chart/control.ts — are buyers or sellers in control of this stock (owner, 23 Dec 2026: "I need to know if buying or selling is in
 * control", on the Control tab). From the STOCK's own trades, not the options: Webull's money flow, dollars bought against dollars sold today,
 * all order sizes. Webull decides which side a trade was on; every trade has both a buyer and a seller, so this is who was in a hurry.
 * 55%+ bought = buyers, 45% or less = sellers, between = even: the rows on the Control tab.
 *
 * The word itself is a vote since 24 Dec 2026 (owner: "make it more reliable"): judge() below. Tested on 40 sessions (28 Oct-23 Dec 2026) of
 * 1-second bars of SOXL SOXS QQQ NVDA TSLA, buys and sells told apart by the tick rule (not Webull's own sides): against the 10-minute share
 * alone, SOXS went from 60 changes a day to 32, words gone within 5 minutes from 64% to 28% (SOXL 53 to 31, 68% to 25%). It says who IS pushing: over the next 10
 * minutes price went the word's way 48-50% of the time, no better than a coin flip, in every version tried (SOXL + SOXS read together too). Pure. */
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
export interface PriceRead { at: number; move: Way; vwap: Way; pct: number; ref: number | null; vw: number }   // pct: the 10-minute move, from `ref`; vw: VWAP's price
export interface Verdict { side: Side; flow10: Way; flow30: Way; move: Way | null; vwap: Way | null; yes: number; of: number; share10: number; share30: number; px: PriceRead | null }

/** From a chart's own bars (any size up to 15 minutes), the newest regular session in them. */
export function priceRead(bars: Bar[], tfMin: number): PriceRead | null {
  let pv = 0, vol = 0, last: Bar | null = null, ref: number | null = null, day = '';
  for (let i = bars.length - 1; i >= 0; i--) {
    const b = bars[i], k = etClock(b.t);
    if (k.mins < 570 || k.mins >= 960) { if (last && k.date !== day) break; continue; }
    if (!last) { last = b; day = k.date; } else if (k.date !== day) break;
    if (ref == null && last.t - b.t >= 10 * 60_000) ref = b.c;
    pv += ((b.h + b.l + b.c) / 3) * b.v; vol += b.v;
  }
  if (!last || !(vol > 0)) return null;
  return { at: last.t + tfMin * 60_000, ref, vw: pv / vol, pct: ref ? (last.c / ref - 1) * 100 : 0, move: ref == null ? 0 : Math.sign(last.c - ref) as Way, vwap: Math.sign(last.c - pv / vol) as Way };
}

/** Four checks: dollars over about 10 minutes and 30 minutes, the price over 10 minutes, the price against VWAP. Three on one side and none
 *  against, the 10-minute dollars among them, starts a word. It stays until the checks lean the other way, those dollars turn, or the price goes
 *  AGAINST % the other way over 10 minutes (owner, 24 Dec 2026: "SOXS says seller are in control but price is going up?"). Before 4 minutes of
 *  reads are held, today's dollars stand in. No price (no chart of it open): both dollar checks have to agree. */
export const AGAINST = 0.15;
export function judge(list: FlowRead[], price: PriceRead | null, was: Side | null): Verdict | null {
  const d = list[list.length - 1], day = d && control(d.in, d.out);
  if (!day) return null;
  const way = (c: Control, edge: number): Way => (c.share >= 0.5 + edge ? 1 : c.share <= 0.5 - edge ? -1 : 0);
  const c10 = recent(list) ?? day, c30 = recent(list, 30 * 60_000) ?? day, flow10 = way(c10, 0.03), flow30 = way(c30, 0.02), move = price?.move ?? null, vwap = price?.vwap ?? null;
  const all = [flow10, flow30, ...(price ? [price.move, price.vwap] : [])], v = all.reduce<number>((a, x) => a + x, 0), need = price ? 3 : 2, p = was === 'buyers' ? 1 : was === 'sellers' ? -1 : 0;
  const now = flow10 && flow10 * v >= need ? flow10 : p && p * v >= 0 && flow10 !== -p && !(price && p * price.pct < -AGAINST) ? p : 0;
  return { side: now > 0 ? 'buyers' : now < 0 ? 'sellers' : 'even', flow10, flow30, move, vwap, yes: now ? all.filter(x => x === now).length : 0, of: all.length, share10: c10.share, share30: c30.share, px: price };
}

/** Why, in one plain line (owner, 24 Dec 2026: "needs to be more intuitive"). */
export function why(v: Verdict): string {
  const { side, flow10: f, flow30: h, move: m, vwap: w } = v, p = side === 'buyers' ? 1 : side === 'sellers' ? -1 : 0;
  if (p) {
    if ([f, h, m, w].some(x => x === -p)) return p > 0 ? 'Buyers still ahead, but weakening' : 'Sellers still ahead, but weakening';
    return m == null ? (p > 0 ? 'More buying than selling' : 'More selling than buying') : p > 0 ? 'Buying is heavier and price backs it' : 'Selling is heavier and price backs it';
  }
  if (m != null && w != null) {
    if (m > 0 && w < 0) return 'Bouncing, but still below VWAP';
    if (m < 0 && w > 0) return 'Pulling back, but still above VWAP';
    if (m > 0 && w > 0) return f < 0 || h < 0 ? 'Price is up, but there is more selling' : 'Price is up, but buying is not heavy';
    if (m < 0 && w < 0) return f > 0 || h > 0 ? 'Price is down, but there is more buying' : 'Price is down, but selling is not heavy';
  }
  return 'Buying and selling are about equal';
}

/** What has to happen, in judge()'s own terms (owner, 24 Dec 2026, picked "what would flip it"). Shares are the named side's, 0-1.
 *  price: past `level`; money: the 10-minute dollars reach `need`; money30: the 30-minute dollars reach `need`, or just stop leaning against. */
export type Flip = { kind: 'price'; level: number; by: 'VWAP' | '10 min ago' | null } | { kind: 'money' | 'money30'; now: number; need: number };

/** ALL of these put `side` in control (at today's levels: VWAP and the price of 10 minutes ago move along). */
export function takesOver(v: Verdict, side: 'buyers' | 'sellers'): Flip[] {
  const p = side === 'buyers' ? 1 : -1, of = (x: number) => (p > 0 ? x : 1 - x), out: Flip[] = [], x = v.px;
  if (x && (x.vwap !== p || (x.ref != null && x.move !== p))) {
    const ref = x.ref != null && p * (x.ref - x.vw) > 0 ? x.ref : null;
    out.push({ kind: 'price', level: ref ?? x.vw, by: ref == null ? 'VWAP' : '10 min ago' });
  }
  if (v.flow10 !== p) out.push({ kind: 'money', now: of(v.share10), need: 0.53 });
  // With both price checks for it, the 30-minute dollars only have to not be against; with fewer, they have to be for it.
  const full = x && x.ref != null;
  if (full ? v.flow30 === -p : v.flow30 !== p) out.push({ kind: 'money30', now: of(v.share30), need: full ? 0.48 : 0.52 });
  return out;
}
/** ANY of these ends the word showing now. */
export function losesIt(v: Verdict): Flip[] {
  if (v.side === 'even') return [];
  const p = v.side === 'buyers' ? 1 : -1, x = v.px;
  return [
    ...(x?.ref != null ? [{ kind: 'price' as const, level: x.ref * (1 - (p * AGAINST) / 100), by: null }] : []),
    { kind: 'money' as const, now: p > 0 ? 1 - v.share10 : v.share10, need: 0.53 },
  ];
}
