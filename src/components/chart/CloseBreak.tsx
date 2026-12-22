'use client';
/* components/chart/CloseBreak.tsx — the last ten minutes on SOXL / SOXS, 3:50-4:00 ET, on the desktop chart and the phone
 * (lib/chart/lastTen; owner, 22 Dec 2026). A slim strip in the page's own layout, so it covers neither the chart nor an order button.
 * It carries the 3:55 heads-up (lib/chart/closeBreak, 15 Dec), and a pop-up with a bell at 3:50 and for the 3:56 call (the strip alone
 * was missed). Gone at 4:05 ET. Full days only. The Alerts menu's test button plays a made-up GO (TEST_EVENT), asking for nothing.
 *
 * Cost, per open and visible TapeDeck tab, owner only, no KV, nothing outside 3:50-4:01 ET:
 *   1-minute bars for both tickers once a minute: 24 Webull calls a day, at most 2 a minute of the shared 60
 *   prices: the ones the charts already get (lib/chart/liveTicks); only a ticker that is on no chart is asked for, every 5 s
 *   (2 s around 3:55 and 3:56): at most ~140 small FMP calls a day. Hidden tabs ask nothing (lib/poll). */

import { useCallback, useEffect, useRef, useState } from 'react';
import { CLOSE_BREAK, etClock, freshState, stepCloseBreak, type CloseBreakNote } from '@/lib/chart/closeBreak';
import { LAST_TEN, arrow, lastTenLine, lastTenPop, pctFrom, readBars, toBell, type LastTenBars, type MinBar } from '@/lib/chart/lastTen';
import { tapTicks } from '@/lib/chart/liveTicks';
import { getMarketDay } from '@/lib/marketCalendar';
import { playAlert } from '@/lib/chart/fillSound';
import { poll } from '@/lib/poll';

const SYMS = CLOSE_BREAK.syms as readonly string[];
interface Live { day: string; sec: number; px: Record<string, number>; from: Record<string, number>; bars: Record<string, LastTenBars>; open355: number | null; note: CloseBreakNote | null }

