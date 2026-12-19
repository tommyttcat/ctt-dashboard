/* lib/broker/peel.ts — the phone's P25 / P50 / P75 (owner, 19 Dec 2026: "ditch the sell button and add Peel buttons … It peels that %
 * to roundest share then enters new stop"). Pure: the share count. The orders are in tsBroker / wbBroker (intent 'peel').
 *
 * Roundest share: the nearest 5 shares from 20 shares up, whole shares under that; at least 1, never more than the position
 * (a peel that rounds to the whole position sells it all, and says so). */

export const PEEL_PCTS = [25, 50, 75] as const;

export function peelQty(held: number, pct: number): number {
  const q = Math.abs(Math.trunc(held));
  if (!q || !(pct > 0)) return 0;
  const raw = (q * pct) / 100;
  const n = q < 20 ? Math.round(raw) : Math.round(raw / 5) * 5;
  return Math.min(q, Math.max(1, n));
}
