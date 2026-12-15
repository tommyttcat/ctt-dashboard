/* lib/chart/closeBreak.ts — the 3:55 ET heads-up (owner, 15 Dec 2026: "yes, add it").
 *
 * SOXL / SOXS have made their biggest moves of the day in the last five minutes, at the closing auction (1:55 the owner's
 * time). The tested rule: when the 3:55-3:56 ET minute moves 0.5% or more, going the same way at 3:56 and out at the 3:59
 * close was right 73% of the time in 2026, +0.55% a trade after 0.05% cost (70 trades, Polygon 1-minute bars). It was flat
 * 2022-2025, fading it lost, and fills in that minute are untested. This only tells; it never trades.
 *
 * The 3:55 minute's open is the last price seen in the 15 s before 3:55:00; its close the first price in the 15 s after
 * 3:56:00. A price outside those windows is not that minute, so nothing is said. */

export const CLOSE_BREAK = { syms: ['SOXL', 'SOXS'] as const, minPct: 0.5, openAt: 955 * 60, closeAt: 956 * 60, slack: 15, until: 959 * 60 };

export interface CloseBreakNote { s: string; pct: number; from: number; to: number; at: number }

/** ET calendar date and seconds since ET midnight. */
export function etClock(ms: number): { day: string; sec: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, sec: (+p.hour % 24) * 3600 + +p.minute * 60 + +p.second };
}

export interface CloseBreakState { day: string; open: Record<string, number>; done: boolean }
export const freshState = (day = ''): CloseBreakState => ({ day, open: {}, done: false });

/** Feed one price. Returns the note when the 3:55 minute closes 0.5%+ away from its open (once a day, SOXL first). */
export function stepCloseBreak(st: CloseBreakState, s: string, p: number, ms: number): { st: CloseBreakState; note: CloseBreakNote | null } {
  const C = CLOSE_BREAK;
  if (!(p > 0) || !(C.syms as readonly string[]).includes(s)) return { st, note: null };
  const { day, sec } = etClock(ms);
  if (st.day !== day) st = freshState(day);
  if (st.done) return { st, note: null };
  if (sec >= C.openAt - C.slack && sec < C.openAt) return { st: { ...st, open: { ...st.open, [s]: p } }, note: null };
  if (sec < C.closeAt || sec >= C.closeAt + C.slack) return { st, note: null };
  const o = st.open[s];
  if (!o) return { st, note: null };
  if (s !== 'SOXL' && st.open.SOXL) return { st, note: null };   // SOXL decides when both are on screen
  const pct = (p / o - 1) * 100;
  return { st: { ...st, done: true }, note: Math.abs(pct) >= C.minPct ? { s, pct, from: o, to: p, at: ms } : null };
}

/** What to do, in the owner's words: which way, with which ticker, until when. */
export function closeBreakAdvice(n: CloseBreakNote): string {
  const soxlDown = n.s === 'SOXL' ? n.pct < 0 : n.pct > 0;
  return soxlDown ? 'Follow it down to 3:59 ET: SOXS, or sell SOXL' : 'Follow it up to 3:59 ET: SOXL, or sell SOXS';
}
