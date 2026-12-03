/* lib/chart/hotQty.ts — the hotkey share count (⇧Q, the Trade panel's box), one per chart window (owner, 3 Dec 2026: "make the Shift Q
 * per chart window so it retains the last one"). Kept in this browser by the window's id, so it stays through a new ticker, another
 * timeframe and a refresh. A window that has none yet starts from the old shared count; the phone has only that one. */
const ONE = 'ctt_trade_qty', BY = 'ctt_trade_qty_by', MAX = 80;

function all(): Record<string, string> {
  try { const v = JSON.parse(localStorage.getItem(BY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
export function getQty(win?: string): string {
  if (typeof window === 'undefined') return '';
  const v = win ? all()[win] : undefined;
  if (typeof v === 'string' && /^\d{0,6}$/.test(v)) return v;
  try { return localStorage.getItem(ONE) ?? ''; } catch { return ''; }
}
export function setQty(win: string | undefined, v: string): void {
  try {
    if (!win) { localStorage.setItem(ONE, v); return; }
    const m = all();
    delete m[win]; m[win] = v;   // newest last
    localStorage.setItem(BY, JSON.stringify(Object.fromEntries(Object.entries(m).slice(-MAX))));
  } catch { /* storage off */ }
}
