/* lib/chart/fills.ts — spots an order filling: the share count of a position changed (owner, 3 Dec 2026: "when an order is executed,
 * it should make a sound"). Fed by the broker's position stream (about a second) and by the Trade panel's 15-second read. Pure.
 *
 * The first read only sets the starting point. A read that began before the stream's newest word on a stock is older news and is
 * ignored; a stock that is simply missing from a read counts as sold only when the next read agrees (one bad answer must not ring). */

export type Fill = { symbol: string; dir: 'buy' | 'sell' };
const STALE_MS = 4_000;

export class FillWatch {
  private qty = new Map<string, number>();
  private streamAt = new Map<string, number>();
  private missing = new Set<string>();
  private ready = false;

  private set(symbol: string, q: number): Fill | null {
    const was = this.qty.get(symbol) ?? 0;
    if (q) this.qty.set(symbol, q); else this.qty.delete(symbol);
    return q === was ? null : { symbol, dir: q > was ? 'buy' : 'sell' };
  }
  /** One position from the stream. */
  stream(symbol: string, q: number | null, now: number): Fill | null {
    if (q == null || !this.ready) return null;
    this.streamAt.set(symbol, now);
    this.missing.delete(symbol);
    return this.set(symbol, q);
  }
  /** Every position, from a whole read. */
  all(list: { symbol: string; qty: number | null }[], now: number): Fill[] {
    const got = new Map(list.filter(p => p.qty != null).map(p => [p.symbol, p.qty as number]));
    if (!this.ready) { this.ready = true; got.forEach((q, s) => { if (q) this.qty.set(s, q); }); return []; }
    const out: Fill[] = [], fresh = (s: string) => now - (this.streamAt.get(s) ?? 0) < STALE_MS;
    for (const [s, q] of got) { this.missing.delete(s); if (!fresh(s)) { const f = this.set(s, q); if (f) out.push(f); } }
    for (const s of [...this.qty.keys()]) {
      if (got.has(s) || fresh(s)) continue;
      if (!this.missing.has(s)) { this.missing.add(s); continue; }
      this.missing.delete(s);
      const f = this.set(s, 0);
      if (f) out.push(f);
    }
    return out;
  }
}

/** Spots a moved stop: the working stop of a held position is at a new price (owner, 3 Dec 2026: "noise should happen when moving stop
 *  too"), however it was moved — ⇧P, a drag, ⇧T's trailing, another device. A stop being replaced is gone for a moment: the last price
 *  is kept until a new one shows. A position's first stop is not a move. Pure. */
export class StopWatch {
  private at = new Map<string, string>();
  all(positions: { symbol: string; qty: number | null }[], orders: { symbol: string; side: string; type: string; stop: number | null; status: string }[]): { symbol: string; key: string }[] {
    const out: { symbol: string; key: string }[] = [], held = new Map(positions.filter(p => p.qty).map(p => [p.symbol, p.qty as number]));
    for (const s of [...this.at.keys()]) if (!held.has(s)) this.at.delete(s);
    for (const [s, q] of held) {
      const stops = orders.filter(o => o.symbol === s && o.side === (q > 0 ? 'sell' : 'buy') && (o.type === 'stop' || o.type === 'stop_limit') && o.status !== 'pending_cancel' && o.stop != null).map(o => (o.stop as number).toFixed(4)).sort().join(',');
      if (!stops) continue;
      const was = this.at.get(s);
      this.at.set(s, stops);
      if (was && was !== stops) out.push({ symbol: s, key: `${s}|${stops}` });
    }
    return out;
  }
}
