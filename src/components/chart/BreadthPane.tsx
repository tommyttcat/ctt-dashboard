'use client';

/* components/chart/BreadthPane.tsx — the "ATHI" chart: our own count of stocks at today's high (ATHI,
 * blue) and at today's low (ATLO, grey), with the owner's Adv Breadth Mom ("Market Breadth Analyzer"
 * [Highs vs Lows], lib/breadth/athi breadthMomentum) under it (owner, 1 Dec 2026).
 *
 * Type ATHI as a symbol in any pane. Counted every minute 7:00-16:00 ET from Polygon's snapshot of every
 * US ticker — api/breadth/athi/tick, lib/breadth/athi (15 min delayed until the Advanced plan).
 * Intraday timeframes show the last five sessions; D / W the closed days (the list starts 1 Dec 2026).
 *
 * Cost: past sessions are fetched once (browser-cached a day); today's once a minute in market
 * hours while the pane is open (lib/poll, paused in a hidden tab). One KV LRANGE a request, owner only.
 */

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createChart, createTextWatermark, createSeriesMarkers, LineSeries, HistogramSeries, LineStyle, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type UTCTimestamp, type MouseEventParams, type Time } from 'lightweight-charts';
import { poll, pollMs } from '@/lib/poll';
import { steadyAxis } from '@/lib/chart/steadyAxis';
import { isTradingDay } from '@/lib/marketCalendar';
import { bucketSamples, weeklyOf, breadthMomentum, BREADTH_MOM, BREADTH_MOM_COLORS, type Sample, type DailyPoint, type BreadthBar } from '@/lib/breadth/athi';
import { TF_MIN, intraday, type Tf, type Pal, type PaneHandle } from './ChartPane';

export const BREADTH_SYMS = ['ATHI', 'ATLO', 'MKM'];
export const isBreadthSym = (s: string) => BREADTH_SYMS.includes(s.toUpperCase());

const SESSIONS = 5;
const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/** The last `n` trading days through today (ET), oldest first. */
function lastSessions(n: number): string[] {
  const out: string[] = [];
  for (let i = 0; out.length < n && i < 20; i++) {
    const d = etDay(Date.now() - i * 86400_000);
    if (isTradingDay(d)) out.unshift(d);
  }
  return out;
}

/* Sample mode: a made-up day per session, so the pane can be looked at without production data. */
function fixtureSamples(d: string): Sample[] {
  let seed = [...d].reduce((a, ch) => a + ch.charCodeAt(0), 0);
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  const out: Sample[] = [];
  let h = 20, l = 20;
  for (let m = 570; m <= 960; m++) { h = Math.max(0, h + Math.round((rnd() - 0.48) * 6)); l = Math.max(0, l + Math.round((rnd() - 0.52) * 6)); out.push({ m, h, l, n: 920 }); }
  return out;
}

interface Props {
  id: string; sym: string; tf: Tf; active: boolean; multi: boolean;
  onActivate: (id: string) => void; pal: Pal; fixture: boolean;
  /** The phone's Market tab: the legend wraps, and an up/down swipe scrolls the page instead of the chart. */
  phone?: boolean;
}

