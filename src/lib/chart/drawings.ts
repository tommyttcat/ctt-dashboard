/* lib/chart/drawings.ts — the CTT chart's drawings and price alerts: shapes and validation.
 * Pure, no imports — shared by the API routes and the page.
 *
 * Drawing times are bar times in the chart's own time axis: UTC seconds of the New York wall
 * clock (lib/chart/indicators etClock), so a line drawn on the phone lands on the same bar on the
 * desktop. Prices are plain prices. A point past the last bar keeps a time extrapolated by the
 * bar interval.
 *
 * 1 Dec 2026: drawings moved from {a, b} to a list of points so every tool shares one shape;
 * cleanDrawings still reads the old shape.
 */

export interface DrawPoint { t: number; p: number }

export type DrawKind =
  | 'h' | 'v' | 'trend' | 'ray' | 'ext' | 'channel'
  | 'rect' | 'fib' | 'text' | 'measure' | 'long' | 'short'
  | 'hray' | 'info' | 'arrow' | 'avwap';   // the owner's TradingView bar, 3 Dec 2026

export interface Drawing { id: string; kind: DrawKind; pts: DrawPoint[]; color: string; text?: string }

/** Clicks needed to place each tool (long / short: entry, then stop; the target starts at
 *  twice the stop distance and is dragged from there). */
export const TOOL_POINTS: Record<DrawKind, number> = {
  h: 1, v: 1, text: 1, trend: 2, ray: 2, ext: 2, rect: 2, fib: 2, measure: 2, long: 2, short: 2, channel: 3,
  hray: 1, avwap: 1, info: 2, arrow: 2,
};

/** Points each kind is stored with (long / short gain the target as a third point). */
const STORED_POINTS: Record<DrawKind, number> = { ...TOOL_POINTS, long: 3, short: 3 };

export const MAX_DRAWINGS = 80;
export const drawKey = (s: string) => `chart_draw_v1:${s}`;

const KINDS = new Set<DrawKind>(Object.keys(TOOL_POINTS) as DrawKind[]);
const ID = /^[a-z0-9]{4,20}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const pt = (v: unknown): DrawPoint | null => {
  const o = v as { t?: unknown; p?: unknown } | null;
  const t = Number(o?.t), p = Number(o?.p);
  return Number.isFinite(t) && t > 0 && Number.isFinite(p) && p > 0 ? { t: Math.round(t), p } : null;
};

export function cleanDrawings(raw: unknown): Drawing[] {
  if (!Array.isArray(raw)) return [];
  const out: Drawing[] = [];
  for (const r of raw.slice(0, MAX_DRAWINGS) as Record<string, unknown>[]) {
    const kind = r?.kind as DrawKind;
    if (!KINDS.has(kind)) continue;
    // Old shape (30 Nov): { a, b }.
    const rawPts = Array.isArray(r.pts) ? r.pts : [r.a, r.b].filter(Boolean);
    const pts = (rawPts as unknown[]).map(pt).filter((x): x is DrawPoint => !!x).slice(0, STORED_POINTS[kind]);
    if (pts.length < TOOL_POINTS[kind]) continue;
    const d: Drawing = {
      id: typeof r.id === 'string' && ID.test(r.id) ? r.id : Math.random().toString(36).slice(2, 12),
      kind, pts,
      color: typeof r.color === 'string' && COLOR.test(r.color) ? r.color : '#facc15',
    };
    if (kind === 'text') d.text = String(r.text ?? '').slice(0, 200) || 'Note';
    out.push(d);
  }
  return out;
}

/** Anchored VWAP (hlc3 by volume) from the bar holding time `t`, one value per bar from there on. Null when the anchor is older
 *  than the first bar loaded (a later start would be a different line). `step` = the bar's seconds. */
export function anchoredVwap(bars: { t: number; h: number; l: number; c: number; v: number }[], t: number, step: number): { from: number; values: number[] } | null {
  const n = bars.length;
  if (!n || t < bars[0].t) return null;
  let i = bars.findIndex(b => b.t > t);
  i = i < 0 ? n - 1 : i - 1;                      // the last bar starting at or before t …
  if (t >= bars[i].t + step) i++;                 // … unless t is past its end (overnight): then the next one
  if (i >= n) return null;
  let pv = 0, v = 0;
  const values: number[] = [];
  for (let k = i; k < n; k++) { const b = bars[k], x = (b.h + b.l + b.c) / 3; pv += x * b.v; v += b.v; values.push(v > 0 ? pv / v : x); }
  return { from: i, values };
}

/** A long / short position's target, from its entry and stop: twice the stop distance. */
export const defaultTarget = (entry: number, stop: number) => entry + 2 * (entry - stop);

// ---- price alerts ----

export interface PriceAlert {
  id: string; s: string; price: number;
  dir: 'above' | 'below';   // fires when the price trades at or beyond `price` this way
  email: string;            // the admin who set it (from the session, never the form)
  createdAt: string;
}
export interface FiredAlert extends PriceAlert { firedAt: string; at: number }
export interface AlertStore { alerts: PriceAlert[]; fired: FiredAlert[] }

export const ALERTS_KEY = 'chart_alerts_v1';
export const MAX_ALERTS = 50;

/** Which way an alert set at `price` points, given the price when it was set. */
export const alertDir = (price: number, now: number): 'above' | 'below' => (price >= now ? 'above' : 'below');

/** Has `p` reached the alert's price the way it points? */
export const alertHit = (a: Pick<PriceAlert, 'price' | 'dir'>, p: number): boolean =>
  p > 0 && (a.dir === 'above' ? p >= a.price : p <= a.price);

/** A dragged alert line dropped at `price`: same alert, new price, direction from where the price is now. Null when the id is gone. */
export function moveAlertIn(store: AlertStore, id: string, price: number, now: number): AlertStore | null {
  if (!store.alerts.some(a => a.id === id)) return null;
  const px = Math.round(price * 10000) / 10000;
  return { ...store, alerts: store.alerts.map(a => (a.id === id ? { ...a, price: px, dir: alertDir(px, now) } : a)) };
}

/** An alert the browser saw hit: off the live list, onto the fired list (newest first, last 20). `won` is false when another
 *  screen or the email check took it first, so it is never emailed or listed twice. */
export function fireAlertIn(store: AlertStore, id: string, at: number, firedAt: string): { store: AlertStore; won: boolean } {
  const a = store.alerts.find(x => x.id === id);
  if (!a) return { store, won: false };
  return { store: { alerts: store.alerts.filter(x => x.id !== id), fired: [{ ...a, firedAt, at }, ...store.fired].slice(0, 20) }, won: true };
}

/** Alerts whose condition the current prices meet. */
export function dueAlerts(alerts: PriceAlert[], prices: Record<string, number>): { due: PriceAlert[]; at: Record<string, number> } {
  const due: PriceAlert[] = [];
  for (const a of alerts) {
    const p = prices[a.s];
    if (!(p > 0)) continue;
    if (alertHit(a, p)) due.push(a);
  }
  return { due, at: prices };
}
