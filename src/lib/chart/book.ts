/* lib/chart/book.ts — support and resistance from the orders waiting in the book (owner, 22 Dec 2026: "I want this data levels in TD",
 * "add what you can", "I want to see support and resistance orders", then a picture of Atlas's 10-cent steps with "yellow and red line").
 * Pure. Shares are added up in steps (10 cents at $37); below price = support (green), above = resistance (red).
 * TradeStation's plan sends ~9 prices a side (~0.7%), not the full book, so a big step price moves away from is REMEMBERED, marked
 * "earlier", until price comes back and it is gone, or trades through it. The cut-offs are mine, untested as a signal. */

export type Level = [price: number, size: number];
export interface Book { b: Level[]; a: Level[] }
export interface Wall { key: string; side: 'b' | 'a'; price: number; size: number; earlier: boolean; small?: boolean }   // small: a smaller bar of the ladder, for the smart stop's later steps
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

/* ---- The ladder (owner, 23 Dec 2026: "these moving up and down doesnt really help. we need a better viewing system") ----
 * Every price step keeps its own place and only its bar grows or shrinks, evened out over several seconds. One line a side, on the strongest
 * step: its price is fixed when it is picked, and it stays until the orders are mostly gone, price trades through, or another step has been
 * half as big again for a while. */
export interface Rung { key: string; side: 'b' | 'a'; i: number; step: number; price: number; size: number; shown: number; earlier: boolean; atPrice: boolean }
export interface LadderLine { key: string; side: 'b' | 'a'; price: number; earlier: boolean }
export interface LadderView { rungs: Rung[]; lines: LadderLine[]; scale: number }
export const LADDER = { smoothMs: 6000, minShares: 300, lineAge: 8000, takeover: 1.5, takeoverMs: 15_000, letGo: 0.4, forgetMs: 30 * 60_000, relabel: 0.15, floor: 5000 };
type R0 = { side: 'b' | 'a'; i: number; size: number; shown: number; price: number; born: number; seen: number; earlier: boolean };

export class Ladder {
  private rows = new Map<string, R0>();
  private held: { b: { key: string; price: number; peak: number } | null; a: { key: string; price: number; peak: number } | null } = { b: null, a: null };
  private rival: { b: { key: string; at: number } | null; a: { key: string; at: number } | null } = { b: null, a: null };
  private step = 0; private last = 0; private scale = 0; private fresh = true;
  constructor(private kept: Kept[] = []) {}
  /** The feed paused: the next book is taken as it is, not eased in from an old one. */
  pause(): void { this.last = 0; this.fresh = true; }

