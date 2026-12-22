/* components/chart/primitives.ts — custom canvas drawing for the CTT chart.
 *
 * lightweight-charts has no fill-between-two-lines, box or trend-line tool, so this one
 * primitive draws them all from a plain list of shapes, in CSS pixels:
 *   band  — EMA cloud fill between two series, coloured per segment
 *   rect  — the opening-range box (time span × price span)
 *   seg   — a trend line between two (time, price) points
 *   cols  — full-height background columns per bar (RMVE squeeze / expansion shading)
 */

import type { IChartApi, ISeriesApi, ISeriesPrimitive, ISeriesPrimitiveAxisView, IPrimitivePaneView, IPrimitivePaneRenderer, SeriesType, Time, UTCTimestamp } from 'lightweight-charts';
import type { CanvasRenderingTarget2D } from 'fancy-canvas';
import { tagRows } from '@/lib/chart/tagRows';

export type Shape =
  | { kind: 'band'; pts: { t: number; a: number; b: number; color: string }[] }
  | { kind: 'rect'; t1: number; t2: number; p1: number; p2: number; color: string }
  | { kind: 'seg'; t1: number; p1: number; t2: number; p2: number; color: string; width?: number; dash?: number[]; ends?: boolean }
  | { kind: 'cols'; pts: { t: number; color: string }[] }
  /* A text mark on a bar, like a Pine label with style_none (e.g. the MACD Crossover's "+"): under the price when `below`, else over it. */
  | { kind: 'glyph'; t: number; p: number; text: string; color: string; below: boolean; size?: number; gap?: number | 'marker' }   // gap: px off the bar (default 3); 'marker': past a BD / RD dot on that bar
  /* Level names as quiet text right of the last bar (like TradingView's Pine labels), not as tags on
     the price axis. col 0 (the day's levels) sits nearer the bars than col 1 (BDRD). */
  | { kind: 'tags'; t: number; items: { p: number; text: string; color: string; col: 0 | 1; bg?: string; above?: boolean }[] }   // above: sit just over the price (a trade line would strike through it)
  | { kind: 'profile'; bins: { lo: number; hi: number; vol: number; upVol: number }[]; poc: number | null; up: string; down: string; pocColor: string; frac?: number;
      /* Value area: rows outside it drawn fainter; VAH / VAL / POC as dashed lines across the whole chart, named at the left. */
      vah?: number | null; val?: number | null; lineColor?: string }
  /* A level that fades out toward the price side, with a small rounded tag at its LEFT end and nothing on the price scale (owner,
     22 Dec 2026: "the right side is too busy and the labels cover the price", "it needs to look prettier"). */
  | { kind: 'level'; p: number; rgb: string; faint: boolean; name: string; size: string; note: string; bg: string; ink: string; muted: string }
  /* A paper position / order, drawn like TradingView's (owner, 2 Dec 2026): a solid qty box joined to a dark box
     with the P&L or "Sell stop"; the line runs either side of the tag. */
  | { kind: 'trade'; id: string; p: number; color: string; line: string; dash: number[]; qty: string; text: string; textColor: string; fill: string; pos: boolean; hover?: boolean };

