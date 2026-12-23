'use client';

/* components/chart/BookLines.tsx — support and resistance from the waiting orders (lib/chart/book, owner 22 Dec 2026). A ladder since 23 Dec
 * 2026 (owner: "these moving up and down doesnt really help"): every price step has a fixed place in the column, the biggest three a side
 * shown as a bubble with their shares (solid bars looked "ugly"); one steady line a side, on the strongest step, with its price on the scale. Its own component
 * so a new book each second never re-renders the pane. The column is left of the candles (owner: "a left column separate from the candles so its clean"). Steps remembered from earlier today are fainter, and kept in this browser per ticker (a reload or another timeframe keeps them). */

import { useEffect, useRef, type RefObject } from 'react';
import type { IPriceLine, ISeriesApi, SeriesType } from 'lightweight-charts';
import { BOOK, Ladder, WallWatch, shares, type Book, type Kept, type LadderView, type Wall } from '@/lib/chart/book';
import { ShapesPrimitive, type Shape } from './primitives';
import { poll } from '@/lib/poll';
import { subscribeBook } from '@/lib/chart/bookFeed';

type S = ISeriesApi<SeriesType>;
const RGB = { b: '34,197,94', a: '239,68,68' };   // support green, resistance red, all lines thin (owner, 22 Dec 2026)
const KEY = 'ctt_book_mem';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
type Mem = { d: string; s: Record<string, Kept[]> };
const read = (): Mem => { try { const m = JSON.parse(localStorage.getItem(KEY) || 'null') as Mem | null; if (m?.d === today() && m.s) return m; } catch { /* start clean */ } return { d: today(), s: {} }; };
const save = (sym: string, k: Kept[]) => { try { const m = read(); m.s[sym] = k; localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage full or blocked: this tab still has them */ } };

/** The column's width. It covers the left edge of the price pane only, so volume and the 3/10 keep the full width (owner, 22 Dec 2026). */
export const BOOK_COL = 44;   // wider wraps the phone's price readout
const GAP = 18, PER_SIDE = 3;   // two bubbles closer than this: only the bigger shows
const NONE: LadderView = { rungs: [], lines: [], scale: 1 };