  next(book: Book, now: number): LadderView {
    if (!book.b.length || !book.a.length) return { rungs: [], lines: [], scale: LADDER.floor };
    const bid = Math.max(...book.b.map(r => r[0])), ask = Math.min(...book.a.map(r => r[0])), mid = (bid + ask) / 2;
    if (!this.step || stepFor(mid * 1.05) === stepFor(mid * 0.95) && stepFor(mid) !== this.step) {   // near a change of step size: keep the one in use
      this.step = stepFor(mid); this.rows.clear(); this.held = { b: null, a: null };
      for (const k of this.kept) if (k.step === this.step) this.rows.set(`${k.side}${k.i}`, { side: k.side, i: k.i, size: k.size, shown: k.size, price: k.price, born: now, seen: now, earlier: true });
      this.kept = [];
    }
    const step = this.step, ease = this.fresh ? 1 : 1 - Math.exp(-Math.min(now - this.last, 10_000) / LADDER.smoothMs);
    const lines: LadderLine[] = [];
    for (const side of ['b', 'a'] as const) {
      const s = side === 'b' ? -1 : 1, rows = book[side].filter(r => Math.abs(r[0] - mid) / mid * 100 <= BOOK.farPct).sort((x, y) => s * (x[0] - y[0]));
      // How far the book reaches without a hole; a stray order beyond it doesn't mean the prices between are empty.
      let far = rows[0]?.[0] ?? mid;
      for (const [p] of rows) { if (Math.abs(p - far) > 3 * step) break; far = p; }
      const live = new Map<string, { i: number; size: number; price: number; best: number }>();
      for (const [price, size] of rows) {
        const i = Math.floor(price / step + 1e-6), key = `${side}${i}`, x = live.get(key) ?? { i, size: 0, price, best: 0 };
        x.size += size; if (size > x.best) { x.best = size; x.price = price; }
        live.set(key, x);
      }
      for (const [key, x] of live) if (!this.rows.has(key)) this.rows.set(key, { side, i: x.i, size: this.fresh ? x.size : 0, shown: 0, price: x.price, born: now, seen: now, earlier: false });
      for (const [key, r] of this.rows) {
        if (r.side !== side) continue;
        const lo = r.i * step, hi = lo + step, x = live.get(key)?.size ?? 0;
        const past = side === 'b' ? mid < lo : mid > hi, inView = side === 'b' ? far <= lo + 1e-6 : far >= hi - 0.011;
        // Traded through: gone at once, not only when price has left the whole step (owner, 23 Dec 2026: "should the orders clear if price goes past it?").
        if (past || (!live.has(key) && s * (r.price - mid) < 0)) { this.rows.delete(key); continue; }
        if (inView || x >= r.size) { r.size += (x - r.size) * ease; r.seen = now; r.earlier = false; if (live.has(key)) r.price = live.get(key)!.price; }
        else r.earlier = x < r.size * 0.5;   // out of the feed's reach: what it last had stays, fainter
        if ((r.size < 100 && !x) || now - r.seen > LADDER.forgetMs) { this.rows.delete(key); continue; }
        if (Math.abs(r.size - r.shown) > r.shown * LADDER.relabel) r.shown = r.size;
      }
      // The strongest step's line. A step only remembered counts for half.
      const weight = (r: R0) => r.size * (r.earlier ? 0.5 : 1);
      const best = [...this.rows].filter(([, r]) => r.side === side && r.size >= BOOK.keepShares && (this.fresh || now - r.born >= LADDER.lineAge)).sort((x, y) => weight(y[1]) - weight(x[1]))[0];
      let h = this.held[side];
      const hr = h && this.rows.get(h.key);
      if (h && (!hr || hr.size < h.peak * LADDER.letGo || s * (h.price - mid) < 0)) h = null;
      if (h && hr && best && best[0] !== h.key && weight(best[1]) >= weight(hr) * LADDER.takeover) {
        if (this.rival[side]?.key !== best[0]) this.rival[side] = { key: best[0], at: now };
        if (now - this.rival[side]!.at >= LADDER.takeoverMs) h = null;
      } else this.rival[side] = null;
      if (!h && best) { h = { key: best[0], price: best[1].price, peak: best[1].size }; this.rival[side] = null; }
      if (h) { const r = this.rows.get(h.key)!; h.peak = Math.max(h.peak * 0.999, r.size); lines.push({ key: h.key, side, price: h.price, earlier: r.earlier }); }
      this.held[side] = h;
    }
    this.last = now; this.fresh = false;
    const top = Math.max(LADDER.floor, ...[...this.rows.values()].map(r => r.size));
    if (top > this.scale || top < this.scale * 0.6) this.scale = top;   // the ruler holds still too
    const at = Math.floor(mid / step + 1e-6);
    return { lines, scale: this.scale, rungs: [...this.rows].filter(([, r]) => r.size >= LADDER.minShares).map(([key, r]) => ({ key, side: r.side, i: r.i, step, price: r.price, size: r.size, shown: Math.round(r.shown), earlier: r.earlier, atPrice: r.i === at })) };
  }
}

/** The levels the smart stop reads: the smaller bars (`small`) and the ones that stand out on the chart, at most three a side, each at least a third of that side's
 *  biggest (until 23 Dec 2026 it read WallWatch's own picks, which could differ from the bars drawn). A lined one is at its line. */
export function bigLevels(v: LadderView): Wall[] {
  const at = new Map(v.lines.map(l => [l.key, l.price])), out: Wall[] = [];
  for (const side of ['b', 'a'] as const) {
    const of = v.rungs.filter(r => r.side === side && r.size >= BOOK.keepShares && (!r.atPrice || at.has(r.key))).sort((x, y) => y.size - x.size);
    out.push(...of.filter(r => r.size >= of[0].size / 3).slice(0, 3).map(r => ({ key: r.key, side, price: at.get(r.key) ?? r.price, size: r.shown, earlier: r.earlier })));
  }
  const big = new Set(out.map(w => w.key));
  for (const r of v.rungs) if (!big.has(r.key) && !r.atPrice && r.size >= BOOK.minShares) out.push({ key: r.key, side: r.side, price: r.price, size: r.shown, earlier: r.earlier, small: true });
  return out;
}

export const shares = (s: number) => (s >= 1e6 ? `${(s / 1e6).toFixed(1)}M` : s >= 1000 ? `${(s / 1000).toFixed(s >= 10_000 ? 0 : 1).replace(/\.0$/, '')}K` : String(s));
