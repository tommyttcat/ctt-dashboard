'use client';

/* components/chart/BookLines.tsx — support and resistance from the waiting orders (lib/chart/book, owner 22 Dec 2026). A ladder since 23 Dec
 * 2026 (owner: "these moving up and down doesnt really help"): every price step has a fixed place in the column and its bar grows or shrinks
 * there; one steady line a side, on the strongest step, with its price on the scale. Its own component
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
const GAP = 12;   // two counts closer than this: only the bigger is written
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
    /* After every chart draw: each bar sits on its own price step, so it only moves when the chart does. */
    const place = () => {
      const s = on?.s;
      if (!s) return;
      const strong = new Set(view.lines.map(l => l.key)), spots: { key: string; y: number; size: number }[] = [];
      for (const r of view.rungs) {
        const e = bars.get(r.key); if (!e) continue;
        const top = s.priceToCoordinate((r.i + 1) * r.step), low = s.priceToCoordinate(r.i * r.step);
        if (top == null || low == null || (r.atPrice && !strong.has(r.key))) { e.style.display = 'none'; continue; }
        const y = Math.min(top, low), h = Math.abs(low - top);
        e.style.display = 'block'; e.style.top = `${y + (h > 4 ? 0.5 : 0)}px`; e.style.height = `${Math.max(1.5, h - (h > 4 ? 1 : 0))}px`;
        if (strong.has(r.key) || (r.shown >= BOOK.keepShares && r.shown >= view.scale * 0.2)) spots.push({ key: r.key, y: y + h / 2, size: r.shown * (strong.has(r.key) ? 100 : named.has(r.key) ? 1.4 : 1) });
      }
      // A count only where there is room, the bigger first.
      const put: number[] = []; named.clear();
      for (const p of spots.sort((a, b) => b.size - a.size)) if (put.every(q => Math.abs(q - p.y) >= GAP)) { put.push(p.y); named.add(p.key); }
      for (const [k, e] of bars) (e.lastElementChild as HTMLElement).style.display = named.has(k) ? 'flex' : 'none';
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
          e = document.createElement('div'); e.className = 'absolute left-0 w-full'; e.style.display = 'none';
          const bar = document.createElement('div'), n = document.createElement('span');
          bar.className = 'absolute inset-y-0 left-0 rounded-r-[2px]'; bar.style.width = '0%'; bar.style.transition = 'width 900ms ease-out';
          n.className = 'absolute inset-y-0 left-1 items-center text-[10px] leading-none tracking-tight tabular-nums';
          e.append(bar, n); col.current.append(e); bars.set(r.key, e);
        }
        const bar = e.firstElementChild as HTMLElement, n = e.lastElementChild as HTMLElement, big = strong.has(r.key);
        bar.style.width = `${Math.max(3, Math.min(100, r.size / view.scale * 100))}%`;
        bar.style.background = `rgba(${RGB[r.side]},${(big ? 0.42 : 0.22) * (r.earlier ? 0.45 : 1)})`;
        n.textContent = shares(r.shown); n.style.fontWeight = big ? '700' : '500';
        n.style.color = `rgba(${light ? (r.side === 'b' ? '21,128,61' : '185,28,28') : (r.side === 'b' ? '134,239,172' : '252,165,165')},${r.earlier ? 0.5 : big ? 1 : 0.75})`;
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
