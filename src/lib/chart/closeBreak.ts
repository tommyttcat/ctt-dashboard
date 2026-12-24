/* lib/chart/closeBreak.ts — the 3:55 ET heads-up (owner, 15 Dec 2026: "yes, add it").
 *
 * SOXL / SOXS have made their biggest moves of the day in the last five minutes, at the closing auction (1:55 the owner's
 * time). The tested rule: when the 3:55-3:56 ET minute moves 0.5% or more, going the same way at 3:56 and out at the 3:59
 * close was right 73% of the time in 2026, +0.55% a trade after 0.05% cost (70 trades, Polygon 1-minute bars). It was flat
 * 2022-2025, fading it lost, and fills in that minute are untested. This only tells; it never trades.
 *
 * The 3:55 minute's open is the last price seen in the 15 s before 3:55:00; its close the first price in the 15 s after
 * 3:56:00. A price outside those windows is not that minute, so nothing is said. */

import { rthClose } from '../marketCalendar';

export const CLOSE_BREAK = { syms: ['SOXL', 'SOXS'] as const, minPct: 0.5, openAt: 955 * 60, closeAt: 956 * 60, slack: 15, until: 959 * 60 };

export interface CloseBreakNote { s: string; pct: number; from: number; to: number; at: number }

/** ET calendar date and seconds since ET midnight. */
const ET_FMT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export function etClock(ms: number): { day: string; sec: number } {
  const p = Object.fromEntries(ET_FMT.formatToParts(new Date(ms)).map(x => [x.type, x.value]));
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

/** The 3:55 ET minute on past days, for the chart marker (owner, 15 Dec 2026: "mark the 1:55 break on the chart too"). From
 *  1-minute bars (t = bar start, ms): the 3:55 minute's move, and following it from the 3:56 open to the 3:59 close. */
export interface CloseBreakMark { t: number; pct: number; follow: number | null; tip: string }
export function closeBreakMarks(m1: { t: number; o: number; c: number }[], minPct = CLOSE_BREAK.minPct): CloseBreakMark[] {
  const days = new Map<string, Map<number, { t: number; o: number; c: number }>>();
  for (const b of m1) {
    const { day, sec } = etClock(b.t), m = Math.floor(sec / 60);
    if (m < 955 || m > 959) continue;
    let d = days.get(day);
    if (!d) { d = new Map(); days.set(day, d); }
    d.set(m, b);
  }
  const out: CloseBreakMark[] = [];
  for (const [day, d] of days) {
    if (rthClose(day) < 960) continue;   // a half day closes at 1 pm: 3:55 is after hours
    const b = d.get(955);
    if (!b || !(b.o > 0)) continue;
    const pct = (b.c / b.o - 1) * 100;
    if (Math.abs(pct) < minPct) continue;
    const a = d.get(956), z = d.get(959);
    const follow = a && z && a.o > 0 ? (pct > 0 ? 1 : -1) * (z.c / a.o - 1) * 100 : null;
    const f = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(1)}%`;
    out.push({ t: b.t, pct, follow, tip: `1:55 break (the 3:55 ET minute, 1:55 Mountain): ${f(pct)}`
      + (follow == null ? '' : `\nFollowing it 3:56 → 3:59: ${f(follow)}`)
      + `\n2026: following it was right 73%, +0.55% a trade (flat 2022-25); the next day reversed 11 of 18 moves of 1%+ · untested live` });
  }
  return out;
}
