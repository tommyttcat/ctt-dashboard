/* lib/tradePlan.ts — the Trading Desk's day-trade suggestion from a ticker alone (owner, 26 Dec 2026: "just be a ticker
 * entry and then it make recommendations").
 *
 *   Side    three plain votes, majority wins, so there is always an answer: price against the day's open, the prior
 *           close and the 20-day average close
 *   Stop    the middle day's move AGAINST that side from this time of day to the close: past normal wiggle
 *   Target  a move WITH that side that 4 days in 10 reached, never closer than the stop
 *
 * The levels come from how the stock moves. The side is a trend read, not a forecast
 * (scripts/backtest/desk-suggest.ts), and the page says so. Nothing here places an order. */

import type { Bar5 } from './timeMachine';

export interface Vote { up: boolean; text: string }
export interface Suggestion { long: boolean; entry: number; stop: number; target: number; votes: Vote[]; agree: number }

const at = (sorted: number[], p: number) => sorted[Math.round(p * (sorted.length - 1))];
const cents = (n: number) => Math.round(n * 100) / 100;

/** `sessions`: full days BEFORE the one being traded, oldest first. */
export function suggest({ sessions, price, open, prevClose, startBar, endBar }: {
  sessions: Map<string, Bar5[]>; price: number; open: number; prevClose?: number; startBar: number; endBar: number;
}): Suggestion | null {
  const days = [...sessions.values()];
  if (days.length < 20 || !(price > 0) || !(open > 0) || startBar < 1 || endBar - startBar < 2) return null;
  /* The feed's own prior close when given: `sessions` leaves out half days, so its last day can be one too old. */
  const prev = prevClose && prevClose > 0 ? prevClose : days[days.length - 1][77][5];
  const avg = days.slice(-20).reduce((a, d) => a + d[77][5], 0) / 20;
  const vote = (ref: number, name: string): Vote => ({ up: price >= ref, text: `${price >= ref ? 'Above' : 'Below'} ${name}, $${ref.toFixed(2)}` });
  const votes = [vote(open, 'the day’s open'), vote(prev, 'the prior close'), vote(avg, 'its 20-day average')];
  const ups = votes.filter(v => v.up).length;
  const long = ups >= 2;

  const up: number[] = [], down: number[] = [];
  for (const d of days) {
    const e = d[startBar - 1][5];
    let h = e, l = e;
    for (let b = startBar; b < endBar; b++) { h = Math.max(h, d[b][3]); l = Math.min(l, d[b][4]); }
    up.push(h / e - 1); down.push(1 - l / e);
  }
  up.sort((a, b) => a - b); down.sort((a, b) => a - b);
  const risk = Math.max(at(long ? down : up, 0.5), 0.001);
  const gain = Math.max(at(long ? up : down, 0.6), risk);
  const entry = cents(price), stop = cents(price * (long ? 1 - risk : 1 + risk)), target = cents(price * (long ? 1 + gain : 1 - gain));
  if (stop === entry || target === entry || target <= 0) return null;
  return { long, entry, stop, target, votes, agree: long ? ups : 3 - ups };
}
