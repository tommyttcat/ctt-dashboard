/* components/chart/drawLayer.ts — draws, hit-tests and labels the CTT chart's drawings.
 *
 * One series primitive for every tool (lib/chart/drawings DrawKind), in CSS pixels. Times are
 * mapped through bar LOGICAL indices (TimeMap) rather than the library's timeToCoordinate, so a
 * point past the last bar — the right half of a ray, a position box's width — still has a place.
 * The page owns the interaction (pointer events) and calls set*() / hitTest().
 */

import type { IChartApi, ISeriesApi, ISeriesPrimitive, IPrimitivePaneView, IPrimitivePaneRenderer, ISeriesPrimitiveAxisView, SeriesType, Time, Logical } from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { anchoredVwap, type Drawing, type DrawKind, type DrawPoint } from '@/lib/chart/drawings';

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
const FIB_COLORS = ['#94a3b8', '#f0566a', '#f5b94a', '#3ddc97', '#38bdf8', '#8b7cf6', '#94a3b8'];

/** Bar time ↔ logical index, extrapolating past either end by the bar step. */
export class TimeMap {
  times: number[] = [];
  step = 60;
  set(times: number[], stepSec: number) { this.times = times; this.step = stepSec || 60; }
  toLogical(t: number): number {
    const a = this.times, n = a.length;
    if (!n) return 0;
    if (t >= a[n - 1]) return n - 1 + (t - a[n - 1]) / this.step;
    if (t <= a[0]) return (t - a[0]) / this.step;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (a[mid] <= t) lo = mid; else hi = mid; }
    return lo + (t - a[lo]) / Math.max(1, a[hi] - a[lo]);
  }
  /** Snaps to a bar inside the data; extrapolates whole steps outside it. */
  toTime(l: number): number {
    const a = this.times, n = a.length;
    if (!n) return 0;
    const r = Math.round(l);
    if (r >= 0 && r <= n - 1) return a[r];
    return r > n - 1 ? a[n - 1] + (r - (n - 1)) * this.step : a[0] + r * this.step;
  }
}

export interface Hit { id: string; handle: number }   // handle -1 = the body (move it all)
export interface Preview { kind: DrawKind; pts: DrawPoint[]; cursor: DrawPoint | null; color: string }

type XY = { x: number; y: number };
const dist = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
function distToSeg(p: XY, a: XY, b: XY) {
  const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return dist(p, { x: a.x + t * dx, y: a.y + t * dy });
}
/** The segment a→b stretched to the pane edges (ray: forward only). */
function stretch(a: XY, b: XY, w: number, both: boolean): [XY, XY] {
  const dx = b.x - a.x, dy = b.y - a.y;
  if (Math.abs(dx) < 1e-6) return both ? [{ x: a.x, y: -1e4 }, { x: a.x, y: 1e4 }] : [a, { x: a.x, y: dy > 0 ? 1e4 : -1e4 }];
  const k = dy / dx;
  const right = dx > 0 ? w : 0;
  const far = { x: right, y: a.y + k * (right - a.x) };
  if (!both) return [a, far];
  const left = dx > 0 ? 0 : w;
  return [{ x: left, y: a.y + k * (left - a.x) }, far];
}
const alpha = (hex: string, a: number) => hex + Math.round(a * 255).toString(16).padStart(2, '0');
const pct = (from: number, to: number) => `${to >= from ? '+' : '−'}${Math.abs((to / from - 1) * 100).toFixed(2)}%`;

/** Bars × bar length as time: " · 36m", " · 2h 15m", " · 12d", " · 3w" (trading time: overnight gaps are not counted). */
export function spanText(bars: number, len: number | 'D' | 'W'): string {
  if (!bars) return '';
  if (len === 'D') return ` · ${bars}d`;
  if (len === 'W') return ` · ${bars}w`;
  if (!(len > 0)) return '';
  const m = bars * len, h = Math.floor(m / 60), r = m % 60;
  return ` · ${h ? `${h}h${r ? ` ${r}m` : ''}` : `${r}m`}`;
}

