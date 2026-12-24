/* lib/chart/trail.ts — ⇧T, the trailing stop (owner, 3 Dec 2026: "under the last 2 candles").
 *
 * Once a candle closes, the working stop goes past the last two finished candles of that chart, if that is closer to the price.
 * It never moves away from the price, never sits on a round price (smartStop dodgeRound), and only in regular hours, when stops
 * work. The stop is always a real order at the broker: if this page closes, it stays where it was. decide() is pure. */

import { rthClose } from '../marketCalendar';
import { atr as atrOf, etClock, type Bar } from './indicators';
import { bucketEnd, bucketStart } from './resample';
import { candleStops, type StopSide } from './smartStop';

/** `b`: the broker the trailed position is at (lib/chart/brokerSel); unset = TradeStation (trails set before 10 Dec 2026). */
export interface Trail { s: string; tf: string; min: number; side: StopSide; env: string; since: number; b?: 'ts' | 'wb' }
export interface TrailOrder { id: string; symbol: string; side: string; qty: number | null; filled: number | null; type: string; stop: number | null; status: string }

/** The candle now forming, as a key: a new key means one has just closed. */
export const candleKey = (now: number, min: number) => { const { date, mins } = etClock(now); return `${date}|${bucketStart(mins, min, rthClose(date))}`; };

/** Finished candles only, by the clock: the feed may or may not have opened the new one yet. */
export function finishedBars(bars: Bar[], now: number, min: number): Bar[] {
  return bars.filter(b => { const { date, mins } = etClock(b.t); return now >= b.t + (bucketEnd(mins, min, rthClose(date)) - mins) * 60_000; });
}

export type TrailMove = { do: 'move'; id: string; stop: number } | { do: 'place'; stop: number } | { do: 'none'; why: string } | { do: 'off'; why: string };

export function decide(x: { trail: Trail; now: number; env: string; pos: { qty: number | null; last: number | null } | null; orders: TrailOrder[]; bars: Bar[] }): TrailMove {
  const { trail, now, pos, bars } = x, held = pos?.qty ?? 0, long = trail.side === 'long', s = long ? 1 : -1;
  if (x.env !== trail.env) return { do: 'off', why: 'the account changed' };
  if (!held) return { do: 'off', why: 'the position is closed' };
  if ((held > 0) !== long) return { do: 'off', why: 'the position changed sides' };
  const done = finishedBars(bars, now, trail.min), b = done[done.length - 1], last = pos?.last ?? null;
  if (!b || done.length < 20) return { do: 'none', why: 'not enough candles' };
  if (now - b.t > (2 * trail.min + 2) * 60_000) return { do: 'none', why: 'no fresh candles' };
  if (!(last != null && last > 0)) return { do: 'none', why: 'no price from the broker' };
  if (Math.abs(bars[bars.length - 1].c - last) / last > 0.01) return { do: 'none', why: `the chart (${bars[bars.length - 1].c.toFixed(2)}) and the broker (${last.toFixed(2)}) disagree on the price` };
  const exits = x.orders.filter(o => o.symbol === trail.s && o.side === (long ? 'sell' : 'buy') && (o.type === 'stop' || o.type === 'stop_limit') && o.status !== 'pending_cancel');
  if (exits.length > 1) return { do: 'none', why: 'there are two stops on it' };
  const had = exits[0] ?? null, a = atrOf(done, 14), atrC = a[a.length - 1];
  const to = candleStops(done, atrC, trail.side, last).find(v => v.n <= 2);
  if (!to) return { do: 'none', why: 'the last two candles are too close to the price' };
  if (!had) return { do: 'place', stop: to.stop };
  if ((had.qty ?? 0) - (had.filled ?? 0) !== Math.abs(held)) return { do: 'none', why: 'the stop is not for the whole position' };
  return had.stop != null && s * (to.stop - had.stop) > 0.004 ? { do: 'move', id: had.id, stop: to.stop } : { do: 'none', why: '' };
}
