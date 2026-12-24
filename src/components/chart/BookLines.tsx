'use client';

/* components/chart/BookLines.tsx — support and resistance from the waiting orders (lib/chart/book, owner 22 Dec 2026). A ladder since 23 Dec
 * 2026 (owner: "these moving up and down doesnt really help"): every price step has a fixed place in the column and a bar, longer
 * = more shares; the bigger ones are a block with their count, flush and square on the left, only the corners rounded on the right, filled to their size ("more blocky"; never step-high, that looked "ugly"); one steady line a side, on the strongest step, with its price on the scale. Its own component
 * so a new book each second never re-renders the pane. The column is left of the candles (owner: "a left column separate from the candles so its clean"). Steps remembered from earlier today are fainter, and kept in this browser per ticker (a reload or another timeframe keeps them). */

import { useEffect, useRef, type RefObject } from 'react';
import type { IPriceLine, ISeriesApi, SeriesType } from 'lightweight-charts';
import { BOOK, Ladder, WallWatch, shares, type Book, type Kept, type LadderView } from '@/lib/chart/book';
import { ShapesPrimitive, type Shape } from './primitives';
import { poll } from '@/lib/poll';
import { subscribeBook } from '@/lib/chart/bookFeed';

type S = ISeriesApi<SeriesType>;
const RGB = { b: '34,197,94', a: '239,68,68' };   // support green, resistance red, all lines thin (owner, 22 Dec 2026)
const DEEP = { b: '22,163,74', a: '220,38,38' };   // the bars: the more shares, the deeper the colour (owner, 24 Dec 2026)
const KEY = 'ctt_book_mem';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
type Mem = { d: string; s: Record<string, Kept[]> };
const read = (): Mem => { try { const m = JSON.parse(localStorage.getItem(KEY) || 'null') as Mem | null; if (m?.d === today() && m.s) return m; } catch { /* start clean */ } return { d: today(), s: {} }; };
const save = (sym: string, k: Kept[]) => { try { const m = read(); m.s[sym] = k; localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage full or blocked: this tab still has them */ } };

/** The column's width. It covers the left edge of the price pane only, so volume and the 3/10 keep the full width (owner, 22 Dec 2026). */
export const BOOK_COL = 44;   // wider wraps the phone's price readout
const GAP = 20, PILL = 18, SLIM = 6;   // px: two pills closer than GAP → only the bigger is one, the other stays slim
const NONE: LadderView = { rungs: [], lines: [], scale: 1 };

