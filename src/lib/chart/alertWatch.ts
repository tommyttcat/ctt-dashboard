/* lib/chart/alertWatch.ts — price alerts fire on screen, like TradingView's (owner, 10 Dec 2026: "can we add price alerts like TV").
 *
 * While TapeDeck is open and in sight, 4:00-20:00 ET on a trading day, every alert is checked against live prices:
 *   - a ticker on a chart pane: every price the pane already gets (lib/chart/liveTicks — TradeStation's stream, else FMP once a
 *     second). Nothing extra is asked for.
 *   - any other alert ticker: one FMP call every 2 s for those names only (api/admin/chart/list-quotes, ~75 bytes a ticker in
 *     hours, ~90 before and after). Nothing when every alert ticker is on a chart, or there are no alerts.
 * A hit pops up, rings, and is taken off the list on the server (api/admin/chart/alerts PATCH fire), so the 5-minute email check
 * (api/admin/chart/alerts/check, 9:30-16:00 ET) never sends it as well. That email is still what fires an alert when no TapeDeck is
 * open in sight: hidden tabs ask nothing (lib/poll).
 *
 * Cost: no KV per price. 1 KV read + 1 write per hit, 1 read when the tab comes back into sight (at most every 30 s). FMP: a 10-name
 * off-chart list is ~0.8 KB a call, ~23 MB per 16-hour day in sight (~0.5 GB a month of the 150 GB plan). Owner only: flat in users.
 */

import { alertHit, type PriceAlert } from '@/lib/chart/drawings';

/** The alerts this price hits, leaving out ones already fired on this screen. */
export function hitsFor(alerts: PriceAlert[], sym: string, p: number, fired: ReadonlySet<string>): PriceAlert[] {
  if (!(p > 0)) return [];
  return alerts.filter(a => a.s === sym && !fired.has(a.id) && alertHit(a, p));
}

/** Alert tickers the 2-second call must price: those no chart pane has priced in the last `freshMs`. */
export function offChart(alerts: PriceAlert[], seen: ReadonlyMap<string, number>, now: number, freshMs = 3000): string[] {
  return [...new Set(alerts.map(a => a.s))].filter(s => now - (seen.get(s) ?? 0) > freshMs).sort().slice(0, 100);
}
