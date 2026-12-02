/* components/chart/primitives.ts — custom canvas drawing for the CTT chart.
 *
 * lightweight-charts has no fill-between-two-lines, box or trend-line tool, so this one
 * primitive draws them all from a plain list of shapes, in CSS pixels:
 *   band  — EMA cloud fill between two series, coloured per segment
 *   rect  — the opening-range box (time span × price span)
 *   seg   — a trend line between two (time, price) points
 *   cols  — full-height background columns per bar (RMVE squeeze / expansion shading)
 */

import type { IChartApi, ISeriesApi, ISeriesPrimitive, IPrimitivePaneView, IPrimitivePaneRenderer, SeriesType, Time, UTCTimestamp } from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';

export type Shape =
  | { kind: 'band'; pts: { t: number; a: number; b: number; color: string }[] }
  | { kind: 'rect'; t1: number; t2: number; p1: number; p2: number; color: string }
  | { kind: 'seg'; t1: number; p1: number; t2: number; p2: number; color: string; width?: number; dash?: number[]; ends?: boolean }
  | { kind: 'cols'; pts: { t: number; color: string }[] }
  /* Level names as quiet text right of the last bar (like TradingView's Pine labels), not as tags on
     the price axis. col 0 sits nearer the bars than col 1; a name that would overlap another is
     pushed right. */
  | { kind: 'tags'; t: number; items: { p: number; text: string; color: string; col: 0 | 1; bg?: string; above?: boolean }[] }   // above: sit just over the price (a trade line would strike through it)
  | { kind: 'profile'; bins: { lo: number; hi: number; vol: number; upVol: number }[]; poc: number | null; up: string; down: string; pocColor: string; frac?: number }
  /* A paper position / order (owner, 1 Dec 2026: "make the box look cooler"): its own full-width line, and a rounded
     glass chip at the right edge of the plot — tinted fill, thin border and an accent bar in the trade's colour. Drawn
     here, not as a price-line title, so the line runs behind the chip instead of through it. */
  | { kind: 'trade'; p: number; color: string; line: string; dash: boolean; text: string; textColor: string; fill: string };

