'use client';

/* components/chart/BookLines.tsx — support and resistance from the waiting orders (lib/chart/book, owner 22 Dec 2026). Its own component
 * so a new book each second never re-renders the pane. The text is at the left end, off the price scale. Lines go when the order goes, or the feed goes
 * quiet. Steps remembered from earlier today are dashed, and kept in this browser per ticker (a reload or another timeframe keeps them). */

import { useEffect, type RefObject } from 'react';
import type { ISeriesApi, SeriesType } from 'lightweight-charts';
import { BOOK, WallWatch, wallTitle, wallWidth, type Book, type Kept, type Wall } from '@/lib/chart/book';
import { ShapesPrimitive, type Shape } from './primitives';
import { tickSession } from '@/lib/chart/liveTicks';

type S = ISeriesApi<SeriesType>;
const RED = '239,68,68', YELLOW = '250,204,21';   // Atlas's colours (owner, 22 Dec 2026): red = the biggest, yellow = the next ones
const KEY = 'ctt_book_mem';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
type Mem = { d: string; s: Record<string, Kept[]> };
const read = (): Mem => { try { const m = JSON.parse(localStorage.getItem(KEY) || 'null') as Mem | null; if (m?.d === today() && m.s) return m; } catch { /* start clean */ } return { d: today(), s: {} }; };
const save = (sym: string, k: Kept[]) => { try { const m = read(); m.s[sym] = k; localStorage.setItem(KEY, JSON.stringify(m)); } catch { /* storage full or blocked: this tab still has them */ } };

export default function BookLines({ series, sym, light, sample }: { series: RefObject<S | null>; sym: string; light: boolean; sample?: number | null }) {
  useEffect(() => {
    let on: { s: S; prim: ShapesPrimitive } | null = null, shownKey = '';
    let day = today(), watch = new WallWatch(sample ? [] : read().s[sym] ?? []), memKey = '', es: EventSource | null = null, walls: Wall[] = [], at = 0, fails = 0, retryAt = 0;
    const off = () => { if (on) { try { on.s.detachPrimitive(on.prim); } catch { /* series gone */ } on = null; shownKey = ''; } };
    const draw = () => {
      const s = series.current;
      if (on && on.s !== s) off();   // the chart was rebuilt
      if (!s) return;
      if (!on) { const prim = new ShapesPrimitive('normal'); s.attachPrimitive(prim); on = { s, prim }; }
      const shapes: Shape[] = walls.map(w => {
        const rgb = w.top ? RED : YELLOW;
        return { kind: 'level', p: w.price, color: `rgba(${rgb},${w.earlier ? 0.4 : 0.7})`, width: wallWidth(w), dash: w.earlier ? [5, 4] : [], text: `${wallTitle(w)} · ${w.price.toFixed(2)}`, textColor: light && !w.top ? '#a16207' : `rgba(${rgb},${w.earlier ? 0.7 : 1})` };
      });
      const key = JSON.stringify(shapes);
      if (key !== shownKey) { shownKey = key; on.prim.set(shapes); }
    };
    const feed = (b: Book) => {
      at = Date.now();
      if (day !== today()) { day = today(); watch = new WallWatch(); }
      walls = watch.next(b, at); draw();
      const kept = watch.memory(), k = JSON.stringify(kept);
      if (!sample && k !== memKey) { memKey = k; save(sym, kept); }
    };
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
        const c = (d: number) => Math.round(sample * (1 + d / 37) * 100) / 100;
        feed({ b: [[c(-0.01), 1800], [c(-0.12), 6200], [c(-0.16), 500], [c(-0.2), 400], [c(-0.25), 300]], a: [[c(0.01), 700], [c(0.05), 2500], [c(0.11), 28000], [c(0.2), 800], [c(0.3), 600]] });
        return;
      }
      const live = !document.hidden && tickSession();
      if (!live) close(); else if (!es && Date.now() >= retryAt) open();
      if (walls.length && Date.now() - at > BOOK.staleMs) { walls = []; watch.pause(); }
      draw();
    };
    // A short wait, so flicking through tickers opens nothing.
    const first = setTimeout(tick, 700), every = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearTimeout(first); clearInterval(every); document.removeEventListener('visibilitychange', tick); close(); off(); };
  }, [series, sym, light, sample]);
  return null;
}