export type TradeHit = { id: string; part: 'x' | 'sl' | 'tp' | 'tag' | 'zone'; x1: number; y1: number; x2: number; y2: number };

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

  /* Where the trade tags and their hover buttons were last drawn (CSS px), for the pane's pointer handlers. */
  tradeHits: TradeHit[] = [];
  hitTrade(x: number, y: number): TradeHit | null {
    const order = ['x', 'sl', 'tp', 'tag', 'zone'];
    const hits = this.tradeHits.filter(h => x >= h.x1 && x <= h.x2 && y >= h.y1 && y <= h.y2);
    hits.sort((a, b) => order.indexOf(a.part) - order.indexOf(b.part));
    return hits[0] ?? null;
  }

  private drawAll(target: CanvasRenderingTarget2D) {
    const chart = this.chart, series = this.series;
    if (!chart || !series) return;
    const ts = chart.timeScale();
    const X = (t: number) => ts.timeToCoordinate(t as UTCTimestamp);
    const Y = (p: number) => series.priceToCoordinate(p);
    if (this.shapes.some(s => s.kind === 'trade')) this.tradeHits = [];
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const tagBoxes: { y: number; x2: number }[] = [];   // 'level' tags already placed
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
          const y0 = Y(s.p);
          if (y0 == null || y0 < -12 || y0 > mediaSize.height + 12) continue;
          const y = Math.round(y0) + 0.5, right = ts.width();
          ctx.font = '500 10px ui-sans-serif, system-ui, -apple-system, sans-serif';
          ctx.textBaseline = 'middle';
          // One shape for all (owner, 2 Dec 2026): solid qty box joined to a dark text box, close to the price axis.
          // Smaller since ("can be a little smaller"): 10 px text, 17 px tall.
          const h = 17, r = 3, pad = 6, tip = 0;
          const qw = ctx.measureText(s.qty).width + pad * 2, tw = ctx.measureText(s.text).width + pad * 2;
          const w = qw + tw, x = Math.round(right - w - 10) + 0.5, top = Math.round(y - h / 2);
          // The line, broken around the tag.
          ctx.strokeStyle = s.line; ctx.lineWidth = 1; ctx.setLineDash(s.dash);
          ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(x, y); ctx.moveTo(x + w, y); ctx.lineTo(right, y); ctx.stroke();
          ctx.setLineDash([]);
          const shape = () => {
            ctx.beginPath();
            ctx.moveTo(x + r, top);
            ctx.arcTo(x + w, top, x + w, top + h, r); ctx.arcTo(x + w, top + h, x, top + h, r);
            ctx.arcTo(x, top + h, x, top, r); ctx.arcTo(x, top, x + w, top, r); ctx.closePath();
          };
          ctx.fillStyle = s.fill; shape(); ctx.fill();
          ctx.save(); shape(); ctx.clip();
          ctx.fillStyle = s.color; ctx.fillRect(x, top, qw, h);
          if (s.hover) { ctx.globalAlpha = 0.18; ctx.fillRect(x + qw, top, tw, h); }   // hovered: the text box tints
          ctx.restore();
          ctx.strokeStyle = s.color; ctx.lineWidth = s.hover ? 1.5 : 1; shape(); ctx.stroke();
          ctx.fillStyle = '#ffffff'; ctx.fillText(s.qty, x + pad, y + 0.5);
          ctx.fillStyle = s.textColor; ctx.fillText(s.text, x + qw + pad, y + 0.5);
          this.tradeHits.push({ id: s.id, part: 'tag', x1: x, y1: top, x2: x + w + tip, y2: top + h });
          if (s.id === 'ghost') continue;
          const zoneTop = s.pos ? top - 34 : top - 4, zoneBot = s.pos ? top + h + 34 : top + h + 4;
          this.tradeHits.push({ id: s.id, part: 'zone', x1: x - 34, y1: zoneTop, x2: x + w + tip + 4, y2: zoneBot });
          if (!s.hover) continue;
          // ⊖ — cancels an order / closes the position.
          const cx = x - 15, R = 8;
          ctx.beginPath(); ctx.arc(cx, y, R, 0, Math.PI * 2); ctx.fillStyle = s.fill; ctx.fill();
          ctx.strokeStyle = s.color; ctx.lineWidth = 1.5; ctx.stroke();
          ctx.beginPath(); ctx.moveTo(cx - 5, y); ctx.lineTo(cx + 5, y); ctx.stroke();
          this.tradeHits.push({ id: s.id, part: 'x', x1: cx - R - 2, y1: y - R - 2, x2: cx + R + 2, y2: y + R + 2 });
          if (s.pos) {   // SL above, TP below: drag one to a price
            ctx.font = '500 10px ui-sans-serif, system-ui, -apple-system, sans-serif';
            const GREY = 'rgba(148,163,184,0.9)';
            for (const [part, ty] of [['sl', top - 22], ['tp', top + h + 5]] as const) {
              const label = part === 'sl' ? 'SL' : 'TP', ch = 17, cw = ctx.measureText(label).width + 24, ct = ty, ctip = 0;
              ctx.beginPath();
              ctx.moveTo(x + r, ct); ctx.arcTo(x + cw, ct, x + cw, ct + ch, r); ctx.arcTo(x + cw, ct + ch, x, ct + ch, r);
              ctx.arcTo(x, ct + ch, x, ct, r); ctx.arcTo(x, ct, x + cw, ct, r); ctx.closePath();
              ctx.fillStyle = s.fill; ctx.fill(); ctx.strokeStyle = GREY; ctx.lineWidth = 1; ctx.stroke();
              ctx.fillStyle = GREY;   // grip dots
              for (const dx of [6, 10]) for (const dy of [-4, 0, 4]) { ctx.beginPath(); ctx.arc(x + dx, ct + ch / 2 + dy, 1, 0, Math.PI * 2); ctx.fill(); }
              ctx.fillText(label, x + 16, ct + ch / 2 + 0.5);
              this.tradeHits.push({ id: s.id, part, x1: x, y1: ct, x2: x + cw + ctip, y2: ct + ch });
            }
          }
        } else if (s.kind === 'profile') {
          // Volume profile: horizontal bars from the right edge of the plot area, longest = frac of it.
          const right = ts.width(), maxV = Math.max(1, ...s.bins.map(b => b.vol)), span = right * (s.frac ?? 0.22);
          for (const b of s.bins) {
            const y1 = Y(b.hi), y2 = Y(b.lo);
            if (y1 == null || y2 == null || b.vol <= 0) continue;
            const h = Math.max(1, Math.abs(y2 - y1) - 1), top = Math.min(y1, y2) + 0.5;
            const wUp = (b.upVol / maxV) * span, wAll = (b.vol / maxV) * span;
            const outVa = s.vah != null && s.val != null && (b.lo >= s.vah - 1e-9 || b.hi <= s.val + 1e-9);
            ctx.globalAlpha = outVa ? 0.45 : 1;
            ctx.fillStyle = s.down; ctx.fillRect(right - wAll, top, wAll - wUp, h);
            ctx.fillStyle = s.up; ctx.fillRect(right - wUp, top, wUp, h);
            ctx.globalAlpha = 1;
          }
          const lines: [number | null | undefined, string, string][] = [[s.poc, 'POC', s.pocColor], [s.vah, 'VAH', s.lineColor ?? s.pocColor], [s.val, 'VAL', s.lineColor ?? s.pocColor]];
          ctx.font = '9px ui-sans-serif, system-ui, -apple-system, sans-serif'; ctx.textBaseline = 'bottom';
          for (const [p, name, col] of lines) {
            if (p == null) continue;
            const y0 = Y(p);
            if (y0 == null || y0 < 0 || y0 > mediaSize.height) continue;
            const y = Math.round(y0) + 0.5;
            ctx.strokeStyle = col; ctx.lineWidth = 1; ctx.setLineDash(name === 'POC' ? [4, 3] : [2, 4]);
            ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(right, y); ctx.stroke(); ctx.setLineDash([]);
            ctx.fillStyle = col; ctx.fillText(name, 4, y - 1);
          }
        } else if (s.kind === 'tags') {
          const x0 = X(s.t);
          if (x0 == null || x0 > mediaSize.width) continue;
          ctx.font = '8px ui-sans-serif, system-ui, -apple-system, sans-serif';
          ctx.textBaseline = 'middle';
          /* Two straight columns (owner, 2 Dec 2026): col 0 the day's levels, col 1 BDRD, starting past the widest name in
             col 0. Names too close together in a column spread down a little; one that would end up 14+ px from its own
             level is left out (a zoomed-out chart squeezes the day's levels into a few pixels). BDRD names that would overlap
             share one row, each in its own colour (lib/chart/tagRows, owner 22 Dec 2026). */
          const vis = s.items.map(it => ({ it, y0: Y(it.p) })).filter((v): v is { it: typeof v.it; y0: NonNullable<typeof v.y0> } => v.y0 != null && v.y0 >= 0 && v.y0 <= mediaSize.height);
          const wide = Math.max(38, ...vis.filter(v => v.it.col === 0).map(v => ctx.measureText(v.it.text).width));
          for (const col of [0, 1] as const) {
            const x = x0 + 14 + (col ? wide + 14 : 0);
            let last = -Infinity;
            const mine = vis.filter(v => v.it.col === col), room = mediaSize.width - 2 - x, SEP = ' · ';
            const widthOf = (parts: { text: string }[]) => ctx.measureText(parts.map(q => q.text).join(SEP)).width;
            const one = ({ it, y0 }: (typeof mine)[number]) => ({ at: it.above ? y0 - 8 : y0, parts: [{ text: it.text, color: it.color }], bg: it.bg });
            const own = col === 1 ? mine.filter(v => v.it.bg || v.it.above) : mine;
            const shared = col === 1 ? tagRows(mine.filter(v => !own.includes(v)).map(v => ({ y: v.y0, text: v.it.text, color: v.it.color })), q => widthOf(q) <= room) : [];
            const rows = [...own.map(one), ...shared.map(r => ({ at: r.y, parts: r.parts, bg: undefined }))].sort((m, n) => m.at - n.at);
            for (const { at, parts, bg } of rows) {
              const y = Math.max(at, last + 9.5), w = widthOf(parts);
              if (y - at > 14 || w > room) continue;
              if (bg) { ctx.fillStyle = bg; ctx.fillRect(x - 3, y - 6, w + 6, 12); }
              let px = x;
              parts.forEach((q, i) => {
                const text = i ? SEP + q.text : q.text;
                ctx.fillStyle = q.color; ctx.fillText(text, px, y); px += ctx.measureText(text).width;
              });
              last = y;
            }
          }
        } else if (s.kind === 'level') {
          const y0 = Y(s.p);
          if (y0 == null || y0 < 0 || y0 > mediaSize.height) continue;
          const y = Math.round(y0) + 0.5, a = s.faint ? 0.45 : 0.85, H = 16;
          // The tag: dot, name, shares; never the price (owner). One that would touch another slides to its right.
          const parts = [{ t: s.name, c: s.muted, f: '500 10px' }, { t: s.size, c: s.ink, f: '600 10px' }, ...(s.note ? [{ t: s.note, c: s.muted, f: '400 10px' }] : [])];
          const FONT = ' -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
          const w = parts.map(q => { ctx.font = q.f + FONT; return ctx.measureText(q.t).width; });
          const W = 18 + w.reduce((m, x) => m + x, 0) + 5 * (parts.length - 1) + 7;
          let x = 6;
          for (const r of tagBoxes) if (Math.abs(r.y - y) < H + 2 && x < r.x2 + 4) x = r.x2 + 4;
          tagBoxes.push({ y, x2: x + W });
          const g = ctx.createLinearGradient(0, 0, mediaSize.width, 0);
          g.addColorStop(0, `rgba(${s.rgb},${a})`); g.addColorStop(0.55, `rgba(${s.rgb},${a * 0.55})`); g.addColorStop(1, `rgba(${s.rgb},${a * 0.12})`);
          ctx.strokeStyle = g; ctx.lineWidth = 1; ctx.setLineDash(s.faint ? [3, 4] : []);
          ctx.beginPath(); ctx.moveTo(x + W, y); ctx.lineTo(mediaSize.width, y); ctx.stroke(); ctx.setLineDash([]);
          ctx.beginPath(); ctx.roundRect(x, y - H / 2, W, H, H / 2);
          ctx.fillStyle = s.bg; ctx.fill(); ctx.fillStyle = `rgba(${s.rgb},0.10)`; ctx.fill();
          ctx.strokeStyle = `rgba(${s.rgb},${s.faint ? 0.25 : 0.45})`; ctx.stroke();
          ctx.beginPath(); ctx.arc(x + 9, y, 2.5, 0, Math.PI * 2); ctx.fillStyle = `rgba(${s.rgb},${a})`; ctx.fill();
          ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
          let tx = x + 16;
          parts.forEach((q, k) => { ctx.font = q.f + FONT; ctx.fillStyle = q.c; ctx.fillText(q.t, tx, y + 0.5); tx += w[k] + 5; });
        } else if (s.kind === 'glyph') {
          const x = X(s.t), y = Y(s.p);
          if (x == null || y == null) continue;
          ctx.font = `600 ${s.size ?? 18}px ui-sans-serif, system-ui, -apple-system, sans-serif`;   // Pine's size.large
          ctx.textAlign = 'center'; ctx.textBaseline = s.below ? 'top' : 'bottom';
          ctx.fillStyle = s.color;
          // 'marker': the library puts a dot 3 px off the bar, its size from the bar spacing (12-30 px × 0.7, lightweight-charts' markers).
          const gap = s.gap === 'marker' ? 3 + Math.ceil(Math.min(Math.max(ts.options().barSpacing, 12), 30) * 0.7) + 3 : s.gap ?? 3;
          ctx.fillText(s.text, x, s.below ? y + gap : y - gap);
          ctx.textAlign = 'left';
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

/** Time left in the candle, on the price axis right under the last price, in its colour (owner, 3 Dec 2026, as TradingView). */
export class CountdownLabel implements ISeriesPrimitive<Time> {
  private series: ISeriesApi<SeriesType> | null = null;
  private request: (() => void) | null = null;
  private text = ''; private color = '';
  constructor(private price: () => number | null) {}   // read at draw time, so it moves with every tick
  private views: ISeriesPrimitiveAxisView[] = [{
    coordinate: () => { const p = this.price(), y = p == null ? null : this.series?.priceToCoordinate(p); return y == null ? -100 : y + 15; },
    text: () => this.text, textColor: () => '#ffffff', backColor: () => this.color,
    visible: () => !!this.text && this.price() != null, tickVisible: () => false,
  }];
  attached(p: { series: unknown; requestUpdate: () => void }) { this.series = p.series as ISeriesApi<SeriesType>; this.request = p.requestUpdate; }
  detached() { this.series = null; this.request = null; }
  priceAxisViews() { return this.views; }
  updateAllViews() {}
  set(text: string, color: string) {
    if (text === this.text && color === this.color) return;
    this.text = text; this.color = color; this.request?.();
  }
}
