'use client';

/* components/chart/EarningsMarks.tsx — the E badges at the foot of the price pane and the card on hover or click (owner,
 * 2 Dec 2026, after TradingView's). Dark blue = beat on earnings, red = missed, amber = in line, grey = not out yet. */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { IChartApi, Logical } from 'lightweight-charts';
import { poll } from '@/lib/poll';
import { etClock } from '@/lib/chart/indicators';
import { barFor, etMinutes, resultOf, sampleReports, session, surprise, type Report, type Result } from '@/lib/chart/earnings';

const CACHE = new Map<string, { at: number; p: Promise<Report[] | null> }>();
const KEEP = 600_000;
function load(s: string, maxAge: number): Promise<Report[] | null> {
  const hit = CACHE.get(s);
  if (hit && Date.now() - hit.at < maxAge) return hit.p;
  const p = fetch(`/api/admin/chart/earnings?s=${encodeURIComponent(s)}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
    .then(j => (Array.isArray(j?.reports) ? (j.reports as Report[]) : null)).catch(() => null)
    .then(v => { if (!v) CACHE.delete(s); return v; });   // a failed load is tried again next time
  CACHE.set(s, { at: Date.now(), p });
  return p;
}

const tone = (r: Result) => (r === 'beat' ? 'var(--up)' : r === 'miss' ? 'var(--down)' : r === 'inline' ? 'var(--warn)' : 'var(--muted)');
/** The badge, its line and the card's edge: a beat is dark blue, a miss dark red (owner, 2 Dec 2026), the words in the card stay green / red. */
const badge = (r: Result) => (r === 'beat' ? '#1f4fa8' : r === 'miss' ? '#a82a3c' : tone(r));
const eps = (v: number | null) => (v == null ? '—' : v < 0 ? `−${fix(-v)}` : fix(v));
const fix = (v: number) => (Math.abs(v * 100 - Math.round(v * 100)) < 1e-6 ? v.toFixed(2) : v.toFixed(3));
const money = (v: number | null) => {
  if (v == null) return '—';
  const a = Math.abs(v), t = a >= 1e9 ? `${(a / 1e9).toFixed(2)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(2)}M` : `${(a / 1e3).toFixed(0)}K`;
  return `${v < 0 ? '−' : ''}$${t}`;
};
const day = (k: string) => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', day: '2-digit', month: 'short', year: '2-digit', timeZone: 'UTC' });
const month = (k: string) => new Date(`${k}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const clock = (t: number) => { const m = etMinutes(t), h = Math.floor(m / 60); return `${h % 12 || 12}:${String(m % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const WHEN = { pre: 'before the open', post: 'after the close', day: 'during the session' } as const;

export default function EarningsMarks({ sym, tf, bars, chart, height, width, fixture }: {
  sym: string; tf: 'intraday' | 'D' | 'W'; bars: { t: number }[]; chart: IChartApi | null; height: number; width: number; fixture: boolean;
}) {
  const [got, setGot] = useState<{ s: string; reports: Report[] } | null>(null);
  const reports = got?.s === sym ? got.reports : null;
  useEffect(() => {
    if (fixture) { setGot({ s: sym, reports: sampleReports(Date.now()) }); return; }
    let on = true;
    load(sym, KEEP).then(r => { if (on && r) setGot({ s: sym, reports: r }); });
    return () => { on = false; };
  }, [sym, fixture]);
  // On a report day, look again until the result and its time are in.
  const today = etClock(Date.now()).date;
  const waiting = !!reports?.some(r => r.date === today && (r.eps == null || r.at == null));
  useEffect(() => {
    if (!waiting || fixture) return;
    let on = true;
    const stop = poll(() => { load(sym, 110_000).then(r => { if (on && r) setGot({ s: sym, reports: r }); }); }, 120_000);
    return () => { on = false; stop(); };
  }, [waiting, sym, fixture]);

  const marks = useMemo(() => {
    if (!reports?.length || !bars.length) return [];
    const dates = bars.map(b => etClock(b.t).date);
    return reports.flatMap(r => { const i = barFor(r, bars, dates, tf); return i == null ? [] : [{ r, i }]; });
  }, [reports, bars, tf]);

  // Where each badge sits, re-read whenever the chart moves.
  const [xs, setXs] = useState<(number | null)[]>([]);
  useEffect(() => {
    if (!chart || !marks.length) { setXs([]); return; }
    let raf = 0;
    const place = () => { raf = 0;
      try {
        const ts = chart.timeScale(), w = ts.width();
        const next = marks.map(m => { const x = ts.logicalToCoordinate(m.i as unknown as Logical); return x == null || x < 0 || x > w ? null : Math.round(x); });
        setXs(prev => (prev.length === next.length && prev.every((v, k) => v === next[k]) ? prev : next));
      } catch { /* chart mid-rebuild */ }
    };
    const ask = () => { if (!raf) raf = requestAnimationFrame(place); };
    ask();
    const ts = chart.timeScale();
    ts.subscribeVisibleLogicalRangeChange(ask); ts.subscribeSizeChange(ask);
    return () => { cancelAnimationFrame(raf); try { ts.unsubscribeVisibleLogicalRangeChange(ask); ts.unsubscribeSizeChange(ask); } catch { /* chart gone */ } };
  }, [chart, marks, width]);

  const [open, setOpen] = useState<{ date: string; pinned: boolean; box: DOMRect; host: HTMLElement } | null>(null);
  const shut = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hold = useCallback(() => { if (shut.current) clearTimeout(shut.current); shut.current = null; }, []);
  const leave = useCallback(() => { hold(); shut.current = setTimeout(() => setOpen(o => (o?.pinned ? o : null)), 180); }, [hold]);
  useEffect(() => { setOpen(null); }, [sym, tf]);
  useEffect(() => hold, [hold]);
  const cardRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { const t = e.target as HTMLElement; if (!cardRef.current?.contains(t) && !t.closest?.('[data-earn]')) setOpen(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(null); };
    window.addEventListener('pointerdown', down, true); window.addEventListener('keydown', key);
    return () => { window.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key); };
  }, [open]);

  const shown = open ? reports?.find(r => r.date === open.date) ?? null : null;
  return (
    <>
      {marks.map((m, k) => {
        const x = xs[k];
        if (x == null) return null;
        const c = badge(resultOf(m.r)), on = open?.date === m.r.date;
        return (
          <React.Fragment key={m.r.date}>
            {on && <div className="pointer-events-none absolute top-0 z-10 w-0 border-l border-dashed" style={{ left: x, height, borderColor: c }} />}
            <button data-earn aria-label={`${sym} earnings, ${day(m.r.date)}`}
              onPointerEnter={e => { if (e.pointerType === 'touch') return; hold(); const el = e.currentTarget, box = el.getBoundingClientRect(), host = el.closest<HTMLElement>('.ctt-chart') ?? document.body; setOpen(o => (o?.date === m.r.date ? o : { date: m.r.date, pinned: false, box, host })); }}   // read before setOpen: the event's target is gone by the time React runs it
              onPointerLeave={e => { if (e.pointerType !== 'touch') leave(); }}
              onClick={e => { const box = e.currentTarget.getBoundingClientRect(), host = e.currentTarget.closest<HTMLElement>('.ctt-chart') ?? document.body; setOpen(o => (o?.date === m.r.date && o.pinned ? null : { date: m.r.date, pinned: true, box, host })); }}
              className="absolute z-30 grid h-[15px] w-[15px] place-items-center rounded-[3px] text-[9px] font-bold leading-none text-white outline-none hover:brightness-110 focus-visible:ring-1 focus-visible:ring-white"
              style={{ left: x - 7, top: height - 17, background: c, borderRadius: '3px 3px 6px 6px' }}>E</button>
          </React.Fragment>
        );
      })}
      {shown && open && createPortal(
        <Card key={shown.date} ref={cardRef} sym={sym} r={shown} all={reports ?? []} box={open.box} onEnter={hold} onLeave={leave} />, open.host)}
    </>
  );
}

const W = 268;
const Card = React.forwardRef<HTMLDivElement, { sym: string; r: Report; all: Report[]; box: DOMRect; onEnter: () => void; onLeave: () => void }>(function Card({ sym, r, all, box, onEnter, onLeave }, ref) {
  const [list, setList] = useState(false);
  const res = resultOf(r), c = badge(res), when = session(r.at), out = r.eps != null || r.rev != null;
  const left = Math.max(8, Math.min(box.left + box.width / 2 - W / 2, window.innerWidth - W - 8));
  const bottom = Math.max(8, window.innerHeight - box.top + 6);
  const block = (title: string, a: number | null, e: number | null, f: (v: number | null) => string) => {
    const s = surprise(a, e), t = !s || Math.abs(s.d) < 1e-9 ? 'inline' : s.d > 0 ? 'beat' : 'miss';
    return (
      <div className="mt-2">
        <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">{title}</div>
        <Line k="Reported" v={a == null ? 'Not out yet' : f(a)} />
        <Line k="Forecast" v={f(e)} />
        {s && <div className="flex justify-between font-semibold" style={{ color: tone(t) }}><span>{t === 'inline' ? 'In line' : t === 'beat' ? 'Beat' : 'Missed'}</span><span>{s.d > 0 ? '+' : ''}{f(s.d)}{s.pct != null ? ` (${s.pct > 0 ? '+' : s.pct < 0 ? '−' : ''}${Math.abs(s.pct).toFixed(2)}%)` : ''}</span></div>}
      </div>
    );
  };
  return (
    <div ref={ref} role="dialog" aria-label={`${sym} earnings`} onPointerEnter={onEnter} onPointerLeave={e => { if (e.pointerType !== 'touch') onLeave(); }}
      className="fixed z-[9999] overflow-y-auto rounded-lg border border-[var(--line2)] bg-[var(--panel)] px-3 py-2.5 text-[11px] leading-[1.6] tabular-nums text-[var(--text)] shadow-2xl"
      style={{ left, bottom, width: W, maxHeight: Math.max(120, box.top - 14), borderLeft: `4px solid ${c}` }}>
      <div className="mb-1 flex items-center gap-2 text-[12px] font-semibold">
        <span className="grid h-[16px] w-[16px] place-items-center rounded-[3px] border text-[10px]" style={{ borderColor: c, color: c }}>E</span>
        {sym} earnings {out ? '' : '· coming up'}
      </div>
      <Line k="Date" v={day(r.date)} />
      {when && r.at != null && <Line k="Time" v={`${clock(r.at)} ET · ${WHEN[when]}`} tip="When the results reached the SEC" />}
      {r.period && <Line k="Quarter ended" v={month(r.period)} />}
      {block('Earnings per share', r.eps, r.epsEst, eps)}
      {block('Revenue', r.rev, r.revEst, money)}
      <button onClick={() => setList(v => !v)} aria-expanded={list} className="mt-2.5 rounded-md border border-[var(--line2)] px-2 py-0.5 text-[11px] text-[var(--muted)] hover:text-[var(--text)]">{list ? 'Hide past earnings' : `See all ${sym} earnings`}</button>
      {list && (
        <div className="mt-1.5 text-[10px]">
          <div className={`${ROW} text-[var(--faint)]`}><span>Date</span><span className="text-right">EPS</span><span className="text-right">Fcst</span><span className="text-right">Revenue</span><span className="text-right">Fcst</span></div>
          {all.filter(x => x.eps != null || x.rev != null).map(x => (
            <div key={x.date} className={ROW}>
              <span className="text-[var(--muted)]">{new Date(`${x.date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: '2-digit', timeZone: 'UTC' })}</span>
              <span className="text-right font-semibold" style={{ color: shade(x.eps, x.epsEst) }}>{eps(x.eps)}</span><span className="text-right text-[var(--muted)]">{eps(x.epsEst)}</span>
              <span className="text-right font-semibold" style={{ color: shade(x.rev, x.revEst) }}>{money(x.rev)}</span><span className="text-right text-[var(--muted)]">{money(x.revEst)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
});
const ROW = 'grid grid-cols-[62px_32px_36px_1fr_1fr] gap-x-1.5';
const shade = (a: number | null, e: number | null) => { const s = surprise(a, e); return !s ? 'var(--text)' : tone(Math.abs(s.d) < 1e-9 ? 'inline' : s.d > 0 ? 'beat' : 'miss'); };
function Line({ k, v, tip }: { k: string; v: string; tip?: string }) {
  return <div className="flex justify-between gap-3" title={tip}><span className="text-[var(--muted)]">{k}</span><span>{v}</span></div>;
}
