/* lib/tradePlan.ts — the Trading Desk's sizing and pre-trade checks (owner, 26 Dec 2026), after the budget and risk
 * steps of github.com/Jakeschincariol/day-trader-skill (MIT). Arithmetic and warnings only: nothing here places an order. */

export interface Plan { long: boolean; risk: number; reward: number; ratio: number; shares: number; cost: number; loss: number; gain: number }

/** Shares so that a fill at the stop loses no more than maxLoss. Never rounded up. */
export function sizePlan(entry: number, stop: number, target: number, maxLoss: number): Plan {
  const risk = Math.abs(entry - stop), reward = Math.abs(target - entry);
  const shares = risk > 0 && maxLoss > 0 ? Math.floor(maxLoss / risk + 1e-9) : 0;
  return { long: stop < entry, risk, reward, ratio: risk > 0 ? reward / risk : 0, shares, cost: shares * entry, loss: shares * risk, gain: shares * reward };
}

/** What to fix or know before taking it. `minute` = New York minutes since midnight when the market is open today, else null. */
export function planWarnings({ entry, plan, minute, close = 960, dayRange, stopFirst }: {
  entry: number; plan: Plan; minute: number | null; close?: number; dayRange?: number | null; stopFirst?: number;
}): string[] {
  const w: string[] = [];
  if (plan.shares < 1) w.push('The stop is too far away for this maximum loss: it buys no shares.');
  if (plan.ratio < 0.995) w.push('The target is closer than the stop, so you risk more than you stand to make.');
  if (plan.risk / entry < 0.0005) w.push('The stop is so close that the spread alone could trigger it.');
  if (dayRange && plan.reward > dayRange) w.push('The target is farther than this stock usually travels in the time left.');
  if (stopFirst != null && stopFirst >= 60) w.push(`The stop sits inside normal movement: it was hit first in ${Math.round(stopFirst)}% of replays.`);
  if (minute != null && minute < 585) w.push('The first 15 minutes are the wildest of the day. Fills can be poor.');
  if (minute != null && minute >= close - 30) w.push('Less than 30 minutes left for a day trade to work.');
  return w;
}