const BreadthPane = forwardRef<PaneHandle, Props>(function BreadthPane({ id, sym, tf, active, multi, onActivate, pal, fixture, phone = false }, ref) {
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const sRef = useRef<{ hi: ISeriesApi<'Line'>; lo: ISeriesApi<'Line'>; mom: ISeriesApi<'Histogram'>; sig: ISeriesApi<'Line'>; dots: ISeriesMarkersPluginApi<Time> } | null>(null);
  const [days, setDays] = useState<Record<string, Sample[]>>({});
  const [daily, setDaily] = useState<DailyPoint[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const isIntra = intraday(tf);

  // ---- data ----
  const loadDay = useCallback(async (d: string) => {
    if (fixture) return fixtureSamples(d);
    const r = await fetch(`/api/admin/chart/athi?d=${d}`);
    if (!r.ok) throw new Error(String(r.status));
    return ((await r.json()).samples ?? []) as Sample[];
  }, [fixture]);

  useEffect(() => {
    let stale = false;
    setStatus('loading');
    if (!isIntra) {
      const load = () => (fixture ? Promise.resolve(lastSessions(60).map(d => { const s = fixtureSamples(d).at(-1)!; return { d, h: s.h, l: s.l }; }))
        : fetch('/api/admin/chart/athi?daily=1').then(r => (r.ok ? r.json() : Promise.reject(r.status))).then(j => (j.days ?? []) as DailyPoint[]))
        .then(x => { if (!stale) { setDaily(x); setStatus('ready'); } }).catch(() => { if (!stale) setStatus('error'); });
      load();
      return () => { stale = true; };
    }
    const dates = lastSessions(SESSIONS);
    Promise.all(dates.map(d => loadDay(d).then(s => [d, s] as const).catch(() => [d, [] as Sample[]] as const)))
      .then(rows => { if (!stale) { setDays(Object.fromEntries(rows)); setStatus('ready'); } });
    const today = etDay(Date.now());
    if (fixture || !dates.includes(today)) return () => { stale = true; };
    const stop = poll(() => { loadDay(today).then(s => { if (!stale) setDays(p => ({ ...p, [today]: s })); }).catch(() => {}); }, pollMs.marketHours(60_000, 900_000));
    return () => { stale = true; stop(); };
  }, [isIntra, fixture, loadDay]);

  const bars: BreadthBar[] = useMemo(() => {
    if (!isIntra) {
      const b = daily.map(p => ({ t: Date.UTC(+p.d.slice(0, 4), +p.d.slice(5, 7) - 1, +p.d.slice(8, 10)) / 1000, h: p.h, l: p.l }));
      return tf === 'W' ? weeklyOf(daily) : b;
    }
    return Object.keys(days).sort().flatMap(d => bucketSamples(d, days[d], TF_MIN[tf]));
  }, [isIntra, daily, days, tf]);
  const mk = useMemo(() => breadthMomentum(bars), [bars]);   // Adv Breadth Mom (the owner's Market Breadth Analyzer)

  // ---- chart ----
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const c = pal.chart;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { color: c.bg }, textColor: c.text, fontSize: 10, attributionLogo: false, fontFamily: 'ui-sans-serif, system-ui, -apple-system, "SF Pro Text", "Segoe UI", sans-serif', panes: { separatorColor: c.border, separatorHoverColor: c.cross } },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border }, timeScale: { borderColor: c.border, rightOffset: 8, barSpacing: 7, timeVisible: true },
      crosshair: { vertLine: { color: c.cross, labelBackgroundColor: c.crossLabel }, horzLine: { color: c.cross, labelBackgroundColor: c.crossLabel } },
      ...(phone ? { handleScroll: { vertTouchDrag: false } } : {}),
    });
    const hi = chart.addSeries(LineSeries, { color: c.candleUp, lineWidth: 2, priceLineVisible: false, title: 'ATHI' });
    const lo = chart.addSeries(LineSeries, { color: c.candleDown, lineWidth: 2, priceLineVisible: false, title: 'ATLO' });
    // Lower pane: Adv Breadth Mom — columns, orange signal, dashed zero, dotted ±50 (the Pine's hlines).
    const mom = chart.addSeries(HistogramSeries, { priceLineVisible: false, title: 'BRD Mom', base: 0 }, 1);
    const sig = chart.addSeries(LineSeries, { color: BREADTH_MOM_COLORS.signal, lineWidth: 2, priceLineVisible: false, lastValueVisible: false }, 1);
    mom.createPriceLine({ price: 0, color: '#787B86', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false });
    mom.createPriceLine({ price: BREADTH_MOM.ob, color: '#B71C1C', lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false });
    mom.createPriceLine({ price: BREADTH_MOM.os, color: '#089981', lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false });
    const dots = createSeriesMarkers(mom, []);
    chart.panes()[0]?.setStretchFactor(2.2);
    chart.panes()[1]?.setStretchFactor(1);
    const wm = chart.panes()[0] ? createTextWatermark(chart.panes()[0], {
      horzAlign: 'center', vertAlign: 'center',
      lines: [{ text: `${sym.toUpperCase()}, ${tf.replace('m', '')}`, color: 'rgba(148,163,184,0.10)', fontSize: 64 }, { text: 'Stocks at today’s high / low · BRD Mom', color: 'rgba(148,163,184,0.10)', fontSize: 26 }],
    }) : null;
    const onMove = (p: MouseEventParams<Time>) => setHover(p.time == null ? null : (p.time as number));
    chart.subscribeCrosshairMove(onMove);
    const axis = steadyAxis(chart);
    chartRef.current = chart; sRef.current = { hi, lo, mom, sig, dots };
    if (process.env.NODE_ENV === 'development') ((window as unknown as { __cttCharts?: Record<string, IChartApi> }).__cttCharts ??= {})[`breadth-${id}`] = chart;   // dev-only, for checks
    return () => { chart.unsubscribeCrosshairMove(onMove); wm?.detach(); axis.stop(); chart.remove(); chartRef.current = null; sRef.current = null; };
  }, [pal, sym, tf, phone]);

  useEffect(() => {
    const s = sRef.current;
    if (!s) return;
    const T = (t: number) => t as UTCTimestamp;
    s.hi.setData(bars.map(b => ({ time: T(b.t), value: b.h })));
    s.lo.setData(bars.map(b => ({ time: T(b.t), value: b.l })));
    s.mom.setData(bars.map((b, i) => ({ time: T(b.t), value: mk.val[i], color: mk.color[i] })));
    s.sig.setData(bars.map((b, i) => ({ time: T(b.t), value: mk.signal[i] })));
    s.dots.setMarkers([
      ...mk.ob.map(i => ({ time: T(bars[i].t), position: 'atPriceMiddle' as const, price: mk.val[i], shape: 'circle' as const, color: BREADTH_MOM_COLORS.obDot, size: 0.6 })),
      ...mk.os.map(i => ({ time: T(bars[i].t), position: 'atPriceMiddle' as const, price: mk.val[i], shape: 'circle' as const, color: BREADTH_MOM_COLORS.osDot, size: 0.6 })),
    ].sort((a, b) => a.time - b.time));
    frame();
  }, [bars, mk]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* Framed like the price charts (owner, 1 Dec 2026: "some spacing from the right"): the latest bars that fit at
     ~10 px or more, ~130 px clear of the axis; re-applied as samples arrive or the pane resizes, until the owner
     drags, scrolls or zooms it. */
  const touchedRef = useRef(false);
  const frame = () => {
    const chart = chartRef.current, n = bars.length;
    if (!chart || !n || touchedRef.current) return;
    const W = chart.timeScale().width();
    if (W < 200) return;
    /* A fixed ~10 px a bar, the latest ~130 px from the axis; a short history sits right-aligned with empty space
       on its left (as TradingView draws one) instead of 3-4 bars stretched across the pane (owner, 1 Dec 2026). */
    /* A wide pane with a real history (20+ bars) spreads it across the width, up to 24 px a bar (owner, 2 Dec 2026: "wasted space"). */
    const SP = n >= 20 ? Math.min(24, Math.max(10, (W - 130) / n)) : 10;
    chart.timeScale().setVisibleLogicalRange({ from: n - 1 - (W - 130) / SP, to: n - 1 + 130 / SP });
  };
  const frameRef = useRef(frame);
  frameRef.current = frame;
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    touchedRef.current = false;
    const touch = () => { touchedRef.current = true; };
    el.addEventListener('wheel', touch, { passive: true });
    el.addEventListener('pointerdown', touch);
    const ro = new ResizeObserver(() => frameRef.current());
    ro.observe(el);
    return () => { ro.disconnect(); el.removeEventListener('wheel', touch); el.removeEventListener('pointerdown', touch); };
  }, [sym, tf]);

  useImperativeHandle(ref, () => ({
    undo: () => {}, redo: () => {}, deleteSelected: () => {}, screenshot: () => {}, pickRange: () => {},
    pan: (dir: 1 | -1) => {
      touchedRef.current = true;
      const ts = chartRef.current?.timeScale(), r = ts?.getVisibleLogicalRange();
      if (!ts || !r) return;
      ts.scrollToPosition(ts.scrollPosition() + dir * Math.max(3, Math.round((r.to - r.from) / 10)), false);
    },
    zoom: (dir: 1 | -1) => {
      touchedRef.current = true;
      const ts = chartRef.current?.timeScale();
      if (ts) ts.applyOptions({ barSpacing: Math.max(0.5, Math.min(60, ts.options().barSpacing * (dir > 0 ? 1.3 : 1 / 1.3))) });
    },
    // ⌥R: back to the pane's default framing (owner, 1 Dec 2026), price scales fitted.
    resetView: () => { const c = chartRef.current; if (!c) return; touchedRef.current = false; frameRef.current(); c.panes().forEach((_, i) => c.priceScale('right', i).applyOptions({ autoScale: true })); },
    toggleInvert: () => false,
  }), []);

  const i = hover != null ? bars.findIndex(b => b.t === hover) : bars.length - 1;
  const hb = i >= 0 ? bars[i] : null, mv = i >= 0 ? mk.val[i] : null, sv = i >= 0 ? mk.signal[i] : null;
  const rising = i > 0 && mv != null && mv > mk.val[i - 1];
  const empty = status === 'ready' && bars.length === 0;
  /* How far the newest sample trails the clock (15 min on Polygon's delayed plan, ~0 on real time). */
  const lag = useMemo(() => {
    const today = days[etDay(Date.now())];
    if (!isIntra || !today?.length) return null;
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date()).map(x => [x.type, x.value]));
    return (+p.hour % 24) * 60 + +p.minute - Math.max(...today.map(x => x.m));
  }, [days, isIntra]);

  return (
    <div onPointerDownCapture={() => { if (!active) onActivate(id); }}
      className={`relative flex-1 min-w-0 min-h-0 flex flex-col ${multi ? `border ${active ? 'border-[var(--accent)]' : 'border-[var(--line)]'}` : ''}`}>
      {multi && (
        <div className="h-[26px] shrink-0 flex items-center gap-2 px-2.5 border-b border-[var(--line)] bg-[var(--panel)] text-[11px] tabular-nums select-none">
          <span className="font-semibold text-[var(--text)]">ATHI / ATLO</span>
          <span className="text-[var(--muted)]">{tf}</span>
        </div>
      )}
      <div className="relative flex-1 min-h-0">
        <div className="absolute left-3 top-2.5 z-10 pointer-events-none select-none text-[11px] leading-[1.6] tabular-nums">
          <div className={`flex items-center text-[var(--muted)] ${phone ? 'flex-wrap gap-x-2 pr-14' : 'gap-3'}`}>
            <span className="font-semibold text-[var(--text)]">ATHI / ATLO</span>
            <span>{tf}</span>
            {hb && <>
              <span>At high <b className="font-medium" style={{ color: pal.chart.candleUp }}>{hb.h}</b></span>
              <span>At low <b className="font-medium text-[var(--text)]">{hb.l}</b></span>
              {mv != null && <span>BRD Mom <b className="font-medium" style={{ color: mk.color[i] }}>{mv.toFixed(1)} {rising ? '↑' : '↓'}</b>{sv != null && <span style={{ color: BREADTH_MOM_COLORS.signal }}> · sig {sv.toFixed(1)}</span>}</span>}
            </>}
          </div>
          <div className="text-[10px] text-[var(--faint)]">All US stocks{lag != null && lag > 5 ? ` · data ${lag} min behind` : ''}</div>
        </div>
        {(status !== 'ready' || empty) && (
          <div className="absolute inset-0 z-10 grid place-items-center pointer-events-none text-[12px] text-[var(--muted)] text-center px-6">
            {status === 'loading' ? 'Loading…' : status === 'error' ? 'Breadth data did not load.' : isIntra ? 'No samples yet — counting runs every minute 9:30-16:00 ET on trading days.' : 'No closed days yet — the first lands at 16:00 ET.'}
          </div>
        )}
        <div ref={boxRef} className="absolute inset-0" />
      </div>
    </div>
  );
});

export default BreadthPane;
