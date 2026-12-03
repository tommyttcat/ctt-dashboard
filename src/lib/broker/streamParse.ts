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
export interface LivePos { symbol: string; qty: number | null; last: number | null; pl: number | null; gone?: boolean }
/** A position message, slimmed; null for heartbeats, status and error messages. */
export function slimPosition(o: Record<string, unknown>): LivePos | null {
  const symbol = String(o.Symbol ?? '').toUpperCase();
  if (!symbol) return null;
  if (o.Deleted === true || o.Deleted === 'true') return { symbol, qty: 0, last: null, pl: null, gone: true };
  const q = num(o.Quantity);
  return { symbol, qty: q == null ? null : /short/i.test(String(o.LongShort)) ? -Math.abs(q) : q, last: num(o.Last), pl: num(o.UnrealizedProfitLoss) };
}

export interface LiveQuote { symbol: string; last: number | null; t: number | null; delayed: boolean | null }
/** A quote message, slimmed. After the first, TradeStation sends only what changed, so `last` is null when no trade came. */
export function slimQuote(o: Record<string, unknown>): LiveQuote | null {
  const symbol = String(o.Symbol ?? '').toUpperCase();
  if (!symbol || 'Error' in o) return null;
  const last = num(o.Last), tt = o.TradeTime ? Date.parse(String(o.TradeTime)) : NaN;
  const f = o.MarketFlags as { IsDelayed?: unknown } | undefined;
  return { symbol, last: last != null && last > 0 ? last : null, t: Number.isFinite(tt) ? tt : null, delayed: f && 'IsDelayed' in f ? f.IsDelayed === true || f.IsDelayed === 'true' : null };
}