export default function BookLines({ series, sym, light, bg, tag, active, sample, height }: { series: RefObject<S | null>; sym: string; light: boolean; bg: string; tag: (color: string, bg: string) => object; active: boolean; sample?: number | null; height: number }) {
  const sel = useRef(active), col = useRef<HTMLDivElement>(null);
  useEffect(() => { sel.current = active; }, [active]);
  useEffect(() => {
    let on: { s: S; prim: ShapesPrimitive; tags: IPriceLine[] } | null = null, shownKey = '', view = NONE;
    const start = sample ? [] : read().s[sym] ?? [], bars = new Map<string, HTMLElement>(), named = new Set<string>(), joined = new Set<string>();
    let day = today(), watch = new WallWatch(start), ladder = new Ladder(start), memKey = '', at = 0, unsub: (() => void) | null = null;
    const clear = () => { bars.clear(); named.clear(); joined.clear(); col.current?.replaceChildren(); };
    const off = () => { if (on) { try { on.tags.forEach(l => on!.s.removePriceLine(l)); on.s.detachPrimitive(on.prim); } catch { /* series gone */ } on = null; shownKey = ''; clear(); } };
    /* After every chart draw: each bar sits on its own price step (the strongest on its line), so it only moves when the chart does. A pill
       keeps being one until it is down to half of what it takes, or a clearly bigger one needs the room. */
    const place = () => {
      const s = on?.s;
      if (!s) return;
      const strong = new Map(view.lines.map(l => [l.key, l.price])), all: { key: string; side: 'b' | 'a'; shown: number; y: number; size: number; big: boolean }[] = [];
      for (const r of view.rungs) {
        const line = strong.get(r.key), k = named.has(r.key) || joined.has(r.key) ? 0.5 : 1, y = r.atPrice && line == null ? null : s.priceToCoordinate(line ?? (r.i + 0.5) * r.step);
        if (y != null) all.push({ key: r.key, side: r.side, shown: r.shown, y, size: r.size * (line != null ? 100 : named.has(r.key) ? 1.5 : 1), big: line != null || (r.size >= BOOK.keepShares * k && r.size >= view.scale * 0.15 * k) });
      }
      // Two big ones of a side too close for a number each: one bar with their total (owner, 23 Dec 2026; the second used to look like a small one).
      const put: typeof all = [], slim: typeof all = [], total = new Map(all.map(p => [p.key, p.shown]));
      joined.clear();
      for (const p of all.sort((a, b) => b.size - a.size)) {
        const near = p.big ? put.filter(q => Math.abs(q.y - p.y) < GAP).sort((a, b) => Math.abs(a.y - p.y) - Math.abs(b.y - p.y)) : [], into = near.find(q => q.side === p.side);
        if (p.big && !near.length) put.push(p);
        else if (into) { total.set(into.key, total.get(into.key)! + p.shown); joined.add(p.key); }
        else if (put.every(q => Math.abs(q.y - p.y) >= PILL / 2 + SLIM) && slim.every(q => Math.abs(q.y - p.y) >= SLIM + 1)) slim.push(p);
      }
      named.clear(); for (const p of put) named.add(p.key);
      const seen = new Map([...put, ...slim].filter(p => put.includes(p) || put.every(q => Math.abs(q.y - p.y) >= PILL / 2 + SLIM)).map(p => [p.key, p.y]));
      for (const [k, e] of bars) {
        const y = seen.get(k), pill = named.has(k), n = total.get(k);
        if (n != null) {   // square root, so the small ones stay visible beside a wall
          (e.firstElementChild as HTMLElement).style.width = `${Math.max(16, Math.min(100, Math.sqrt(n / view.scale) * 100))}%`;
          e.lastElementChild!.textContent = shares(n);
          const t = Math.min(1, n / view.scale), k = Number(e.dataset.k), deep = t * k > 0.45;
          (e.firstElementChild as HTMLElement).style.background = `rgba(${e.dataset.rgb},${((0.25 + 0.68 * t) * k).toFixed(2)})`;
          (e.lastElementChild as HTMLElement).style.color = deep ? '#fff' : e.dataset.ink!;
        }
        e.style.opacity = y == null ? '0' : '1';
        if (y != null) e.style.top = `${y}px`;
        e.style.height = `${pill ? PILL : SLIM}px`;
        e.style.boxShadow = pill ? `inset 0 0 0 1px ${e.dataset.edge}` : 'none'; e.style.background = pill ? e.dataset.back! : 'transparent';
        (e.lastElementChild as HTMLElement).style.opacity = pill ? '1' : '0';
      }
    };
    const draw = () => {
      const s = series.current;
      if (on && on.s !== s) off();   // the chart was rebuilt
      if (!s || !col.current) return;
      if (!on) { const prim = new ShapesPrimitive('normal'); prim.onLevels = place; s.attachPrimitive(prim); on = { s, prim, tags: [] }; }
      const strong = new Set(view.lines.map(l => l.key));
      for (const [k, e] of bars) if (!view.rungs.some(r => r.key === k)) { e.remove(); bars.delete(k); }
      for (const r of view.rungs) {
        let e = bars.get(r.key);
        if (!e) {
          e = document.createElement('div'); e.style.opacity = '0'; e.style.transition = 'opacity 400ms, height 300ms';
          e.className = 'absolute left-0 right-1 -translate-y-1/2 overflow-hidden rounded-r-[4px]';
          const fill = document.createElement('div'), n = document.createElement('span');
          fill.className = 'absolute inset-y-0 left-0 rounded-r-[2px]'; fill.style.width = '0%'; fill.style.transition = 'width 900ms ease-out, background-color 600ms';
          n.className = 'absolute inset-0 flex items-center justify-center text-[10px] font-semibold leading-none tracking-tight tabular-nums';
          e.append(fill, n); col.current.append(e); bars.set(r.key, e);
        }
        const top = strong.has(r.key), k = (top ? 1.5 : 1) * (r.earlier ? 0.45 : 1), c = RGB[r.side];
        e.dataset.rgb = DEEP[r.side]; e.dataset.k = r.earlier ? '0.45' : '1';
        e.dataset.edge = `rgba(${c},${0.14 * k})`; e.dataset.back = `rgba(${c},${0.07 * k})`;
        e.dataset.ink = `rgba(${light ? (r.side === 'b' ? '21,128,61' : '185,28,28') : (r.side === 'b' ? '134,239,172' : '252,165,165')},${r.earlier ? 0.5 : top ? 1 : 0.8})`;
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
      watch.next(b, at); view = ladder.next(b, at); draw();
      const kept = watch.memory(), k = JSON.stringify(kept);
      if (!sample && k !== memKey) { memKey = k; save(sym, kept); }
    };
    const tick = () => {
      if (sample) {
        const c = (d: number) => Math.round(sample * (1 + d / 37) * 100) / 100, k = (n: number) => Math.round(n * (0.85 + 0.3 * Math.random()));   // sizes that flicker, as the real ones do
        feed({ b: [[c(-0.01), 900], [c(-0.12), k(6200)], [c(-0.16), k(500)], [c(-0.22), k(12000)], [c(-0.31), k(3300)], [c(-0.42), k(25000)], [c(-0.55), k(3200)]], a: [[c(0.01), 700], [c(0.05), k(2500)], [c(0.11), k(20000)], [c(0.2), k(1800)], [c(0.3), k(48000)], [c(0.36), k(30000)], [c(0.43), k(2900)]] });
        return;
      }
      unsub ??= subscribeBook(sym, b => { if (b) feed(b); else at = Date.now(); }, () => sel.current);   // one feed per ticker, shared by the charts
      if (view.rungs.length && Date.now() - at > BOOK.staleMs) { view = NONE; watch.pause(); ladder.pause(); }
      draw();
    };
    // A short wait, so flicking through tickers opens nothing.
    const first = setTimeout(tick, 700), every = poll(tick, 1000);
    return () => { clearTimeout(first); every(); unsub?.(); off(); };
  }, [series, sym, light, bg, tag, sample]);
  return <div ref={col} aria-hidden className="pointer-events-none absolute left-0 top-0 z-10 select-none overflow-hidden" style={{ height, width: BOOK_COL, background: bg }} />;
}
