/* lib/broker/streamParse.ts — TradeStation's streams are JSON objects one after another, cut anywhere by the network. Pure. */

export class JsonObjects {
  private buf = '';
  push(text: string): Record<string, unknown>[] {
    this.buf += text;
    const out: Record<string, unknown>[] = [];
    let depth = 0, start = -1, str = false, esc = false, used = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const ch = this.buf[i];
      if (str) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') str = false; continue; }
      if (ch === '"') str = true;
      else if (ch === '{') { if (depth++ === 0) start = i; }
      else if (ch === '}' && depth > 0 && --depth === 0) {
        try { out.push(JSON.parse(this.buf.slice(start, i + 1)) as Record<string, unknown>); } catch { /* skip it */ }
        used = i + 1;
      }
    }
    this.buf = this.buf.slice(used);
    if (this.buf.length > 200_000) this.buf = '';
    return out;
  }
}

const num = (v: unknown) => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
export interface LivePos { symbol: string; qty: number | null; last: number | null; pl: number | null; avg?: number | null; gone?: boolean }
/** TradeStation's position stream names a closed position by its PositionID alone ({ PositionID, Deleted: true }, no Symbol), so a
 *  stop that fills was dropped as nameless and the panel waited for its slow reads (owner, 10 Dec 2026: "when stops get hit, its
 *  delayed"). This remembers each PositionID's ticker from the earlier messages and puts it back on the deletion. */
export class PositionNames {
  private names = new Map<string, string>();
  fill(o: Record<string, unknown>): Record<string, unknown> {
    const id = o.PositionID != null ? String(o.PositionID) : '', sym = String(o.Symbol ?? '');
    if (id && sym) { this.names.set(id, sym); return o; }
    if (id && !sym && this.names.has(id)) return { ...o, Symbol: this.names.get(id) };
    return o;
  }
}

/** A position message, slimmed; null for heartbeats, status and error messages. */
export function slimPosition(o: Record<string, unknown>): LivePos | null {
  const symbol = String(o.Symbol ?? '').toUpperCase();
  if (!symbol) return null;
  if (o.Deleted === true || o.Deleted === 'true') return { symbol, qty: 0, last: null, pl: null, gone: true };
  const q = num(o.Quantity);
  return { symbol, qty: q == null ? null : /short/i.test(String(o.LongShort)) ? -Math.abs(q) : q, last: num(o.Last), pl: num(o.UnrealizedProfitLoss), avg: num(o.AveragePrice) };
}

/** The forming 1-minute bar → its last price, stamped inside that minute (so a trade at :59.9 never lands in the next candle). Null
 *  for history, heartbeats, errors, and a bar that is not the current minute's (halted, quiet or delayed data). */
export function slimBar(o: Record<string, unknown>, now: number): { p: number; t: number } | null {
  if (String(o.BarStatus ?? '') !== 'Open') return null;
  const p = num(o.Close), end = num(o.Epoch);   // Epoch: the minute's end
  if (p == null || p <= 0 || end == null || now - end > 90_000 || end - now > 120_000) return null;
  return { p, t: Math.max(end - 60_000, Math.min(end - 1, now)) };
}
