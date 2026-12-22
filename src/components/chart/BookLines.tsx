'use client';

/* components/chart/BookLines.tsx — support and resistance from the waiting orders (lib/chart/book, owner 22 Dec 2026). Its own component
 * so a new book each second never re-renders the pane. The shares are at the left end, the price is a quiet tag on the scale. Lines go when the order goes, or the feed goes
 * quiet. Steps remembered from earlier today are fainter, and kept in this browser per ticker (a reload or another timeframe keeps them). */

import { useEffect, useRef, type RefObject } from 'react';
import type { IPriceLine, ISeriesApi, SeriesType } from 'lightweight-charts';
import { BOOK, WallWatch, shares, type Book, type Kept, type Wall } from '@/lib/chart/book';
import { ShapesPrimitive, type Shape } from './primitives';
import { subscribeBook } from '@/lib/chart/bookFeed';

type S = ISeriesApi<SeriesType>;
const RGB = { b: '34,197,94', a: '239,68,68' };   // support green, resistance red, all lines thin (owner, 22 Dec 2026)
const KEY = 'ctt_book_mem';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
type Mem = { d: string; s: Record<string, Kept[]> };
const read = (): Mem => { try { const m = JSON.parse(localStorage.getItem(KEY) || 'null') as Mem | null; if (m?.d === today() && m.s) return m; } catch { /* start clean */ } return { d: today(), s: {} }; };
const save = (sym: string, k: Kept[]) => { try { const m = read(); m.s[sym] = k; localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage full or blocked: this tab still has them */ } };

export default function BookLines({ series, sym, light, bg, tag, active, sample, out }: { series: RefObject<S | null>; sym: string; light: boolean; bg: string; tag: (color: string, bg: string) => object; active: boolean; sample?: number | null; out: RefObject<Wall[]> }) {
  const sel = useRef(active);
  useEffect(() => { sel.current = active; }, [active]);
  useEffect(() => {
    let on: { s: S; prim: ShapesPrimitive; tags: IPriceLine[] } | null = null, shownKey = '';
    let day = today(), watch = new WallWatch(sample ? [] : read().s[sym] ?? []), memKey = '', walls: Wall[] = [], at = 0, unsub: (() => void) | null = null;
    const off = () => { if (on) { try { on.tags.forEach(l => on!.s.removePriceLine(l)); on.s.detachPrimitive(on.prim); } catch { /* series gone */ } on = null; shownKey = ''; } };
    const draw = () => {
      out.current = walls;   // ⇧P reads the levels as drawn (lib/chart/smartStop pastWall)
      const s = series.current;
      if (on && on.s !== s) off();   // the chart was rebuilt
      if (!s) return;
      if (!on) { const prim = new ShapesPrimitive('normal'); s.attachPrimitive(prim); on = { s, prim, tags: [] }; }
      const shapes: Shape[] = walls.map(w => ({
        kind: 'level', p: w.price, rgb: RGB[w.side], faint: w.earlier, text: shares(w.size), bg: light ? 'rgba(255,255,255,0.7)' : 'rgba(13,17,28,0.6)',
        ink: `rgba(${light ? (w.side === 'b' ? '21,128,61' : '185,28,28') : (w.side === 'b' ? '74,222,128' : '248,113,113')},${w.earlier ? 0.5 : 0.82})`,
      }));
      const key = JSON.stringify(shapes);
      if (key === shownKey) return;
      shownKey = key;
      on.prim.set(shapes);
      // The price: a quiet tag on the scale, like the other levels' (owner, 22 Dec 2026: "move the price to here").
      for (const l of on.tags) s.removePriceLine(l);
      on.tags = walls.map(w => { const color = `rgb(${RGB[w.side]})`; return s.createPriceLine({ price: w.price, color, lineVisible: false, lineWidth: 1, axisLabelVisible: true, title: '', ...tag(color, bg) }); });
    };
    const feed = (b: Book) => {
      at = Date.now();
      if (day !== today()) { day = today(); watch = new WallWatch(); }
      walls = watch.next(b, at); draw();
      const kept = watch.memory(), k = JSON.stringify(kept);
      if (!sample && k !== memKey) { memKey = k; save(sym, kept); }
    };
    const tick = () => {
      if (sample) {
        const c = (d: number) => Math.round(sample * (1 + d / 37) * 100) / 100;
        feed({ b: [[c(-0.01), 1800], [c(-0.12), 6200], [c(-0.16), 500], [c(-0.2), 400], [c(-0.25), 300]], a: [[c(0.01), 700], [c(0.05), 2500], [c(0.11), 28000], [c(0.2), 800], [c(0.3), 600]] });
        return;
      }
      unsub ??= subscribeBook(sym, b => { if (b) feed(b); else at = Date.now(); }, () => sel.current);   // one feed per ticker, shared by the charts
      if (walls.length && Date.now() - at > BOOK.staleMs) { walls = []; watch.pause(); }
      draw();
    };
    // A short wait, so flicking through tickers opens nothing.
    const first = setTimeout(tick, 700), every = setInterval(tick, 1000);
    return () => { clearTimeout(first); clearInterval(every); unsub?.(); off(); out.current = []; };
  }, [series, sym, light, bg, tag, sample, out]);
  return null;
}
