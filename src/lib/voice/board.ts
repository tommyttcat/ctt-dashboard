/* lib/voice/board.ts — the board Baxtor draws on while you talk (owner, 2 Jan 2027, after a video of an assistant that builds its own screen).
 * The assistant only picks WHAT to show (which stocks, which form, how far back); every number is filled in here from TapeDeck's own feeds, so it
 * cannot draw a made-up price. Drawn by components/chart/BaxtorBoard.
 *
 * Cost: a line or area chart is one bars request a stock (0 KV; browser-cached 10 s), the rest one live-quotes request. Only when asked; nothing refreshes by itself. */
import { barDate } from '../barDate';
import { etClock } from '../chart/indicators';
import type { Link } from './diagram';
import type { Pic } from './pictures';
import type { Drawn } from './chartRead';
import type { Src } from './study';

export const KINDS = ['line', 'area', 'bars', 'numbers', 'table'] as const;
export const RANGES = ['1D', '5D', '1M', '3M', '6M', '1Y'] as const;
export type BoardKind = (typeof KINDS)[number];
export type BoardRange = (typeof RANGES)[number];
export interface Line { t: string; pts: [number, number][]; chg: number }          // [time, close]; chg: % from the first to the last
export interface Row { t: string; price: number | null; chg: number | null; vol: number | null; hi: number | null; lo: number | null }
/** Besides prices: the to-do board, a diagram, pictures, or written lines. */
export type PanelKind = BoardKind | 'tasks' | 'diagram' | 'pictures' | 'note' | 'candles';
export interface Panel { id: number; kind: PanelKind; links?: Link[]; pics?: Pic[]; text?: string[]; web?: Src[]; title: string; at: number; range?: BoardRange; lines?: Line[]; rows?: Row[]; drawn?: Drawn; daily?: boolean }
export interface Board { panels: Panel[]; slots: Record<string, number> }           // slots: each stock keeps its colour while it is on the board
export const MAX_PANELS = 6, MAX_LINES = 6;

export const RANGE_TF: Record<BoardRange, '5m' | '15m' | 'D'> = { '1D': '5m', '5D': '15m', '1M': 'D', '3M': 'D', '6M': 'D', '1Y': 'D' };
const MONTHS: Partial<Record<BoardRange, number>> = { '1M': 1, '3M': 3, '6M': 6, '1Y': 12 };
export const daily = (r: BoardRange) => RANGE_TF[r] === 'D';

/** A stock's closes over the range. Intraday: regular hours, or whatever there is when a day has none yet (before the open). */
export function lineOf(t: string, raw: unknown, range: BoardRange): Line | null {
  const bars = (Array.isArray(raw) ? raw : []).filter((b): b is number[] => Array.isArray(b) && Number.isFinite(b[0]) && typeof b[4] === 'number' && b[4] > 0).sort((a, b) => a[0] - b[0]);
  if (bars.length < 2) return null;
  let keep = bars;
  if (daily(range)) {
    const from = new Date(bars[bars.length - 1][0]); from.setUTCMonth(from.getUTCMonth() - MONTHS[range]!);
    keep = bars.filter(b => b[0] >= from.getTime());
  } else {
    const byDay = new Map<string, number[][]>();
    for (const b of bars) { const d = etClock(b[0]).date; byDay.set(d, [...(byDay.get(d) ?? []), b]); }
    const open = (b: number[]) => { const m = etClock(b[0]).mins; return m >= 570 && m < 960; };
    keep = [...byDay.values()].slice(range === '1D' ? -1 : -5).flatMap(d => { const r = d.filter(open); return r.length > 1 ? r : d; });
  }
  if (keep.length < 2) return null;
  const pts = keep.map(b => [b[0], b[4]] as [number, number]);
  return { t, pts, chg: (pts[pts.length - 1][1] / pts[0][1] - 1) * 100 };
}
/** Adds a panel, or starts a fresh board with it. The to-do board stays through that, and there is only ever one. A stock that stays keeps its colour; a new one takes the first free. */
export function put(was: Board | null, p: Omit<Panel, 'id'>, add: boolean): Board {
  const old = (was?.panels ?? []).filter(x => (x.kind === 'tasks' ? p.kind !== 'tasks' : add)).slice(-(MAX_PANELS - 1));
  const panels = [...old, { ...p, id: Math.max(0, ...(was?.panels ?? []).map(x => x.id)) + 1 }];
  const on = [...new Set(panels.flatMap(x => x.lines?.map(l => l.t) ?? []))], slots: Record<string, number> = {};
  for (const t of on) if (was && t in was.slots) slots[t] = was.slots[t];
  for (const t of on) if (!(t in slots)) { let i = 0; while (Object.values(slots).includes(i)) i++; slots[t] = i; }
  return { panels, slots };
}
/** The lines on one time axis: every moment any of them has, in order (nights and weekends take no room). Values are % from the start when comparing. */
export function axis(lines: Line[]): { times: number[]; at: { t: string; vals: (number | null)[] }[]; pct: boolean; lo: number; hi: number } {
  const times = [...new Set(lines.flatMap(l => l.pts.map(p => p[0])))].sort((a, b) => a - b), pct = lines.length > 1;
  const at = lines.map(l => { const m = new Map(l.pts), base = l.pts[0][1]; return { t: l.t, vals: times.map(x => { const v = m.get(x); return v == null ? null : pct ? (v / base - 1) * 100 : v; }) }; });
  const all = at.flatMap(a => a.vals.filter((v): v is number => v != null)), lo = Math.min(...all, ...(pct ? [0] : [])), hi = Math.max(...all, ...(pct ? [0] : []));
  return { times, at, pct, lo, hi: hi > lo ? hi : lo + 1 };
}
export const timeWords = (ms: number, r: BoardRange): string => (daily(r)
  ? new Date(`${barDate(ms)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric', ...(r === '1Y' ? { year: '2-digit' } : {}) })
  : new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', ...(r === '5D' ? { weekday: 'short' } : {}), hour: 'numeric', minute: '2-digit' }));
