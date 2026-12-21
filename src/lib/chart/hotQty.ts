/* lib/chart/hotQty.ts — the hotkey share count (⇧Q, the Trade panel's box, the phone's Shares box), one per TICKER (owner, 21 Dec 2026:
 * "trade amount needs to follow the chart … one chart maybe 100 shares, another could be set to 50" → desktop + phone, per ticker).
 * Was one per chart window (3 Dec); now SOXL keeps its count in every window and on the phone. Kept in this browser, so it stays
 * through another timeframe, a new window and a refresh. A ticker with none yet starts from the old shared count (TradeStation).
 *
 * Kept apart per broker too (owner, 10 Dec 2026: "shift q should also follow TS or WB"): the count is read and saved for the broker
 * the tab trades now (lib/chart/brokerSel). Webull's start empty — never borrowed from TradeStation's, two accounts of different size. */
import { getBroker, type BrokerId } from './brokerSel';

const ONE = 'ctt_trade_qty', BY = 'ctt_trade_qty_sym', MAX = 120;

function all(): Record<string, string> {
  try { const v = JSON.parse(localStorage.getItem(BY) ?? '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
const keyOf = (sym: string, w: boolean) => `${sym.trim().toUpperCase()}${w ? '|wb' : ''}`;
export function getQty(sym?: string, b: BrokerId = getBroker()): string {
  if (typeof window === 'undefined') return '';
  const w = b === 'wb', v = sym ? all()[keyOf(sym, w)] : undefined;
  if (typeof v === 'string' && /^\d{0,6}$/.test(v)) return v;
  if (w) return '';
  try { return localStorage.getItem(ONE) ?? ''; } catch { return ''; }
}
export function setQty(sym: string | undefined, v: string, b: BrokerId = getBroker()): void {
  try {
    const w = b === 'wb';
    if (!sym) { if (!w) localStorage.setItem(ONE, v); return; }
    const m = all(), k = keyOf(sym, w);
    delete m[k]; m[k] = v;   // newest last
    localStorage.setItem(BY, JSON.stringify(Object.fromEntries(Object.entries(m).slice(-MAX))));
  } catch { /* storage off */ }
}
