'use client';
/* components/chart/CloseBreak.tsx — the 3:55 ET heads-up on the desktop chart and the phone (lib/chart/closeBreak).
 *
 * Prices: the ones the chart panes already get (lib/chart/liveTicks), so nothing extra when SOXL or SOXS is on screen. When
 * neither is, one FMP quote for SOXL (api/admin/chart/list-quotes) just before 3:55:00 and one just after 3:56:00 ET: two
 * calls a day per open tab, owner only, no KV. Hidden tabs ask nothing (lib/poll). */

import { useCallback, useEffect, useRef, useState } from 'react';
import { CLOSE_BREAK, closeBreakAdvice, etClock, freshState, stepCloseBreak, type CloseBreakNote } from '@/lib/chart/closeBreak';
import { tapTicks } from '@/lib/chart/liveTicks';
import { getMarketDay } from '@/lib/marketCalendar';
import { playAlert } from '@/lib/chart/fillSound';
import { poll } from '@/lib/poll';

export function useCloseBreak(fixture: boolean, ready = true) {
  const [note, setNote] = useState<CloseBreakNote | null>(null);
  const st = useRef(freshState());
  const seen = useRef(0);   // last SOXL / SOXS price from a chart pane

  const feed = useCallback((s: string, p: number, ms: number) => {
    const r = stepCloseBreak(st.current, s, p, ms);
    st.current = r.st;
    if (r.note) { setNote(r.note); playAlert(`close-break-${r.st.day}`); }
  }, []);

  useEffect(() => tapTicks((s, t) => {
    if (!(CLOSE_BREAK.syms as readonly string[]).includes(s)) return;
    seen.current = Date.now();
    feed(s, t.p, Date.now());
  }), [feed]);

  // Neither ticker on a chart: ask for SOXL once in each window. Also takes yesterday's note down.
  useEffect(() => {
    if (fixture || !ready) return;
    const asked = new Set<string>();
    const tick = () => {
      const now = Date.now(), { day, sec } = etClock(now);
      setNote(n => (n && (etClock(n.at).day !== day || sec >= 960 * 60) ? null : n));
      if (getMarketDay(day).status !== 'open' || now - seen.current < 3_000) return;
      const C = CLOSE_BREAK;
      const win = sec >= C.openAt - 8 && sec < C.openAt ? 'open' : sec >= C.closeAt && sec < C.closeAt + 8 ? 'close' : null;
      if (!win || asked.has(`${day}${win}`)) return;
      asked.add(`${day}${win}`);
      fetch('/api/admin/chart/list-quotes?s=SOXL', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
        .then(j => { const p = j?.quotes?.SOXL?.p; if (p > 0) feed('SOXL', p, Date.now()); }).catch(() => {});
    };
    const stop = poll(tick, () => { const s = etClock(Date.now()).sec; return s >= 954 * 60 && s < 957 * 60 ? 1_000 : 30_000; });
    return stop;
  }, [fixture, ready, feed]);

  // Sample mode (?fixture=1): a test can push a price at a chosen time.
  useEffect(() => {
    if (!fixture) return;
    const w = window as unknown as { __cttCloseTick?: (s: string, p: number, ms: number) => void };
    w.__cttCloseTick = feed;
    return () => { delete w.__cttCloseTick; };
  }, [fixture, feed]);

  return { note, dismiss: useCallback(() => setNote(null), []) };
}

export function CloseBreakToast({ note, dismiss, onPick, phone = false }: { note: CloseBreakNote | null; dismiss: () => void; onPick: (s: string) => void; phone?: boolean }) {
  if (!note) return null;
  const up = note.pct > 0, col = up ? 'var(--up)' : 'var(--down)';
  return (
    <div role="alert" aria-live="assertive"
      className={`fixed z-[9998] ${phone ? 'inset-x-3 top-[calc(env(safe-area-inset-top)+8px)]' : 'bottom-4 left-1/2 w-[340px] -translate-x-1/2'}`}>
      <div className="flex items-start gap-3 rounded-xl border border-[var(--line2)] bg-[var(--panel)] p-3 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)]" style={{ borderLeft: `3px solid ${col}` }}>
        <button onClick={() => onPick(note.s)} className="min-w-0 flex-1 text-left">
          <div className="flex items-baseline gap-2 text-[13px]">
            <span className="font-semibold">{note.s}</span>
            <span className="tabular-nums" style={{ color: col }}>{up ? '↑' : '↓'} {Math.abs(note.pct).toFixed(1)}% in the 3:55 ET minute</span>
          </div>
          <div className="mt-0.5 text-[12px] text-[var(--text)]">{closeBreakAdvice(note)}</div>
          <div className="mt-0.5 text-[11px] text-[var(--muted)]">2026: right 73%, +0.55% a trade · flat 2022-25 · fills untested</div>
        </button>
        <button onClick={dismiss} aria-label="Close the 3:55 heads-up" className={`${phone ? 'h-11 w-11 -m-2' : 'h-6 w-6'} shrink-0 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]`}>×</button>
      </div>
    </div>
  );
}
