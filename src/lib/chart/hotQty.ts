/* lib/chart/hotQty.ts — the hotkey share count (⇧Q, the Trade panel's box), one per chart window (owner, 3 Dec 2026: "make the Shift Q
 * per chart window so it retains the last one"). Kept in this browser by the window's id, so it stays through a new ticker, another
 * timeframe and a refresh. A window that has none yet starts from the old shared count; the phone has only that one.
 *
 * Kept apart per broker too (owner, 10 Dec 2026: "shift q should also follow TS or WB"): the count is read and saved for the broker
 * the tab trades now (lib/chart/brokerSel). Webull's start empty — never borrowed from TradeStation's, two accounts of different size. */
import { getBroker, type BrokerId } from './brokerSel';

const ONE = 'ctt_trade_qty', BY = 'ctt_trade_qty_by', MAX = 80;

function all(): Record<string, string> {
  try { const v = JSON.parse(localStorage.getItem(BY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
export function getQty(win?: string, b: BrokerId = getBroker()): string {
  if (typeof window === 'undefined') return '';
  const w = b === 'wb', v = win ? all()[w ? `${win}|wb` : win] : undefined;
  if (typeof v === 'string' && /^\d{0,6}$/.test(v)) return v;
  if (w && win) return '';
  try { return localStorage.getItem(w ? `${ONE}_wb` : ONE) ?? ''; } catch { return ''; }
}
export function setQty(win: string | undefined, v: string, b: BrokerId = getBroker()): void {
  try {
    const w = b === 'wb';
    if (!win) { localStorage.setItem(w ? `${ONE}_wb` : ONE, v); return; }
    const m = all(), k = w ? `${win}|wb` : win;
    delete m[k]; m[k] = v;   // newest last
    localStorage.setItem(BY, JSON.stringify(Object.fromEntries(Object.entries(m).slice(-MAX))));
  } catch { /* storage off */ }
}
