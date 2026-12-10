/* lib/broker/wbEvents.ts — Webull's trade-events stream turned into the Trade panel's position messages (owner, 10 Dec 2026: "add the
 * Webull live order stream so stops update faster"). Webull pushes order events, not positions: { symbol, side, qty, filled_qty,
 * filled_price, client_order_id, scene_type, order_status, ... } (developer.webull.com reference/custom/subscribe-trade-events).
 * scene_type: FILLED (part filled), FINAL_FILLED (all filled), PLACE_FAILED, MODIFY_SUCCESS / _FAILED, CANCEL_SUCCESS / _FAILED.
 *
 * The book starts from one positions read when the stream opens, then each fill moves it: BUY adds, SELL / SHORT take away. Only
 * the shares not yet counted for that order are applied (filled_qty is taken as the order's running total, and FINAL_FILLED as the
 * whole order), so a repeated event changes nothing. The panel shows the result at once and its own reads take over when Webull's
 * position list catches up. */

import type { LivePos } from './streamParse';

type Row = Record<string, unknown>;
const num = (v: unknown) => { const n = Number(v); return v == null || v === '' || !Number.isFinite(n) ? null : n; };

/** One SSE frame's data → the order event inside it, or null. The frame's `payload` is a JSON string (decoded a second time). */
export function orderEvent(data: string): Row | null {
  let f: Row;
  try { f = JSON.parse(data) as Row; } catch { return null; }
  if (num(f.eventType) !== 1024) return null;
  const p = f.payload;
  if (p && typeof p === 'object') return p as Row;
  if (typeof p !== 'string' || !p) return null;
  try { const o = JSON.parse(p); return o && typeof o === 'object' ? (o as Row) : null; } catch { return null; }
}

export class WbBook {
  private pos = new Map<string, { qty: number; avg: number | null }>();
  private applied = new Map<string, number>();   // client_order_id → shares already counted

  constructor(start: { symbol: string; qty: number; avg: number | null }[] = []) {
    for (const p of start) if (p.qty) this.pos.set(p.symbol, { qty: p.qty, avg: p.avg });
  }

  /** An order event → the message for the panel: a position (or `gone`) after a fill, `refresh` for anything else worth a read
   *  (cancelled, moved, refused), null for nothing. */
  apply(e: Row): (LivePos & { refresh?: boolean }) | null {
    const symbol = String(e.symbol ?? '').toUpperCase();
    if (!symbol) return null;
    const scene = String(e.scene_type ?? '').toUpperCase(), side = String(e.side ?? '').toUpperCase();
    if (scene !== 'FILLED' && scene !== 'FINAL_FILLED') {
      return /CANCEL|MODIFY|FAIL/.test(scene) || /CANCEL|FAIL/.test(String(e.order_status ?? '').toUpperCase()) ? { symbol, qty: null, last: null, pl: null, refresh: true } : null;
    }
    const id = String(e.client_order_id ?? e.order_id ?? ''), before = id ? this.applied.get(id) ?? 0 : 0;
    const total = scene === 'FINAL_FILLED' ? num(e.qty) ?? num(e.filled_qty) : num(e.filled_qty);
    if (total == null) return null;
    const add = total - before;
    if (!(add > 0)) return null;
    if (id) this.applied.set(id, total);
    const sign = side === 'BUY' ? 1 : side === 'SELL' || side === 'SHORT' ? -1 : 0;
    if (!sign) return null;
    const was = this.pos.get(symbol) ?? { qty: 0, avg: null }, price = num(e.filled_price);
    const qty = Math.round((was.qty + sign * add) * 1e6) / 1e6;
    // Average: a fill that adds to the position (or opens it) blends in; one that reduces it leaves the average alone.
    const adds = was.qty === 0 || Math.sign(was.qty) === sign;
    const avg = qty === 0 ? null : adds && price != null ? (was.avg != null && was.qty ? (was.avg * Math.abs(was.qty) + price * add) / Math.abs(qty) : price) : Math.sign(qty) !== Math.sign(was.qty) ? price : was.avg;
    if (qty === 0) { this.pos.delete(symbol); return { symbol, qty: 0, last: price, pl: null, gone: true }; }
    this.pos.set(symbol, { qty, avg });
    return { symbol, qty, last: price, pl: null, avg };
  }
}
