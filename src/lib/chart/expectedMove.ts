/**
 * Expected move (owner, 11 Dec 2026 — SMB Capital's "VIX ÷ 16"): last night's VIX close ÷ 16 is the options market's
 * one-day move for the S&P, as a % either side of yesterday's close. QQQ uses the same number (owner: "the Q and SPY
 * typically follow each other"); QQQ usually moves a little more than SPY, so it reaches the edges more often.
 *
 * Both closes come from the scorecard quote already on the page (price and % change → yesterday's close), so this
 * costs no data call. SMB's own test (2010–Nov 2026, not ours): the S&P closed inside the range ~81% of days; on days
 * that touched an edge it closed beyond it ~60% of the time — a target for partials, not a level to fade.
 */
import type { Tone } from './vpci';

export const EM_SYMS = new Set(['SPY', 'QQQ']);

type Q = { price: number; pct: number };
export interface ExpectedMove { pc: number; vix: number; pct: number; pts: number; up: number; dn: number; now: number; used: number }

/** Yesterday's close from a live price and today's % change. */
const prior = (q: Q) => q.price / (1 + q.pct / 100);

export function expectedMove(sym: string, quotes: Record<string, Q> | null | undefined): ExpectedMove | null {
  const s = quotes?.[sym.toUpperCase()], v = quotes?.VIX;
  if (!EM_SYMS.has(sym.toUpperCase()) || !s || !v || !(s.price > 0) || !(v.price > 0)) return null;
  const pc = Math.round(prior(s) * 100) / 100, vix = Math.round(prior(v) * 100) / 100;
  if (!(pc > 0) || !(vix > 0)) return null;
  const pct = vix / 16, pts = pc * pct / 100;
  return { pc, vix, pct, pts, up: pc + pts, dn: pc - pts, now: s.price, used: (s.price - pc) / pts };
}

/** The VPCI row's EM cell: dollars of room left to the expected-move line price is heading for, or how far past it
 *  (owner, 14 Dec 2026: "needs to be more intuitive"; it was the % of the move used, e.g. ↑57%). */
export function emCell(em: ExpectedMove): { key: string; table: 'metrics'; text: string; tone: Tone; tip: string } {
  const a = Math.abs(em.used), up = em.used >= 0, arrow = up ? '↑' : '↓', edge = up ? em.up : em.dn, name = up ? 'EM+' : 'EM−';
  const gap = Math.abs(edge - em.now), past = a >= 1;
  /* TARGET once price is within a tenth of the move of the line, or past it: SMB's spot for partials (owner, 14 Dec 2026:
     "make it show TARGET when it's a good partial"). */
  const target = a >= 0.9;
  const tone: Tone = target ? (up ? 'brightUp' : 'brightDown') : a >= 0.75 ? (up ? 'up' : 'down') : 'neutral';
  const text = target ? `${arrow} TARGET` : `${arrow} ${gap.toFixed(2)} left`;
  return {
    key: 'EM', table: 'metrics', text, tone,
    tip: (target ? `TARGET: a good spot to take partials ${up ? 'on longs' : 'on shorts'}. Not a level to fade.\n` : '') + (past ? `Past the expected-move ${up ? 'top' : 'bottom'} (${name} ${edge.toFixed(2)}) by ${gap.toFixed(2)}: an above-average day.\n`
      : `${gap.toFixed(2)} more ${up ? 'up' : 'down'} to the expected-move ${up ? 'top' : 'bottom'} (${name} ${edge.toFixed(2)}).\n`)
      + `Used ${Math.round(a * 100)}% of today's ±${em.pct.toFixed(2)}% (±${em.pts.toFixed(2)}): VIX ${em.vix.toFixed(2)} ÷ 16 around yesterday's close ${em.pc.toFixed(2)}.\n`
      + `A typical day uses about 75%. SMB's test (not ours): closes inside ~81% of days; days that touch an edge close beyond it ~60%.`,
  };
}
