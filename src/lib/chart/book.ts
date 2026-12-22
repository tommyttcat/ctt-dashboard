/* lib/chart/book.ts — which resting orders are worth a line on the chart (owner, 22 Dec 2026: "I want this data levels in TD", then
 * "add what you can"). Pure. TradeStation's plan sent ~9 prices a side for SOXL, not the full book, so these are the biggest orders
 * NEAR price, never "the" walls. With the full-depth packages the same rules see further. The cut-offs are mine, untested as a signal. */

export type Level = [price: number, size: number];
export interface Book { b: Level[]; a: Level[] }
export interface Wall { side: 'b' | 'a'; price: number; size: number }

export const BOOK = { perSide: 2, minShares: 1000, times: 3, holdMs: 3000, staleMs: 20_000 };   // 3× the side's middle size, there for 3 s
const STAY = 0.6;   // once drawn, a line stays until it falls under 60% of the bar it had to clear (stops flicker)

const n = (v: unknown) => { const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(x) && x > 0 ? x : null; };

/** One TradeStation market-depth message as [price, shares] lists; null when it isn't a book. */
export function slimBook(o: Record<string, unknown>): Book | null {
  if (!Array.isArray(o.Bids) && !Array.isArray(o.Asks)) return null;
  const side = (rows: unknown): Level[] => (Array.isArray(rows) ? rows : []).flatMap((r: Record<string, unknown>) => { const p = n(r?.Price), s = n(r?.TotalSize); return p && s ? [[p, s] as Level] : []; });
  return { b: side(o.Bids), a: side(o.Asks) };
}

/** Remembers how long each big order has been there. Feed it every book; it answers the lines to draw. */
export class WallWatch {
  private since = new Map<string, number>();
  private shown = new Set<string>();
  next(book: Book, now: number): Wall[] {
    const out: Wall[] = [], live = new Set<string>();
    for (const side of ['b', 'a'] as const) {
      const rows = book[side];
      if (rows.length < 3) continue;   // too few prices to call one big
      const sizes = rows.map(r => r[1]).sort((x, y) => x - y), mid = sizes[Math.floor((sizes.length - 1) / 2)];
      const bar = Math.max(BOOK.minShares, mid * BOOK.times);
      const big = rows.map(([price, size]) => ({ side, price, size, key: `${side}${price}` })).filter(r => r.size >= (this.shown.has(r.key) ? bar * STAY : bar));
      for (const r of big) { live.add(r.key); if (!this.since.has(r.key)) this.since.set(r.key, now); }
      out.push(...big.filter(r => now - this.since.get(r.key)! >= BOOK.holdMs).sort((x, y) => y.size - x.size).slice(0, BOOK.perSide).map(({ side, price, size }) => ({ side, price, size })));
    }
    for (const k of this.since.keys()) if (!live.has(k)) this.since.delete(k);
    this.shown = new Set(out.map(w => `${w.side}${w.price}`));
    return out;
  }
}

export const shares = (s: number) => (s >= 1e6 ? `${(s / 1e6).toFixed(1)}M` : s >= 1000 ? `${(s / 1000).toFixed(s >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K` : String(s));
export const wallTitle = (w: Wall) => `${w.side === 'b' ? 'Bids' : 'Asks'} ${shares(w.size)}`;
export const wallWidth = (w: Wall): 1 | 2 | 3 => (w.size >= 25_000 ? 3 : w.size >= 5000 ? 2 : 1);
