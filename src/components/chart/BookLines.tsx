'use client';

/* components/chart/BookLines.tsx — lines at the biggest resting orders near price (lib/chart/book, owner 22 Dec 2026). Its own component
 * so a new book each second never re-renders the pane. Lines are moved in place; they go when the order goes, or the feed goes quiet. */

import { useEffect, type RefObject } from 'react';
import { LineStyle, type IPriceLine, type ISeriesApi, type SeriesType } from 'lightweight-charts';
import { BOOK, WallWatch, wallTitle, wallWidth, type Book, type Wall } from '@/lib/chart/book';
import { tickSession } from '@/lib/chart/liveTicks';

type S = ISeriesApi<SeriesType>;
const COLOR = { b: '#14b8a6', a: '#f59e0b' };   // teal bids, amber asks: blue / red already mean the owner's own orders

export default function BookLines({ series, sym, light, sample }: { series: RefObject<S | null>; sym: string; light: boolean; sample?: number | null }) {
  useEffect(() => {
    const drawn = new Map<string, { s: S; l: IPriceLine; key: string }>();
    let watch = new WallWatch(), es: EventSource | null = null, walls: Wall[] = [], at = 0, fails = 0, retryAt = 0;
    const text = light ? '#0f172a' : '#ffffff';
    const drop = (k: string) => { const d = drawn.get(k); if (d) { try { d.s.removePriceLine(d.l); } catch { /* series gone */ } drawn.delete(k); } };
    const draw = () => {
      const s = series.current;
      const want = new Map<string, Wall>(s ? walls.map(w => [`${w.side}${w.price}`, w]) : []);
      for (const [k, d] of [...drawn]) if (!want.has(k) || d.s !== s) drop(k);   // gone, or the chart was rebuilt
      for (const [k, w] of want) {
        const title = wallTitle(w), lineWidth = wallWidth(w), key = `${title}|${lineWidth}`, d = drawn.get(k);
        if (d?.key === key) continue;
        if (d) { d.l.applyOptions({ title, lineWidth }); d.key = key; continue; }
        const color = COLOR[w.side];
        drawn.set(k, { s: s!, key, l: s!.createPriceLine({ price: w.price, color: `${color}99`, lineWidth, lineStyle: LineStyle.Solid, axisLabelVisible: true, title, axisLabelColor: color, axisLabelTextColor: text }) });
      }
    };
    const feed = (b: Book) => { at = Date.now(); walls = watch.next(b, at); draw(); };
    const close = () => { es?.close(); es = null; };
    const open = () => {
      const me = new EventSource(`/api/admin/broker/depth/stream?s=${encodeURIComponent(sym)}`);
      es = me;
      me.onmessage = e => { if (es !== me) return; fails = 0; try { feed(JSON.parse(e.data as string) as Book); } catch { /* skip it */ } };
      me.addEventListener('beat', () => { if (es === me) at = Date.now(); });
      me.onerror = () => { if (es === me && (me.readyState === EventSource.CLOSED || ++fails > 5)) { close(); fails = 0; retryAt = Date.now() + 60_000; } };   // refused: once a minute
    };
    const tick = () => {
      if (sample) {
        const c = (d: number) => Math.round((sample + d) * 100) / 100;
        feed({ b: [[c(-0.01), 1800], [c(-0.12), 6200], [c(-0.16), 500], [c(-0.2), 400], [c(-0.25), 300]], a: [[c(0.01), 700], [c(0.05), 2500], [c(0.11), 28000], [c(0.2), 800], [c(0.3), 600]] });
        return;
      }
      const on = !document.hidden && tickSession();
      if (!on) close(); else if (!es && Date.now() >= retryAt) open();
      if (walls.length && Date.now() - at > BOOK.staleMs) { walls = []; watch = new WallWatch(); }
      draw();
    };
    // A short wait, so flicking through tickers opens nothing.
    const first = setTimeout(tick, 700), every = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearTimeout(first); clearInterval(every); document.removeEventListener('visibilitychange', tick); close(); for (const k of [...drawn.keys()]) drop(k); };
  }, [series, sym, light, sample]);
  return null;
}