export class ShapesPrimitive implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private request: (() => void) | null = null;
  private shapes: Shape[] = [];
  private views: IPrimitivePaneView[];

  constructor(private z: 'bottom' | 'normal' | 'top' = 'bottom') {
    const self = this;
    const renderer: IPrimitivePaneRenderer = {
      draw: () => {},
      drawBackground: (target: CanvasRenderingTarget2D) => self.drawAll(target),
    };
    const topRenderer: IPrimitivePaneRenderer = { draw: (target: CanvasRenderingTarget2D) => self.drawAll(target) };
    this.views = [{ zOrder: () => self.z, renderer: () => (self.z === 'bottom' ? renderer : topRenderer) }];
  }

  attached(p: { chart: unknown; series: unknown; requestUpdate: () => void }) {
    this.chart = p.chart as IChartApi; this.series = p.series as ISeriesApi<SeriesType>; this.request = p.requestUpdate;
  }
  detached() { this.chart = null; this.series = null; this.request = null; }
  paneViews() { return this.views; }
  updateAllViews() {}

  set(shapes: Shape[]) { this.shapes = shapes; this.request?.(); }

  private drawAll(target: CanvasRenderingTarget2D) {
    const chart = this.chart, series = this.series;
    if (!chart || !series) return;
    const ts = chart.timeScale();
    const X = (t: number) => ts.timeToCoordinate(t as UTCTimestamp);
    const Y = (p: number) => series.priceToCoordinate(p);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      for (const s of this.shapes) {
        if (s.kind === 'band') {
          for (let i = 1; i < s.pts.length; i++) {
            const p0 = s.pts[i - 1], p1 = s.pts[i];
            const x0 = X(p0.t), x1 = X(p1.t);
            const a0 = Y(p0.a), b0 = Y(p0.b), a1 = Y(p1.a), b1 = Y(p1.b);
            if (x0 == null || x1 == null || a0 == null || b0 == null || a1 == null || b1 == null) continue;
            ctx.fillStyle = p1.color;
            ctx.beginPath(); ctx.moveTo(x0, a0); ctx.lineTo(x1, a1); ctx.lineTo(x1, b1); ctx.lineTo(x0, b0); ctx.closePath(); ctx.fill();
          }
        } else if (s.kind === 'rect') {
          const x1 = X(s.t1), x2 = X(s.t2), y1 = Y(s.p1), y2 = Y(s.p2);
          if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
          ctx.fillStyle = s.color;
          ctx.fillRect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1) + 1, Math.abs(y2 - y1));
        } else if (s.kind === 'seg') {
          const x1 = X(s.t1), x2 = X(s.t2), y1 = Y(s.p1), y2 = Y(s.p2);
          if (x1 == null || x2 == null || y1 == null || y2 == null) continue;
          ctx.strokeStyle = s.color; ctx.lineWidth = s.width ?? 2;
          ctx.setLineDash(s.dash ?? []);
          ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
          ctx.setLineDash([]);
          if (s.ends) {
            ctx.fillStyle = s.color;
            for (const [x, y] of [[x1, y1], [x2, y2]]) { ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill(); }
          }
        } else if (s.kind === 'trade') {
          const y = Y(s.p);
          if (y == null || y < -10 || y > mediaSize.height + 10) continue;
          const right = ts.width();
          ctx.strokeStyle = s.line; ctx.lineWidth = 1;
          ctx.setLineDash(s.dash ? [5, 4] : []);
          ctx.beginPath(); ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(right, Math.round(y) + 0.5); ctx.stroke();
          ctx.setLineDash([]);
          ctx.font = '600 10px ui-sans-serif, system-ui, -apple-system, sans-serif';
          ctx.textBaseline = 'middle';
          const tw = ctx.measureText(s.text).width, h = 18, w = tw + 20, x = right - w - 6, top = Math.round(y - h / 2) + 0.5;
          const rr = (r: number) => {
            ctx.beginPath();
            if (typeof ctx.roundRect === 'function') ctx.roundRect(x, top, w, h, r);
            else ctx.rect(x, top, w, h);
          };
          ctx.fillStyle = s.fill; rr(5); ctx.fill();
          ctx.strokeStyle = s.color; ctx.lineWidth = 1; rr(5); ctx.stroke();
          ctx.fillStyle = s.color; ctx.fillRect(x + 1, top + 3, 3, h - 6);   // accent bar
          ctx.fillStyle = s.textColor; ctx.fillText(s.text, x + 11, top + h / 2 + 0.5);
        } else if (s.kind === 'profile') {
          // Volume profile: horizontal bars from the right edge of the plot area, longest = frac of it.
          const right = ts.width(), maxV = Math.max(1, ...s.bins.map(b => b.vol)), span = right * (s.frac ?? 0.22);
          for (const b of s.bins) {
            const y1 = Y(b.hi), y2 = Y(b.lo);
            if (y1 == null || y2 == null || b.vol <= 0) continue;
            const h = Math.max(1, Math.abs(y2 - y1) - 1), top = Math.min(y1, y2) + 0.5;
            const wUp = (b.upVol / maxV) * span, wAll = (b.vol / maxV) * span;
            ctx.fillStyle = s.down; ctx.fillRect(right - wAll, top, wAll - wUp, h);
            ctx.fillStyle = s.up; ctx.fillRect(right - wUp, top, wUp, h);
          }
          if (s.poc != null) {
            const y = Y(s.poc);
            if (y != null) { ctx.strokeStyle = s.pocColor; ctx.lineWidth = 1; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(right - span, y); ctx.lineTo(right, y); ctx.stroke(); ctx.setLineDash([]); }
          }
        } else if (s.kind === 'tags') {
          const x0 = X(s.t);
          if (x0 == null || x0 > mediaSize.width) continue;
          ctx.font = '8px ui-sans-serif, system-ui, -apple-system, sans-serif';
          ctx.textBaseline = 'middle';
          const placed: { x1: number; x2: number; y: number }[] = [];
          for (const it of [...s.items].sort((a, b) => a.col - b.col)) {
            const y0 = Y(it.p);
            if (y0 == null || y0 < 0 || y0 > mediaSize.height) continue;
            const y = it.above ? y0 - 8 : y0;
            const w = ctx.measureText(it.text).width;
            let x = x0 + 14 + it.col * 52, ok = false;
            // At most two nudges right; a name that still collides is left out rather than piled on
            // (a zoomed-out chart squeezes the day's levels into a few pixels — owner, 1 Dec 2026).
            for (let guard = 0; guard < 3; guard++) {
              const hit = placed.find(q => Math.abs(q.y - y) < 9 && x < q.x2 + 6 && x + w > q.x1 - 6);
              if (!hit) { ok = true; break; }
              x = hit.x2 + 10;
            }
            if (!ok || x + w > mediaSize.width - 2) continue;
            if (it.bg) { ctx.fillStyle = it.bg; ctx.fillRect(x - 3, y - 6, w + 6, 12); }
            ctx.fillStyle = it.color;
            ctx.fillText(it.text, x, y);
            placed.push({ x1: x, x2: x + w, y });
          }
        } else if (s.kind === 'cols') {
          const spacing = Math.max(1, ts.options().barSpacing);
          for (const p of s.pts) {
            const x = X(p.t);
            if (x == null) continue;
            ctx.fillStyle = p.color;
            ctx.fillRect(x - spacing / 2, 0, spacing, mediaSize.height);
          }
        }
      }
    });
  }
}
