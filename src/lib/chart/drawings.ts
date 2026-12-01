/* lib/chart/drawings.ts — the CTT chart's drawings and price alerts: shapes and validation.
 * Pure, no imports — shared by the API routes and the page.
 *
 * Drawing times are bar times in the chart's own time axis: UTC seconds of the New York wall
 * clock (lib/chart/indicators etClock), so a line drawn on the phone lands on the same bar on the
 * desktop. Prices are plain prices.
 */

export interface DrawPoint { t: number; p: number }
export interface Drawing { id: string; kind: 'h' | 'trend'; a: DrawPoint; b?: DrawPoint; color: string }

export const MAX_DRAWINGS = 60;
export const drawKey = (s: string) => `chart_draw_v1:${s}`;

const ID = /^[a-z0-9]{4,20}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const pt = (v: any): DrawPoint | null => {
  const t = Number(v?.t), p = Number(v?.p);
  return Number.isFinite(t) && t > 0 && Number.isFinite(p) && p > 0 ? { t: Math.round(t), p } : null;
};

export function cleanDrawings(raw: unknown): Drawing[] {
  if (!Array.isArray(raw)) return [];
  const out: Drawing[] = [];
  for (const r of raw.slice(0, MAX_DRAWINGS) as any[]) {
    const kind = r?.kind === 'trend' ? 'trend' : r?.kind === 'h' ? 'h' : null;
    const a = pt(r?.a), b = kind === 'trend' ? pt(r?.b) : null;
    if (!kind || !a || (kind === 'trend' && !b)) continue;
    out.push({
      id: typeof r.id === 'string' && ID.test(r.id) ? r.id : Math.random().toString(36).slice(2, 12),
      kind, a, ...(b ? { b } : {}),
      color: typeof r.color === 'string' && COLOR.test(r.color) ? r.color : '#facc15',
    });
  }
  return out;
}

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

/** Alerts whose condition the current prices meet. */
export function dueAlerts(alerts: PriceAlert[], prices: Record<string, number>): { due: PriceAlert[]; at: Record<string, number> } {
  const due: PriceAlert[] = [];
  for (const a of alerts) {
    const p = prices[a.s];
    if (!(p > 0)) continue;
    if ((a.dir === 'above' && p >= a.price) || (a.dir === 'below' && p <= a.price)) due.push(a);
  }
  return { due, at: prices };
}