export default function BookLines({ series, sym, light, bg, tag, active, sample, out, height }: { series: RefObject<S | null>; sym: string; light: boolean; bg: string; tag: (color: string, bg: string) => object; active: boolean; sample?: number | null; out: RefObject<Wall[]>; height: number }) {
  const sel = useRef(active), col = useRef<HTMLDivElement>(null);
  useEffect(() => { sel.current = active; }, [active]);
  useEffect(() => {
    let on: { s: S; prim: ShapesPrimitive; tags: IPriceLine[] } | null = null, shownKey = '', view = NONE;
    const start = sample ? [] : read().s[sym] ?? [], bars = new Map<string, HTMLElement>(), named = new Set<string>();
    let day = today(), watch = new WallWatch(start), ladder = new Ladder(start), memKey = '', walls: Wall[] = [], at = 0, unsub: (() => void) | null = null;
    const clear = () => { bars.clear(); named.clear(); col.current?.replaceChildren(); };
    const off = () => { if (on) { try { on.tags.forEach(l => on!.s.removePriceLine(l)); on.s.detachPrimitive(on.prim); } catch { /* series gone */ } on = null; shownKey = ''; clear(); } };
    /* After every chart draw: each bubble sits on its own price step (the strongest on its line), so it only moves when the chart does. One
       that shows keeps its place until it is down to half of what it takes to appear, or a clearly bigger one needs the room. */
    const place = () => {
      const s = on?.s;
      if (!s) return;
      const strong = new Map(view.lines.map(l => [l.key, l.price])), spots: { key: string; side: 'b' | 'a'; y: number; size: number }[] = [];
      for (const r of view.rungs) {
        const line = strong.get(r.key), k = named.has(r.key) ? 0.5 : 1;
        if (line == null && (r.atPrice || r.size < BOOK.keepShares * k || r.size < view.scale * 0.15 * k)) continue;
        const y = s.priceToCoordinate(line ?? (r.i + 0.5) * r.step);
        if (y != null) spots.push({ key: r.key, side: r.side, y, size: r.size * (line != null ? 100 : named.has(r.key) ? 1.5 : 1) });
      }
      const put: typeof spots = [];
      for (const p of spots.sort((a, b) => b.size - a.size)) if (put.filter(q => q.side === p.side).length < PER_SIDE && put.every(q => Math.abs(q.y - p.y) >= GAP)) put.push(p);
      named.clear(); for (const p of put) { named.add(p.key); const e = bars.get(p.key); if (e) e.style.top = `${p.y}px`; }
      for (const [k, e] of bars) e.style.opacity = named.has(k) ? '1' : '0';
    };
    const draw = () => {
      out.current = walls;   // ⇧P reads the order levels (lib/chart/smartStop pastWall)
      const s = series.current;
      if (on && on.s !== s) off();   // the chart was rebuilt
      if (!s || !col.current) return;
      if (!on) { const prim = new ShapesPrimitive('normal'); prim.onLevels = place; s.attachPrimitive(prim); on = { s, prim, tags: [] }; }
      const strong = new Set(view.lines.map(l => l.key));
      for (const [k, e] of bars) if (!view.rungs.some(r => r.key === k)) { e.remove(); bars.delete(k); }
      for (const r of view.rungs) {
        let e = bars.get(r.key);
        if (!e) {
          e = document.createElement('div'); e.style.opacity = '0'; e.style.transition = 'opacity 400ms';
          e.className = 'absolute inset-x-1 flex h-4 -translate-y-1/2 items-center justify-center rounded-full border text-[10px] font-semibold leading-none tracking-tight tabular-nums';
          col.current.append(e); bars.set(r.key, e);
        }
        const k = (strong.has(r.key) ? 1.6 : 1) * (r.earlier ? 0.5 : 1);
        e.textContent = shares(r.shown);
        e.style.background = `rgba(${RGB[r.side]},${0.08 * k})`; e.style.borderColor = `rgba(${RGB[r.side]},${0.28 * k})`;
        e.style.color = `rgba(${light ? (r.side === 'b' ? '21,128,61' : '185,28,28') : (r.side === 'b' ? '74,222,128' : '248,113,113')},${r.earlier ? 0.5 : strong.has(r.key) ? 0.95 : 0.75})`;
      }
      const shapes: Shape[] = view.lines.map(l => ({ kind: 'level', p: l.price, rgb: RGB[l.side], faint: l.earlier })), key = JSON.stringify(shapes);
      if (key === shownKey) { place(); return; }
      shownKey = key;
      on.prim.set(shapes);
      place();
      // The price: a quiet tag on the scale, like the other levels' (owner, 22 Dec 2026: "move the price to here").
      for (const l of on.tags) s.removePriceLine(l);
      on.tags = view.lines.map(l => { const color = `rgb(${RGB[l.side]})`; return s.createPriceLine({ price: l.price, color, lineVisible: false, lineWidth: 1, axisLabelVisible: true, title: '', ...tag(color, bg) }); });
    };
    const feed = (b: Book) => {
      at = Date.now();
      if (day !== today()) { day = today(); watch = new WallWatch(); ladder = new Ladder(); }
      walls = watch.next(b, at); view = ladder.next(b, at); draw();
      const kept = watch.memory(), k = JSON.stringify(kept);
      if (!sample && k !== memKey) { memKey = k; save(sym, kept); }
    };
    const tick = () => {
      if (sample) {
        const c = (d: number) => Math.round(sample * (1 + d / 37) * 100) / 100, k = (n: number) => Math.round(n * (0.85 + 0.3 * Math.random()));   // sizes that flicker, as the real ones do
        feed({ b: [[c(-0.01), 900], [c(-0.12), k(6200)], [c(-0.16), k(500)], [c(-0.22), k(12000)], [c(-0.31), k(3300)], [c(-0.42), k(25000)], [c(-0.55), k(3200)]], a: [[c(0.01), 700], [c(0.05), k(2500)], [c(0.11), k(20000)], [c(0.2), k(1800)], [c(0.3), k(48000)], [c(0.43), k(2900)]] });
        return;
      }
      unsub ??= subscribeBook(sym, b => { if (b) feed(b); else at = Date.now(); }, () => sel.current);   // one feed per ticker, shared by the charts
      if ((walls.length || view.rungs.length) && Date.now() - at > BOOK.staleMs) { walls = []; view = NONE; watch.pause(); ladder.pause(); }
      draw();
    };
    // A short wait, so flicking through tickers opens nothing.
    const first = setTimeout(tick, 700), every = poll(tick, 1000);
    return () => { clearTimeout(first); every(); unsub?.(); off(); out.current = []; };
  }, [series, sym, light, bg, tag, sample, out]);
  return <div ref={col} aria-hidden className="pointer-events-none absolute left-0 top-0 z-10 select-none overflow-hidden" style={{ height, width: BOOK_COL, background: bg }} />;
}
