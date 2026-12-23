/* lib/chart/book.ts — support and resistance from the orders waiting in the book (owner, 22 Dec 2026: "I want this data levels in TD",
 * "add what you can", "I want to see support and resistance orders", then a picture of Atlas's 10-cent steps with "yellow and red line").
 * Pure. Shares are added up in steps (10 cents at $37); below price = support (green), above = resistance (red).
 * TradeStation's plan sends ~9 prices a side (~0.7%), not the full book, so a big step price moves away from is REMEMBERED, marked
 * "earlier", until price comes back and it is gone, or trades through it. The cut-offs are mine, untested as a signal. */

export type Level = [price: number, size: number];
export interface Book { b: Level[]; a: Level[] }
export interface Wall { key: string; side: 'b' | 'a'; price: number; size: number; earlier: boolean }
/** A step worth remembering: where its line sits and how many shares it had. */
export interface Kept { side: 'b' | 'a'; i: number; step: number; price: number; size: number }

export const BOOK = { minShares: 500, keepShares: 2000, holdMs: 3000, keepMs: 15_000, staleMs: 20_000, nearPct: 0.1, farPct: 5, maxKept: 12 };

const n = (v: unknown) => { const x = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(x) && x > 0 ? x : null; };

/** One TradeStation market-depth message as [price, shares] lists; null when it isn't a book. */
export function slimBook(o: Record<string, unknown>): Book | null {
  if (!Array.isArray(o.Bids) && !Array.isArray(o.Asks)) return null;
  const side = (rows: unknown): Level[] => (Array.isArray(rows) ? rows : []).flatMap((r: Record<string, unknown>) => { const p = n(r?.Price), s = n(r?.TotalSize); return p && s ? [[p, s] as Level] : []; });
  return { b: side(o.Bids), a: side(o.Asks) };
}

/** The size of a step: about 0.2-0.5% of price, a round number (10 cents at $37). */
export function stepFor(price: number): number {
  return [0.01, 0.02, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10].find(s => s >= price * 0.002) ?? 25;
}

export class WallWatch {
  private since = new Map<string, number>();
  private kept = new Map<string, Kept>();
  private drawn: { b: string[]; a: string[] } = { b: [], a: [] };
  constructor(kept: Kept[] = []) { for (const k of kept) this.kept.set(`${k.side}${k.i}`, k); }
  memory(): Kept[] { return [...this.kept.values()]; }
  /** The feed paused: big orders must prove themselves again; the remembered ones stay. */
  pause(): void { this.since.clear(); }

  next(book: Book, now: number): Wall[] {
    if (!book.b.length || !book.a.length) return [];
    const bid = Math.max(...book.b.map(r => r[0])), ask = Math.min(...book.a.map(r => r[0])), mid = (bid + ask) / 2, step = stepFor(mid);
    for (const [k, v] of this.kept) if (v.step !== step) this.kept.delete(k);   // the steps changed size: old ones don't line up
    const out: Wall[] = [], live = new Set<string>();
    for (const side of ['b', 'a'] as const) {
      const rows = book[side], far = side === 'b' ? Math.min(...rows.map(r => r[0])) : Math.max(...rows.map(r => r[0]));
      const now_ = new Map<string, { i: number; size: number; price: number; best: number }>();
      for (const [price, size] of rows) {
        const gap = Math.abs(price - mid) / mid * 100;
        if (gap < BOOK.nearPct || gap > BOOK.farPct) continue;   // the quote itself, or a stray order nowhere near the chart: not a level
        const i = Math.floor(price / step + 1e-6), key = `${side}${i}`, x = now_.get(key) ?? { i, size: 0, price, best: 0 };
        x.size += size; if (size > x.best) { x.best = size; x.price = price; }
        now_.set(key, x);
      }
      for (const [key, v] of this.kept) {
        if (v.side !== side) continue;
        const lo = v.i * step, hi = lo + step, past = side === 'b' ? mid < lo : mid > hi;
        const inView = side === 'b' ? far <= lo + 1e-6 : far >= hi - 0.011;   // the whole step is in the book: believe the book
        const x = now_.get(key);
        if (past || (inView && (x?.size ?? 0) < BOOK.keepShares * 0.5)) this.kept.delete(key);
      }
      const cand: Wall[] = [];
      for (const [key, x] of now_) {
        if (x.size < BOOK.minShares) continue;
        live.add(key);
        if (!this.since.has(key)) this.since.set(key, now);
        const age = now - this.since.get(key)!, old = this.kept.get(key);
        if (age >= BOOK.keepMs && x.size >= BOOK.keepShares && x.size >= (old?.size ?? 0) * 0.5) this.kept.set(key, { side, i: x.i, step, price: x.price, size: x.size });
        if (age >= BOOK.holdMs) cand.push({ key, side, price: x.price, size: x.size, earlier: false });
      }
      for (const [key, v] of this.kept) if (v.side === side && !cand.some(c => c.key === key)) cand.push({ key, side, price: v.price, size: v.size, earlier: true });
      /* Two levels a side (owner, 22 Dec 2026: "show two levels for each"): the NEAREST big one, which moves with price, and the BIGGEST of the
         rest, so a wall further out is never hidden (2.6K at 36.12 was drawn while Atlas had 95K at 36). With none big, the two biggest.
         Drawn ones hold on: the near one down to half the size, the big one until another is half as big again, so they don't jump about. */
      const was = this.drawn[side], held = (c: Wall) => was.includes(c.key), dist = (c: Wall) => Math.abs(c.price - mid), bySize = (x: Wall, y: Wall) => y.size * (held(y) ? 1.5 : 1) - x.size * (held(x) ? 1.5 : 1);
      const first = cand.filter(c => c.size >= BOOK.keepShares / (held(c) ? 2 : 1)).sort((x, y) => dist(x) - dist(y))[0] ?? [...cand].sort(bySize)[0];
      const second = cand.filter(c => c !== first).sort(bySize)[0];
      /* And the biggest one further out than both (owner, 23 Dec 2026: "add the bigger levels further away"), remembered ones too. */
      const edge = Math.max(first ? dist(first) : 0, second ? dist(second) : 0), rest = cand.filter(c => c !== first && c !== second);
      const far3 = rest.filter(c => dist(c) > edge && c.size >= BOOK.keepShares / (held(c) ? 2 : 1)).sort(bySize)[0]
        ?? rest.sort(bySize)[0];   // none out there: the next biggest, so there are three whenever the book has three (owner: "I only see two per side")
      const picks = [first, second, far3].filter(Boolean).sort((x, y) => dist(x) - dist(y));
      this.drawn[side] = picks.map(c => c.key);
      out.push(...picks);
    }
    for (const k of this.since.keys()) if (!live.has(k)) this.since.delete(k);
    while (this.kept.size > BOOK.maxKept) this.kept.delete([...this.kept].sort((x, y) => x[1].size - y[1].size)[0][0]);
    return out;
  }
}

export const shares = (s: number) => (s >= 1e6 ? `${(s / 1e6).toFixed(1)}M` : s >= 1000 ? `${(s / 1000).toFixed(s >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K` : String(s));