/** A trend line's or info line's label, from its two ends and the last bar (bar positions). A line that runs past the last bar shows what is left from
 *  there to its end (owner, 28 Dec 2026: "remaining from last bar to the end of the line"); one drawn over old bars, its whole length. */
export function trendSpan(a: number, b: number, last: number, len: number | 'D' | 'W'): string {
  const n = Math.abs(Math.round(b - a)), left = Math.round(Math.max(a, b) - last);
  if (!n) return '';
  const k = left > 0 && Math.min(a, b) < last ? left : n;
  return `${k} bar${k === 1 ? '' : 's'}${k === left ? ' left' : ''}${spanText(k, len)}`;
}

export class DrawLayer implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private request: (() => void) | null = null;
  drawings: Drawing[] = [];
  selected: string | null = null;
  hover: string | null = null;
  preview: Preview | null = null;
  map = new TimeMap();
  /** The chart's bars (chart times), for the anchored VWAP; the page keeps it the same array its live ticks patch. */
  bars: { t: number; h: number; l: number; c: number; v: number }[] = [];
  theme = { bg: '#070b14', text: '#e7eaf3', muted: '#8a94a8' };
  /** The chart's bar length: minutes, or 'D' / 'W' — the info line's time span (owner, 19 Dec 2026: "measure time by bars drawn"). */
  barLen: number | 'D' | 'W' = 0;
  /** The one drawing that shows its bars · time (an existing drawing the owner clicked); the line being drawn shows it too. */
  spanFor: string | null = null;
  private views: IPrimitivePaneView[];
  private axis: ISeriesPrimitiveAxisView[] = [];

  constructor() {
    const self = this;
    const r: IPrimitivePaneRenderer = { draw: (t: CanvasRenderingTarget2D) => self.render(t) };
    this.views = [{ zOrder: () => 'top', renderer: () => r }];
  }
  attached(p: { chart: unknown; series: unknown; requestUpdate: () => void }) {
    this.chart = p.chart as IChartApi; this.series = p.series as ISeriesApi<SeriesType>; this.request = p.requestUpdate;
  }
  detached() { this.chart = null; this.series = null; this.request = null; }
  paneViews() { return this.views; }
  priceAxisViews() { return this.axis; }
  updateAllViews() { this.buildAxis(); }
  update() { this.buildAxis(); this.request?.(); }

  // ---- coordinates ----
  xy(p: DrawPoint): XY | null {
    if (!this.chart || !this.series) return null;
    const x = this.chart.timeScale().logicalToCoordinate(this.map.toLogical(p.t) as Logical);
    const y = this.series.priceToCoordinate(p.p);
    return x == null || y == null ? null : { x, y };
  }
  /** Pane pixel → point, snapped to a bar; with `magnet`, the price snaps to the bar's nearest
   *  open / high / low / close when within 12 px. */
  point(x: number, y: number, magnet: boolean, ohlc?: (t: number) => [number, number, number, number] | null): DrawPoint | null {
    if (!this.chart || !this.series) return null;
    const l = this.chart.timeScale().coordinateToLogical(x);
    let p: number | null = this.series.coordinateToPrice(y);
    if (l == null || p == null) return null;
    const t = this.map.toTime(l);
    if (magnet && ohlc) {
      const bar = ohlc(t);
      if (bar) {
        let best = p, bestPx = 12;
        for (const v of bar) { const vy = this.series.priceToCoordinate(v); if (vy != null && Math.abs(vy - y) < bestPx) { bestPx = Math.abs(vy - y); best = v; } }
        p = best;
      }
    }
    return { t, p: p >= 1 ? Math.round(p * 100) / 100 : Math.round(p * 10000) / 10000 };
  }

  private avCache = new Map<number, { key: string; bars: unknown; out: ReturnType<typeof anchoredVwap> }>();
  private avwap(t: number) {
    const n = this.bars.length, b = this.bars[n - 1];
    const key = b ? `${n}|${this.bars[0].t}|${b.t}|${b.h}|${b.l}|${b.c}|${b.v}` : '';
    const had = this.avCache.get(t);
    if (had && had.key === key && had.bars === this.bars) return had.out;
    if (this.avCache.size > 60) this.avCache.clear();
    const out = anchoredVwap(this.bars, t, this.map.step);
    this.avCache.set(t, { key, bars: this.bars, out });
    return out;
  }
  /** The line's points inside the pane, in pixels. */
  private avPath(t: number): XY[] {
    const av = this.avwap(t), ch = this.chart, s = this.series;
    if (!av || !ch || !s) return [];
    const vr = ch.timeScale().getVisibleLogicalRange();
    const a = Math.max(0, Math.floor((vr?.from ?? 0)) - av.from - 1), z = Math.min(av.values.length - 1, Math.ceil(vr?.to ?? 1e9) - av.from + 1);
    const out: XY[] = [];
    for (let k = a; k <= z; k++) {
      const x = ch.timeScale().logicalToCoordinate((av.from + k) as Logical), y = s.priceToCoordinate(av.values[k]);
      if (x != null && y != null) out.push({ x, y });
    }
    return out;
  }
  /** A drawing's points in pixels; an anchored VWAP's handle sits on the start of its line, not where it was clicked. */
  private pixels(d: Drawing): XY[] | null {
    const q = d.pts.map(p => this.xy(p));
    if (q.some(v => !v)) return null;
    if (d.kind === 'avwap') {
      const av = this.avwap(d.pts[0].t);
      const y = av && this.series ? this.series.priceToCoordinate(av.values[0]) : null;
      const x = av && this.chart ? this.chart.timeScale().logicalToCoordinate(av.from as Logical) : null;
      if (x != null && y != null) return [{ x, y }];
    }
    return q as XY[];
  }

  // ---- hit testing (pane pixels) ----
  find(x: number, y: number): Hit | null {
    const w = this.width();
    const P = { x, y };
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      const q = this.pixels(d);
      if (!q) continue;
      if (d.id === this.selected || d.id === this.hover) {
        const hi = q.findIndex(h => dist(h, P) <= 9);
        if (hi >= 0 && d.kind !== 'h' && d.kind !== 'v') return { id: d.id, handle: hi };
      }
      if (this.onShape(d, q, P, w)) return { id: d.id, handle: -1 };
    }
    return null;
  }
  private onShape(d: Drawing, q: XY[], P: XY, w: number): boolean {
    const tol = 6;
    switch (d.kind) {
      case 'h': return Math.abs(P.y - q[0].y) <= tol;
      case 'v': return Math.abs(P.x - q[0].x) <= tol;
      case 'trend': case 'info': return distToSeg(P, q[0], q[1]) <= tol;
      case 'arrow': return distToSeg(P, q[0], q[1]) <= 9;
      case 'hray': return Math.abs(P.y - q[0].y) <= tol && P.x >= q[0].x - tol;
      case 'avwap': { const a = this.avPath(d.pts[0].t); return a.some((v, i) => i > 0 && distToSeg(P, a[i - 1], v) <= tol); }
      case 'ray': { const [a, b] = stretch(q[0], q[1], w, false); return distToSeg(P, a, b) <= tol; }
      case 'ext': { const [a, b] = stretch(q[0], q[1], w, true); return distToSeg(P, a, b) <= tol; }
      case 'channel': {
        const off = this.channelOffset(q);
        return distToSeg(P, q[0], q[1]) <= tol || distToSeg(P, { x: q[0].x, y: q[0].y + off }, { x: q[1].x, y: q[1].y + off }) <= tol;
      }
      case 'rect': case 'measure': {
        const [x0, x1] = [Math.min(q[0].x, q[1].x), Math.max(q[0].x, q[1].x)], [y0, y1] = [Math.min(q[0].y, q[1].y), Math.max(q[0].y, q[1].y)];
        return P.x >= x0 - tol && P.x <= x1 + tol && P.y >= y0 - tol && P.y <= y1 + tol;
      }
      case 'fib': {
        const x0 = Math.min(q[0].x, q[1].x);
        if (P.x < x0 - tol) return false;
        return FIB_LEVELS.some(f => Math.abs(P.y - (q[0].y + (q[1].y - q[0].y) * f)) <= tol);
      }
      case 'text': return P.x >= q[0].x - 4 && P.x <= q[0].x + this.textWidth(d) + 4 && P.y >= q[0].y - 18 && P.y <= q[0].y + 4;
      case 'long': case 'short': {
        const x0 = q[0].x, x1 = Math.max(q[1].x, q[0].x + 40);
        const ys = q.map(v => v.y);
        return P.x >= x0 - tol && P.x <= x1 + tol && P.y >= Math.min(...ys) - tol && P.y <= Math.max(...ys) + tol;
      }
    }
  }
  private channelOffset(q: XY[]) {
    if (q.length < 3) return 0;
    const [a, b, c] = q;
    const k = Math.abs(b.x - a.x) < 1e-6 ? 0 : (b.y - a.y) / (b.x - a.x);
    return c.y - (a.y + k * (c.x - a.x));
  }
  private textWidth(d: Drawing) { return (d.text?.length ?? 4) * 7 + 12; }
  private width() { return this.chart ? this.chart.timeScale().width() : 0; }

  // ---- price-axis labels: horizontal lines, and the selected drawing's points ----
  private buildAxis() {
    const out: ISeriesPrimitiveAxisView[] = [];
    const s = this.series;
    if (!s) { this.axis = out; return; }
    const add = (price: number, color: string) => out.push({
      coordinate: () => s.priceToCoordinate(price) ?? -100,
      text: () => (price >= 1 ? price.toFixed(2) : price.toFixed(4)),
      textColor: () => '#0b0f19', backColor: () => color, visible: () => true, tickVisible: () => true,
    });
    for (const d of this.drawings) {
      if (d.kind === 'h' || d.kind === 'hray') add(d.pts[0].p, d.color);
      else if (d.kind === 'avwap') { const v = this.avwap(d.pts[0].t)?.values; if (v?.length) add(v[v.length - 1], d.color); }
      else if (d.id === this.selected) for (const p of d.pts) add(p.p, d.color);
    }
    this.axis = out;
  }

  // ---- rendering ----
  private render(target: CanvasRenderingTarget2D) {
    if (!this.chart || !this.series) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const w = mediaSize.width, h = mediaSize.height;
      for (const d of this.drawings) this.drawOne(ctx, d, w, h, d.id === this.selected, d.id === this.hover);
      const pv = this.preview;
      if (pv && (pv.pts.length || pv.cursor)) {
        const pts = pv.cursor ? [...pv.pts, pv.cursor] : pv.pts;
        const ghost: Drawing = { id: '_preview', kind: pv.kind, pts: completePreview(pv.kind, pts), color: pv.color, text: pv.kind === 'text' ? 'Text' : undefined };
        if (ghost.pts.length >= (['h', 'v', 'text', 'hray', 'avwap'].includes(pv.kind) ? 1 : 2)) this.drawOne(ctx, ghost, w, h, true, false);
      }
    });
  }

  private drawOne(ctx: CanvasRenderingContext2D, d: Drawing, w: number, h: number, selected: boolean, hovered: boolean) {
    const showSpan = d.id === '_preview' || d.id === this.spanFor;   // bars · time: while drawing, or on a clicked drawing
    const q = this.pixels(d);
    if (!q) return;
    const c = d.color;
    ctx.save();
    // Softer at rest (owner, 11 Dec 2026: "make the drawing tool not as bright"): thinner and 55% strength; full when picked or hovered.
    ctx.lineWidth = 1;   // owner, 11 Dec 2026: "make the lines thinner … maybe 1" — picked ones show by full colour, not width
    ctx.strokeStyle = selected || hovered || !/^#[0-9a-fA-F]{6}$/.test(c) ? c : alpha(c, 0.55);
    ctx.fillStyle = c;
    ctx.font = '11px ui-sans-serif, system-ui, -apple-system, sans-serif';
    const line = (a: XY, b: XY) => { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); };
    const tag = (txt: string, x: number, y: number, color = c, align: CanvasTextAlign = 'left') => {
      ctx.textAlign = align; ctx.textBaseline = 'middle';
      const tw = ctx.measureText(txt).width;
      const bx = align === 'left' ? x : align === 'right' ? x - tw - 10 : x - tw / 2 - 5;
      ctx.fillStyle = alpha('#0b0f19', 0.78); ctx.beginPath(); ctx.roundRect(bx, y - 9, tw + 10, 18, 4); ctx.fill();
      ctx.fillStyle = color; ctx.fillText(txt, align === 'left' ? x + 5 : align === 'right' ? x - 5 : x, y);
    };
    switch (d.kind) {
      case 'h': line({ x: 0, y: q[0].y }, { x: w, y: q[0].y }); break;
      case 'v': line({ x: q[0].x, y: 0 }, { x: q[0].x, y: h }); break;
      case 'trend': {   // bars and time left past the last bar, else between the two points (owner, 19 Dec 2026: "add time to the trend lines too")
        line(q[0], q[1]);
        const span = showSpan ? trendSpan(this.map.toLogical(d.pts[0].t), this.map.toLogical(d.pts[1].t), this.bars.length - 1, this.barLen) : '';
        if (span) {
          const mx = (q[0].x + q[1].x) / 2, my = (q[0].y + q[1].y) / 2, right = mx + 110 < w;
          tag(span, right ? mx + 10 : mx - 10, my + ((q[1].y < q[0].y) === (q[1].x > q[0].x) ? 14 : -14), c, right ? 'left' : 'right');
        }
        break;
      }
      case 'hray': line(q[0], { x: w, y: q[0].y }); break;
      case 'info': {
        line(q[0], q[1]);
        const dp = d.pts[1].p - d.pts[0].p, span = showSpan ? trendSpan(this.map.toLogical(d.pts[0].t), this.map.toLogical(d.pts[1].t), this.bars.length - 1, this.barLen) : '';
        const txt = `${dp >= 0 ? '+' : '−'}${Math.abs(dp).toFixed(2)} (${pct(d.pts[0].p, d.pts[1].p)})${span ? ` · ${span}` : ''}`;
        // Beside the middle of the line, on whichever side has room (the first 50 px can sit under the order-size strip); with room on neither, as on a phone, against the right edge.
        const mx = (q[0].x + q[1].x) / 2, my = (q[0].y + q[1].y) / 2, tw = ctx.measureText(txt).width + 10;
        const x = mx + 10 + tw < w ? mx + 10 : mx - 10 - tw > 50 ? mx - 10 - tw : w - tw - 2;
        tag(txt, x, my + ((q[1].y < q[0].y) === (q[1].x > q[0].x) ? 14 : -14), dp >= 0 ? '#3ddc97' : '#f0566a');
        break;
      }
      case 'arrow': {
        const L = dist(q[0], q[1]);
        if (L < 4) break;
        const ux = (q[1].x - q[0].x) / L, uy = (q[1].y - q[0].y) / L, head = Math.min(18, L * 0.5), at = (f: number, s: number): XY => ({ x: q[0].x + ux * f - uy * s, y: q[0].y + uy * f + ux * s });
        const pts = [at(0, 1.5), at(L - head, 3.5), at(L - head, 9), at(L, 0), at(L - head, -9), at(L - head, -3.5), at(0, -1.5)];
        ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
        ctx.fillStyle = alpha(c, 0.25); ctx.fill(); ctx.lineJoin = 'round'; ctx.stroke();
        break;
      }
      case 'avwap': {
        const a = this.avPath(d.pts[0].t);
        if (!this.avwap(d.pts[0].t)) { if (this.bars.length && d.pts[0].t < this.bars[0].t) tag('AVWAP starts before this chart’s history', 8, h - 16, c); break; }
        ctx.lineJoin = 'round';
        ctx.beginPath(); a.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.stroke();
        break;
      }
      case 'ray': { const [a, b] = stretch(q[0], q[1], w, false); line(a, b); break; }
      case 'ext': { const [a, b] = stretch(q[0], q[1], w, true); line(a, b); break; }
      case 'channel': {
        line(q[0], q[1]);
        if (q.length >= 3) {
          const off = this.channelOffset(q);
          const a2 = { x: q[0].x, y: q[0].y + off }, b2 = { x: q[1].x, y: q[1].y + off };
          line(a2, b2);
          ctx.fillStyle = alpha(c, 0.08);
          ctx.beginPath(); ctx.moveTo(q[0].x, q[0].y); ctx.lineTo(q[1].x, q[1].y); ctx.lineTo(b2.x, b2.y); ctx.lineTo(a2.x, a2.y); ctx.closePath(); ctx.fill();
          ctx.setLineDash([4, 4]); ctx.globalAlpha = 0.6;
          line({ x: q[0].x, y: q[0].y + off / 2 }, { x: q[1].x, y: q[1].y + off / 2 });
        }
        break;
      }
      case 'rect': {
        const x = Math.min(q[0].x, q[1].x), y = Math.min(q[0].y, q[1].y), rw = Math.abs(q[1].x - q[0].x), rh = Math.abs(q[1].y - q[0].y);
        ctx.fillStyle = alpha(c, 0.12); ctx.fillRect(x, y, rw, rh); ctx.strokeRect(x, y, rw, rh);
        break;
      }
      case 'fib': {
        const x0 = Math.min(q[0].x, q[1].x);
        const p0 = d.pts[0].p, p1 = d.pts[1].p;
        FIB_LEVELS.forEach((f, i) => {
          const y = q[0].y + (q[1].y - q[0].y) * f;
          if (i > 0) {
            const yPrev = q[0].y + (q[1].y - q[0].y) * FIB_LEVELS[i - 1];
            ctx.fillStyle = alpha(FIB_COLORS[i], 0.06); ctx.fillRect(x0, Math.min(y, yPrev), w - x0, Math.abs(y - yPrev));
          }
          ctx.strokeStyle = alpha(FIB_COLORS[i], 0.85); ctx.lineWidth = 1;
          line({ x: x0, y }, { x: w, y });
          const price = p0 + (p1 - p0) * f;
          ctx.fillStyle = alpha(FIB_COLORS[i], 1); ctx.textAlign = 'left'; ctx.textBaseline = 'bottom';
          ctx.fillText(`${f.toFixed(3).replace(/0+$/, '').replace(/\.$/, '')}  ${price >= 1 ? price.toFixed(2) : price.toFixed(4)}`, x0 + 4, y - 2);
        });
        ctx.strokeStyle = alpha(c, 0.5); ctx.setLineDash([3, 3]); line(q[0], q[1]);
        break;
      }
      case 'text': {
        ctx.font = '600 12px ui-sans-serif, system-ui, -apple-system, sans-serif';
        const txt = d.text || 'Text';
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = alpha(c, 0.16); ctx.beginPath(); ctx.roundRect(q[0].x - 4, q[0].y - 18, tw + 12, 22, 5); ctx.fill();
        ctx.fillStyle = c; ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(txt, q[0].x + 2, q[0].y - 7);
        break;
      }
      case 'measure': {
        const up = d.pts[1].p >= d.pts[0].p;
        const col = up ? '#3ddc97' : '#f0566a';
        const x = Math.min(q[0].x, q[1].x), y = Math.min(q[0].y, q[1].y), rw = Math.abs(q[1].x - q[0].x), rh = Math.abs(q[1].y - q[0].y);
        ctx.fillStyle = alpha(col, 0.12); ctx.fillRect(x, y, rw, rh);
        ctx.strokeStyle = alpha(col, 0.7); ctx.setLineDash([4, 3]); line({ x: q[0].x, y: q[0].y }, { x: q[0].x, y: q[1].y }); line({ x: q[0].x, y: q[1].y }, { x: q[1].x, y: q[1].y });
        ctx.setLineDash([]);
        const bars = Math.round(this.map.toLogical(d.pts[1].t) - this.map.toLogical(d.pts[0].t));
        const dp = d.pts[1].p - d.pts[0].p;
        tag(`${dp >= 0 ? '+' : '−'}${Math.abs(dp).toFixed(2)}  (${pct(d.pts[0].p, d.pts[1].p)})${showSpan ? `  ·  ${Math.abs(bars)} bars${spanText(Math.abs(bars), this.barLen)}` : ''}`, (q[0].x + q[1].x) / 2, up ? y - 14 : y + rh + 14, col, 'center');
        break;
      }
      case 'long': case 'short': {
        const [entry, stop, target] = d.pts;
        const qe = q[0], qs = q[1], qt = q[2] ?? q[1];
        const x0 = qe.x, x1 = Math.max(qs.x, qe.x + 40);
        const green = '#3ddc97', red = '#f0566a';
        ctx.fillStyle = alpha(green, 0.14); ctx.fillRect(x0, Math.min(qe.y, qt.y), x1 - x0, Math.abs(qt.y - qe.y));
        ctx.fillStyle = alpha(red, 0.14); ctx.fillRect(x0, Math.min(qe.y, qs.y), x1 - x0, Math.abs(qs.y - qe.y));
        ctx.strokeStyle = alpha(c, 0.9); line({ x: x0, y: qe.y }, { x: x1, y: qe.y });
        ctx.strokeStyle = alpha(green, 0.8); line({ x: x0, y: qt.y }, { x: x1, y: qt.y });
        ctx.strokeStyle = alpha(red, 0.8); line({ x: x0, y: qs.y }, { x: x1, y: qs.y });
        if (target) {
          tag(`Target ${target.p >= 1 ? target.p.toFixed(2) : target.p} · ${pct(entry.p, target.p)}`, x0, qt.y + (qt.y < qe.y ? -11 : 11), green);
          tag(`Stop ${stop.p >= 1 ? stop.p.toFixed(2) : stop.p} · ${pct(entry.p, stop.p)}`, x0, qs.y + (qs.y > qe.y ? 11 : -11), red);
          tag(`${d.kind === 'long' ? 'Long' : 'Short'} ${entry.p >= 1 ? entry.p.toFixed(2) : entry.p}`, x1, qe.y, c, 'right');
        }
        break;
      }
    }
    ctx.restore();
    if (selected) {
      ctx.save();
      for (const p of q) {
        ctx.beginPath(); ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = this.theme.bg; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = c; ctx.stroke();
      }
      ctx.restore();
    }
  }
}

/** While placing, fill in the points a tool derives (a position's target). */
export function completePreview(kind: DrawKind, pts: DrawPoint[]): DrawPoint[] {
  if ((kind === 'long' || kind === 'short') && pts.length === 2) {
    return [pts[0], pts[1], { t: pts[1].t, p: pts[0].p + 2 * (pts[0].p - pts[1].p) }];
  }
  return pts;
}
