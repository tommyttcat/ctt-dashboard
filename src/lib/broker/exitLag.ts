/* lib/broker/exitLag.ts — TradeStation's positions list trails an exit fill by seconds (owner, 10 Dec 2026: stops and flattens
 * "still way too slow … order clearing"; logs: 8 reads over 8 s after a market flatten, nothing changed). The order list shows the
 * fill first, so the Trade panel takes the fill off the position itself until the list catches up. Pure, client side.
 *
 * It only acts when it can see the lag: the list's quantity is the same as in the read just before the fill first appeared. If the
 * list had already moved by then, nothing is changed, so it can never take shares off twice or hide a position the list has
 * already updated. Exits only (a sell off a long, a buy off a short), never past flat; a fill older than the server's 60 s window
 * or a list that moves ends the correction. A page opened in the middle of a lag changes nothing (no read before). */

export type Fill = { id: string; symbol: string; side: 'buy' | 'sell'; qty: number; at: number };

export class ExitLag {
  private prev: Map<string, number> | null = null;
  private seen = new Set<string>();
  private lag = new Map<string, { sym: string; delta: number; base: number }>();

  /** list: symbol → signed quantity as the server sent it; fills: its recent fills. Returns symbol → corrected quantity, only for
   *  the symbols still lagging (0 = flat). */
  apply(list: Map<string, number>, fills: Fill[]): Map<string, number> {
    const ids = new Set(fills.map(f => f.id));
    for (const f of fills) {
      if (this.seen.has(f.id)) continue;
      this.seen.add(f.id);
      if (!this.prev || !(f.qty > 0)) continue;
      const before = this.prev.get(f.symbol) ?? 0, now = list.get(f.symbol) ?? 0;
      const exits = (before > 0 && f.side === 'sell') || (before < 0 && f.side === 'buy');
      if (exits && now === before) this.lag.set(f.id, { sym: f.symbol, delta: f.side === 'sell' ? -f.qty : f.qty, base: before });
    }
    for (const id of this.seen) if (!ids.has(id)) this.seen.delete(id);
    for (const [id, l] of this.lag) if ((list.get(l.sym) ?? 0) !== l.base || !ids.has(id)) this.lag.delete(id);
    this.prev = list;
    const out = new Map<string, number>();
    for (const l of this.lag.values()) {
      const n = (out.get(l.sym) ?? l.base) + l.delta;
      out.set(l.sym, Math.sign(n) === Math.sign(l.base) ? n : 0);
    }
    return out;
  }
}
