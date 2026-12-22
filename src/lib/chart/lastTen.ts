/* lib/chart/lastTen.ts — the last ten minutes, 3:50-4:00 ET, on SOXL and SOXS (owner, 22 Dec 2026: "can we build this into TD, the
 * last 10 minutes?"). What the strip says at each moment; the 3:55 rule itself is lib/chart/closeBreak. It only tells, never trades.
 *
 * Measured on 30 closes, 9 Nov - 21 Dec 2026 (SOXL, 1-minute bars): volume jumps at 3:50 (about 3x a 3:40-3:49 minute) and again at
 * 3:55 (2-4x until 9 Dec, about 9x since 14 Dec). After a 1%+ last ten minutes the next open went the other way 12 of 18 times,
 * but it was a coin flip (6 of 12) before 14 Dec. */

import { etClock, CLOSE_BREAK, type CloseBreakNote } from './closeBreak';

export const LAST_TEN = { from: 950 * 60, to: 960 * 60, hide: 965 * 60 };
export type MinBar = { t: number; o: number; c: number; v: number };

export interface LastTenBars { from: number | null; vol: number | null; m355: number | null; close: number | null }
/** One ticker's own numbers from its 1-minute bars: the 3:50 open, the last finished minute's volume against a normal 3:40s minute,
 *  the 3:55 minute's move once it is finished, and the last price of the day once the bell has rung. */
export function readBars(bars: MinBar[], now: number): LastTenBars {
  const { day, sec } = etClock(now), m = new Map<number, MinBar>();
  for (let i = bars.length - 1; i >= 0 && bars[i].t > now - 90 * 60_000; i--) {
    const c = etClock(bars[i].t);
    if (c.day === day) m.set(Math.floor(c.sec / 60), bars[i]);
  }
  const quiet = Array.from({ length: 10 }, (_, i) => m.get(940 + i)?.v ?? 0).filter(v => v > 0);
  const base = quiet.length >= 5 ? quiet.reduce((a, b) => a + b, 0) / quiet.length : 0;
  const cur = Math.floor(sec / 60), done = m.get(Math.min(cur - 1, 959)), b355 = m.get(955);
  return {
    from: m.get(950)?.o ?? null,
    vol: base > 0 && cur > 950 && done ? done.v / base : null,
    m355: cur >= 956 && b355 && b355.o > 0 ? (b355.c / b355.o - 1) * 100 : null,
    close: cur >= 960 ? m.get(959)?.c ?? null : null,
  };
}

export const pctFrom = (from: number | null | undefined, p: number | null | undefined) => (from && p ? (p / from - 1) * 100 : null);
export const arrow = (x: number) => `${x > 0 ? '↑' : x < 0 ? '↓' : ''}${Math.abs(x).toFixed(1)}%`;

/** `call`: the answer in capitals (owner, 22 Dec 2026: "I need it to tell if its possibly a go"). */
export interface LastTenLine { call?: string; text: string; small?: string; lean?: 'up' | 'down' }
/** The strip's sentence. `soFar`: SOXL's 3:55 minute while it is forming; `m355`: once finished; `move`: SOXL since 3:50. */
export function lastTenLine(sec: number, note: CloseBreakNote | null, soFar: number | null, m355: number | null, move: number | null): LastTenLine {
  if (sec >= LAST_TEN.to) {
    if (move == null) return { text: 'Last 10 minutes not seen' };
    return { text: `SOXL's last 10 minutes: ${arrow(move)}`,
      small: Math.abs(move) >= 1 ? 'After 1%+ the next open went the other way 12 of 18 times · a coin flip before 14 Dec' : undefined };
  }
  if (sec < CLOSE_BREAK.openAt) return { text: 'First burst. The GO / NO GO call comes at 1:56' };
  if (sec < CLOSE_BREAK.closeAt) {
    if (soFar == null) return { text: '1:55 minute under way. Call at 1:56' };
    return { text: `1:55 minute so far: SOXL ${arrow(soFar)}. ${Math.abs(soFar) >= CLOSE_BREAK.minPct ? `GO building for ${soFar > 0 ? 'SOXL' : 'SOXS'}, decided at 1:56` : `Needs ${CLOSE_BREAK.minPct}% for a GO`}` };
  }
  if (note) {
    const up = (note.s === 'SOXL') === (note.pct > 0);
    return { call: `POSSIBLE GO: ${up ? 'SOXL' : 'SOXS'}`, text: `1:55 minute: ${note.s} ${arrow(note.pct)}. Out by 1:59`,
      small: '2026: right 73%, +0.55% a trade · flat 2022-25 · fills untested', lean: up ? 'up' : 'down' };
  }
  if (m355 == null) return { text: sec < CLOSE_BREAK.closeAt + 60 ? 'Reading the 1:55 minute' : '1:55 minute not seen' };
  return Math.abs(m355) >= CLOSE_BREAK.minPct
    ? { call: 'TOO LATE', text: `The 1:55 minute was SOXL ${arrow(m355)}, but the entry was at 1:56` }
    : { call: 'NO GO', text: `Quiet 1:55 minute: SOXL ${arrow(m355)}, needed ${CLOSE_BREAK.minPct}%` };
}

/** The pop-up over the page: at 1:50, then the call at 1:56 (a GO stays until its 1:59 exit). The strip alone was missed on its first
 *  day (owner, 22 Dec 2026: "no strip and alerts at all"; it was running, and that day's call was a GO). */
export interface LastTenPop { id: 'start' | 'go' | 'nogo'; call: string; text: string; small?: string; lean?: 'up' | 'down'; bell: boolean }
export function lastTenPop(sec: number, note: CloseBreakNote | null, m355: number | null): LastTenPop | null {
  if (sec >= LAST_TEN.from && sec < LAST_TEN.from + 60) return { id: 'start', call: 'LAST 10 MINUTES', text: 'SOXL / SOXS. The GO / NO GO call comes at 1:56', bell: true };
  if (sec < CLOSE_BREAK.closeAt || sec >= CLOSE_BREAK.until) return null;
  const l = lastTenLine(sec, note, null, m355, null);
  if (note) return { id: 'go', call: l.call!, text: l.text, small: l.small, lean: l.lean, bell: true };
  return l.call === 'NO GO' && sec < CLOSE_BREAK.closeAt + 60 ? { id: 'nogo', call: l.call, text: l.text, bell: false } : null;
}

/** Time left to the bell, "6:12". */
export const toBell = (sec: number) => { const s = Math.max(0, LAST_TEN.to - sec); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
