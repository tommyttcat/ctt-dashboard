/* Chip closing imbalance → next-day lean (owner, 15 Dec 2026). Past days only.
 *
 * The 9 Nasdaq chips (NVDA AMD AVGO MU AMAT LRCX KLAC INTC QCOM): summed signed closing imbalance at 3:54:59 ET
 * (1:54 Mountain), as % of matched dollars, from the owner's Databento XNAS.ITCH download (3 Jan 2022 - 14 Dec 2026).
 * Tested: after a SELL side, SOXL's next day (3:59 -> next 3:59) averaged +0.99% (2022-25) and +1.47% (2026);
 * after a BUY side, -0.48% / -0.50%. It does NOT call the 3:55 minute itself. No live feed (Webull needs Level 2). */

export interface ImbalanceDoc { through: string; chips: string[]; pct: Record<string, number> }
export interface ImbalanceMark { day: string; pct: number; lean: 1 | -1; tip: string }

let cache: Promise<ImbalanceDoc | null> | null = null;
/** Loaded once per page, only when a SOXL / SOXS chart wants it (a separate code-split chunk, ~22 KB). */
export function loadChipImbalance(): Promise<ImbalanceDoc | null> {
  cache ??= import('./chipImbalance.json').then(m => (m.default ?? m) as ImbalanceDoc).catch(() => { cache = null; return null; });
  return cache;
}

/** One mark per day with a non-zero imbalance. lean is for the charted symbol: SOXS is inverse, so its lean flips. */
export function imbalanceMarks(doc: ImbalanceDoc, sym: string, days: Iterable<string>): ImbalanceMark[] {
  const inv = sym === 'SOXS' ? -1 : 1, out: ImbalanceMark[] = [];
  for (const day of days) {
    const pct = doc.pct[day];
    if (!pct) continue;
    const sell = pct < 0, lean = ((sell ? 1 : -1) * inv) as 1 | -1;
    out.push({ day, pct, lean, tip: `Chip closing imbalance at 3:54:59 ET (1:54 Mountain): ${sell ? 'SELL' : 'BUY'} side, ${Math.abs(pct).toFixed(1)}% of matched shares (9 Nasdaq chips)`
      + `\nNext-day lean for ${sym}: ${lean > 0 ? 'UP' : 'DOWN'}`
      + `\nTested on SOXL 2022-26: next day after a sell side +0.99% avg (2022-25), +1.47% (2026); after a buy side -0.5%. It does not call the 3:55 minute.`
      + `\nPast days only (Databento, to ${doc.through}); no live feed · untested live` });
  }
  return out;
}