function useLastTen(fixture: boolean, ready = true) {
  const [live, setLive] = useState<Live | null>(null);
  const [hidden, setHidden] = useState(false);
  const st = useRef(freshState());
  const note = useRef<CloseBreakNote | null>(null);
  const seen = useRef<Record<string, number>>({});   // last price from a chart pane, per ticker
  const px = useRef<Record<string, number>>({}), from = useRef<Record<string, number>>({}), bars = useRef<Record<string, LastTenBars>>({});
  const day = useRef('');

  const newDay = useCallback((d: string) => {
    if (day.current === d) return;
    day.current = d; note.current = null; px.current = {}; from.current = {}; bars.current = {};
    setHidden(false);
  }, []);

  const feed = useCallback((s: string, p: number, ms: number) => {
    const c = etClock(ms);
    if (c.sec < LAST_TEN.from || c.sec >= LAST_TEN.to || getMarketDay(c.day).status !== 'open') return;   // after the bell it is post-market
    newDay(c.day);
    px.current[s] = p;
    if (c.sec < LAST_TEN.from + 15) from.current[s] ??= p;
    const r = stepCloseBreak(st.current, s, p, ms);
    st.current = r.st;
    if (r.note) { note.current = r.note; setHidden(false); }
  }, [newDay]);

  const paint = useCallback((ms: number) => {
    const c = etClock(ms);
    if (c.sec < LAST_TEN.from || c.sec >= LAST_TEN.hide || getMarketDay(c.day).status !== 'open') { setLive(null); return; }
    newDay(c.day);
    setLive({ day: c.day, sec: c.sec, px: { ...px.current }, from: { ...from.current }, bars: { ...bars.current },
      open355: st.current.day === c.day ? st.current.open.SOXL ?? null : null, note: note.current });
  }, [newDay]);

  useEffect(() => tapTicks((s, t) => {
    if (!SYMS.includes(s)) return;
    seen.current[s] = Date.now();
    feed(s, t.p, Date.now());
  }), [feed]);

  useEffect(() => {
    if (fixture || !ready) return;
    let askedAt = 0, barsMin = '', dead = false;
    const tick = () => {
      const now = Date.now(), c = etClock(now);
      paint(now);
      if (c.sec < LAST_TEN.from || c.sec >= LAST_TEN.to + 60 || getMarketDay(c.day).status !== 'open') return;
      const min = `${c.day}${Math.floor(c.sec / 60)}`;
      if (barsMin !== min && (c.sec % 60 >= 3 || !barsMin)) {   // a few seconds in, so the minute before is finished
        barsMin = min;
        for (const s of SYMS) {
          fetch(`/api/admin/chart/bars?s=${s}&tf=1m`).then(r => (r.ok ? r.json() : null)).then(j => {
            if (dead || !Array.isArray(j?.bars)) return;
            bars.current[s] = readBars((j.bars as number[][]).map(b => ({ t: b[0], o: b[1], c: b[4], v: b[5] })), Date.now());
          }).catch(() => {});
        }
      }
      if (c.sec >= LAST_TEN.to) return;
      const near = [CLOSE_BREAK.openAt, CLOSE_BREAK.closeAt].some(x => Math.abs(c.sec - x) <= 10);
      const miss = SYMS.filter(s => now - (seen.current[s] ?? 0) > 3_000);
      if (!miss.length || now - askedAt < (near ? 1_900 : 4_900)) return;
      askedAt = now;
      fetch(`/api/admin/chart/list-quotes?s=${miss.join(',')}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
        .then(j => { if (!dead) for (const s of miss) { const p = j?.quotes?.[s]?.p; if (p > 0) feed(s, p, Date.now()); } }).catch(() => {});
    };
    tick();
    const stop = poll(tick, () => { const s = etClock(Date.now()).sec; return s >= LAST_TEN.from - 60 && s < LAST_TEN.hide + 5 ? 1_000 : 30_000; });
    return () => { dead = true; stop(); };
  }, [fixture, ready, feed, paint]);

  // Sample mode (?fixture=1): a test can push a price, or a ticker's minute bars, at a chosen time.
  useEffect(() => {
    if (!fixture) return;
    const w = window as unknown as { __cttCloseTick?: (s: string, p: number, ms: number) => void; __cttCloseBars?: (s: string, b: MinBar[], ms: number) => void };
    w.__cttCloseTick = (s, p, ms) => { feed(s, p, ms); paint(ms); };
    w.__cttCloseBars = (s, b, ms) => { newDay(etClock(ms).day); bars.current[s] = readBars(b, ms); paint(ms); };
    return () => { delete w.__cttCloseTick; delete w.__cttCloseBars; };
  }, [fixture, feed, paint, newDay]);

  return { live: hidden ? null : live, all: live, dismiss: useCallback(() => setHidden(true), []) };
}

export const TEST_EVENT = 'ctt-last-ten-test';
const TEST_MS = 20_000;
/** The test: 22 Dec 2026's close in 20 seconds. */
function useTest(): Live | null {
  const [live, setLive] = useState<Live | null>(null);
  useEffect(() => {
    let stop: (() => void) | null = null;
    const end = () => { stop?.(); stop = null; setLive(null); };
    const run = () => {
      end();
      const t0 = Date.now(), from = { SOXL: 37.56, SOXS: 37.6 };
      const step = () => {
        const s = (Date.now() - t0) / 1000;
        if (s * 1000 >= TEST_MS) return end();
        const go = s >= 9, late = s >= 5;
        setLive({ day: `test${t0}`, sec: Math.floor(go ? CLOSE_BREAK.closeAt + s - 9 : late ? CLOSE_BREAK.openAt + 40 + s - 5 : LAST_TEN.from + s),
          px: late ? { SOXL: 38.21, SOXS: 36.95 } : from, from, bars: {}, open355: 37.54,
          note: go ? { s: 'SOXL', pct: 1.8, from: 37.54, to: 38.21, at: t0 } : null });
      };
      step(); stop = poll(step, 500);
    };
    window.addEventListener(TEST_EVENT, run);
    return () => { end(); window.removeEventListener(TEST_EVENT, run); };
  }, []);
  return live;
}

/** Top middle, clear of the order buttons and the price scale. */
function Pop({ live, onPick, phone }: { live: Live; onPick: (s: string) => void; phone: boolean }) {
  const [shut, setShut] = useState('');
  const pop = lastTenPop(live.sec, live.note, live.bars.SOXL?.m355 ?? null), key = pop ? `${live.day}-${pop.id}` : '', bell = !!pop?.bell;
  useEffect(() => { if (key && bell) playAlert(`last-ten-${key}`); }, [key, bell]);
  if (!pop || shut === key) return null;
  const c = pop.lean === 'up' ? 'var(--up)' : pop.lean === 'down' ? 'var(--down)' : 'var(--warn)', buy = pop.lean === 'down' ? 'SOXS' : 'SOXL';
  return (
    <div data-last-ten-pop role="alert" className={`fixed z-[9998] flex items-start gap-3 rounded-xl border-2 bg-[var(--panel)] p-4 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] ${phone ? 'inset-x-3 top-[calc(env(safe-area-inset-top)+8px)]' : 'left-1/2 top-24 w-[400px] max-w-[92vw] -translate-x-1/2'}`} style={{ borderColor: c }}>
      <button onClick={() => { onPick(buy); setShut(key); }} className="min-w-0 flex-1 text-left">
        <div className="text-[20px] font-bold leading-tight" style={{ color: c }}>{live.day.startsWith('test') ? 'TEST · ' : ''}{pop.call}</div>
        <div className="mt-1 text-[14px]">{pop.text}</div>
        {pop.small && <div className="mt-1 text-[11px] text-[var(--muted)]">{pop.small}</div>}
      </button>
      <button onClick={() => setShut(key)} aria-label="Close the last 10 minutes pop-up" className={`${phone ? 'h-11 w-11 -m-2' : 'h-6 w-6'} shrink-0 text-[18px] leading-none text-[var(--faint)] hover:text-[var(--text)]`}>×</button>
    </div>
  );
}

/** Holds its own state: it repaints every second, and the chart page around it must not. */
export function LastTenStrip({ fixture, ready, onPick, phone = false }: { fixture: boolean; ready: boolean; onPick: (s: string) => void; phone?: boolean }) {
  const { live: real, all, dismiss } = useLastTen(fixture, ready), test = useTest(), live = test ?? real;
  const pop = (test ?? all) && <Pop live={(test ?? all)!} onPick={onPick} phone={phone} />;
  if (!live) return pop;
  const { sec } = live, over = sec >= LAST_TEN.to;
  const row = SYMS.map(s => {
    const b = live.bars[s], p = (over ? b?.close : null) ?? live.px[s] ?? null;
    return { s, p, pct: pctFrom(b?.from ?? live.from[s], p) };
  });
  const line = lastTenLine(sec, live.note, pctFrom(live.open355, live.px.SOXL), live.bars.SOXL?.m355 ?? null, row[0].pct);
  const vol = live.bars.SOXL?.vol ?? null;
  const col = (x: number | null) => (!x ? 'var(--text)' : x > 0 ? 'var(--up)' : 'var(--down)');
  const edge = line.lean ? (line.lean === 'up' ? 'var(--up)' : 'var(--down)') : over ? 'var(--line2)' : 'var(--warn)';
  return (<>
    {pop}
    <div data-last-ten role="region" aria-label="Last 10 minutes, SOXL and SOXS" className="relative z-20 flex shrink-0 items-center gap-3 border-b border-[var(--line)] bg-[var(--panel)] py-1.5 pl-3 pr-1 text-[13px]" style={{ borderLeft: `5px solid ${edge}`, backgroundImage: `linear-gradient(color-mix(in srgb, ${edge} 14%, transparent), color-mix(in srgb, ${edge} 14%, transparent))` }}>
      <div className={`min-w-0 flex-1 ${phone ? '' : 'flex flex-wrap items-baseline gap-x-4'}`}>
        <div className={`flex flex-wrap items-baseline ${phone ? 'gap-x-2 text-[11px]' : 'gap-x-3'} tabular-nums`}>
          <span className="font-semibold">{over ? 'Closed' : `${toBell(sec)} left`}</span>
          {row.map(r => (
            <button key={r.s} onClick={() => onPick(r.s)} className={`${phone ? 'min-h-8' : ''} hover:underline`}>
              <span className="font-semibold">{r.s}</span> {r.p?.toFixed(2) ?? '…'} <span style={{ color: col(r.pct) }}>{r.pct == null ? '' : arrow(r.pct)}</span>
            </button>
          ))}
          {vol != null && <span className="text-[var(--muted)]">Vol {vol.toFixed(1)}x</span>}
        </div>
        <div aria-live="polite" className="min-w-0">
          {line.call && <span className="mr-2 text-[13px] font-bold" style={line.lean ? { color: edge } : undefined}>{line.call}</span>}
          <span>{line.text}</span>
          {line.small && <span className="ml-2 text-[11px] text-[var(--muted)]">{phone ? line.small.replace(', +0.55% a trade', '') : line.small}</span>}
        </div>
      </div>
      <button onClick={dismiss} aria-label="Close the last 10 minutes strip" className={`${phone ? 'h-11 w-11' : 'h-6 w-6'} shrink-0 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]`}>×</button>
    </div>
  </>);
}
