'use client';

/* components/chart/CttChart.tsx — the CTT chart (/admin/chart), v1, 30 Nov 2026.
 *
 * Owner-only first version of the owner's own charting tool, wired to the CTT dashboard:
 *   - candles + volume, 1m / 5m / 15m / 1h / D / W (lib/chart/feed: Webull real-time, else
 *     Polygon 15-min delayed — the source is always shown);
 *   - ported Pine indicators (lib/chart/indicators): EMA Clouds V1.7, OR & Period Levels V2.4,
 *     RMVE V1.4 (RME line + squeeze shading + regime), RMV V1.0;
 *   - CTT data: scan hits with the card's checklist colour, RS, stage, the levels the brief names;
 *   - the dashboard's summary cards as the watchlist (tap a name to chart it);
 *   - horizontal and trend lines, synced phone ↔ desktop; price alerts by email.
 * Phone first: one column, chart on top, CTT panel underneath; side panel from md up.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  createChart, createSeriesMarkers, CandlestickSeries, HistogramSeries, LineSeries, CrosshairMode, LineStyle,
  type IChartApi, type ISeriesApi, type IPriceLine, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
  type MouseEventParams,
} from 'lightweight-charts';
import InfoDot from '@/components/InfoDot';
import { poll, pollMs } from '@/lib/poll';
import {
  etClock, emaClouds, orLevels, levelLines, rmvSeries, rmeSeries, rmveRegime,
  type Bar, type ExactLevels, type OrMark, type RmveBar,
} from '@/lib/chart/indicators';
import { briefLevels, type BriefLevel } from '@/lib/chart/briefLevels';
import { computeStageDetail, stageHex } from '@/lib/indicators/stage';
import type { Drawing, AlertStore } from '@/lib/chart/drawings';
import { ShapesPrimitive, type Shape } from './primitives';
import { ChartPickCtx, ActiveChartProvider } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import { MarketDataProvider } from '@/components/MarketDataContext';

const MarketSummary = dynamic(() => import('@/components/MarketSummary'), { ssr: false, loading: () => <p className="p-6 text-[11px] text-slate-500">Loading the summary cards…</p> });

type Tf = '1m' | '5m' | '15m' | '1h' | 'D' | 'W';
const TFS: Tf[] = ['1m', '5m', '15m', '1h', 'D', 'W'];
const intraday = (tf: Tf) => tf !== 'D' && tf !== 'W';

type Toggles = { clouds: boolean; or: boolean; rmve: boolean; rmv: boolean; brief: boolean; vol: boolean };
const DEFAULT_TOGGLES: Toggles = { clouds: true, or: true, rmve: true, rmv: false, brief: true, vol: true };
const TOGGLE_LABEL: [keyof Toggles, string, string][] = [
  ['clouds', 'Clouds', 'CTT EMA Clouds V1.7: 8/9, 5/12, 34/50 on hl2, fill only, 85% transparent'],
  ['or', 'OR', 'CTT OR & Period Levels V2.4: ORH/ORL (5-min), PMH/PML, PDH/PDL, ±0.5 ATR from the open, ORB / Break / Fail / Spring / Reject marks. Intraday only'],
  ['rmve', 'RMVE', 'CTT RMVE V1.4: RME line (stretch from the 50 SMA), squeeze / expansion shading, regime cell'],
  ['rmv', 'RMV', 'CTT RMV V1.0: volatility rank 0-100 (composite ATR 5/10/15 over 15 bars)'],
  ['brief', 'Brief', 'Levels the analyst brief names for this ticker (read from its prose, so it can mislabel one)'],
  ['vol', 'Vol', 'Volume'],
];

const UP = '#34d399', DOWN = '#f43f5e';
const TIER_CLS: Record<string, string> = {
  green: 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30',
  yellow: 'text-amber-300 bg-amber-500/15 border-amber-500/30',
  red: 'text-rose-300 bg-rose-500/15 border-rose-500/30',
};
const TONE_CLS: Record<RmveBar['tone'], string> = { up: 'text-emerald-300', down: 'text-rose-300', warn: 'text-amber-300', neutral: 'text-slate-400' };
const badge = 'inline-block text-[9px] font-bold tabular-nums rounded border px-1.5 leading-[16px]';

/** Chart time: the New York wall clock, written as UTC seconds, so the axis reads ET. */
const toChartTime = (ms: number, daily: boolean): UTCTimestamp => {
  const { date, mins } = etClock(ms);
  const [y, m, d] = date.split('-').map(Number);
  return (Date.UTC(y, m - 1, d, daily ? 0 : Math.floor(mins / 60), daily ? 0 : mins % 60) / 1000) as UTCTimestamp;
};
const unpack = (rows: number[][]): Bar[] => rows.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
const fmt = (v: number | null | undefined) => (v == null ? '—' : v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
const roundPrice = (p: number) => (p >= 1 ? Math.round(p * 100) / 100 : Math.round(p * 10000) / 10000);
const rid = () => Math.random().toString(36).slice(2, 12);
const rsCls = (rs: number | null) => (rs == null ? 'text-slate-500 border-white/10' : rs >= 90 ? 'text-fuchsia-300 bg-fuchsia-500/15 border-fuchsia-500/30' : rs >= 80 ? 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30' : rs >= 70 ? 'text-sky-300 bg-sky-500/15 border-sky-500/30' : 'text-slate-400 bg-white/5 border-white/10');

interface CtxResp { hits: { src: string; label: string; tier: string | null; checks: [string, boolean | null][]; reds: string[]; rs: number | null; stage: string | null }[]; rs: number | null; rsAsOf: string | null; rsReason: string | null }
interface BarsResp { bars: number[][]; source: string; delayed: boolean; exact: ExactLevels | null }

function loadLocal<T>(k: string, d: T): T {
  try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; }
}

export default function CttChart() {
  const [sym, setSym] = useState('SPY');
  const [tf, setTf] = useState<Tf>('5m');
  const [input, setInput] = useState('SPY');
  const [toggles, setToggles] = useState<Toggles>(DEFAULT_TOGGLES);
  const [bars, setBars] = useState<Bar[]>([]);
  const [daily, setDaily] = useState<Bar[]>([]);
  const [meta, setMeta] = useState<{ source: string; delayed: boolean; at: number } | null>(null);
  const [exact, setExact] = useState<ExactLevels | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ctx, setCtx] = useState<CtxResp | null>(null);
  const [brief, setBrief] = useState<any>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [alerts, setAlerts] = useState<AlertStore>({ alerts: [], fired: [] });
  const [tool, setTool] = useState<'none' | 'h' | 'trend' | 'alert'>('none');
  const [pending, setPending] = useState<{ t: number; p: number } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [hover, setHover] = useState<{ bar: Bar | null; marks: string[] }>({ bar: null, marks: [] });
  const [ready, setReady] = useState(false);

  // ---- URL + saved settings ----
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const s = (q.get('s') || localStorage.getItem('ctt_chart_sym') || 'SPY').toUpperCase();
    const t = (q.get('tf') || localStorage.getItem('ctt_chart_tf') || '5m') as Tf;
    setSym(s); setInput(s); setTf(TFS.includes(t) ? t : '5m');
    setToggles(loadLocal('ctt_chart_toggles', DEFAULT_TOGGLES));
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    localStorage.setItem('ctt_chart_sym', sym); localStorage.setItem('ctt_chart_tf', tf);
    window.history.replaceState(null, '', `?s=${encodeURIComponent(sym)}&tf=${tf}`);
  }, [sym, tf, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_toggles', JSON.stringify(toggles)); }, [toggles, ready]);

  // ---- data ----
  const loadBars = useCallback(async (s: string, t: Tf, signal?: { stale: boolean }) => {
    const res = await fetch(`/api/admin/chart/bars?s=${encodeURIComponent(s)}&tf=${t}`, { cache: 'no-store' }).catch(() => null);
    if (signal?.stale) return;
    if (!res || !res.ok) {
      const j = await res?.json().catch(() => null);
      setErr(res?.status === 401 ? 'Signed out — sign in as admin.' : `No bars for ${s} (${j?.error ?? res?.status ?? 'network'})`);
      return;
    }
    const j = (await res.json()) as BarsResp;
    if (signal?.stale) return;
    setErr(null);
    setBars(unpack(j.bars)); setExact(j.exact); setMeta({ source: j.source, delayed: j.delayed, at: Date.now() });
    if (t === 'D') setDaily(unpack(j.bars));
  }, []);

  useEffect(() => {
    if (!ready) return;
    const sig = { stale: false };
    setBars([]); setExact(null); setHover({ bar: null, marks: [] }); fitNext.current = true;
    loadBars(sym, tf, sig);
    if (tf !== 'D') {
      fetch(`/api/admin/chart/bars?s=${encodeURIComponent(sym)}&tf=D`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null)).then((j: BarsResp | null) => { if (!sig.stale && j) setDaily(unpack(j.bars)); }).catch(() => {});
    }
    const stop = poll(() => loadBars(sym, tf, sig), pollMs.marketHours(intraday(tf) ? 15_000 : 60_000, 300_000));
    return () => { sig.stale = true; stop(); };
  }, [sym, tf, ready, loadBars]);

  useEffect(() => {
    if (!ready) return;
    let stale = false;
    setCtx(null);
    const load = () => fetch(`/api/admin/chart/context?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null)).then(j => { if (!stale && j) setCtx(j); }).catch(() => {});
    load();
    const stop = poll(load, 300_000);
    return () => { stale = true; stop(); };
  }, [sym, ready]);

  useEffect(() => {
    const load = () => fetch('/api/analyst/brief').then(r => (r.ok ? r.json() : null)).then(j => { if (j && !j.pending) setBrief(j); }).catch(() => {});
    load();
    return poll(load, 300_000);
  }, []);

  useEffect(() => {
    if (!ready) return;
    let stale = false;
    setDrawings([]); drawLoaded.current = null;
    fetch(`/api/admin/chart/draw?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stale && j) { setDrawings(j.items ?? []); drawLoaded.current = sym; } }).catch(() => {});
    return () => { stale = true; };
  }, [sym, ready]);

  useEffect(() => {
    fetch('/api/admin/chart/alerts').then(r => (r.ok ? r.json() : null)).then(j => { if (j) setAlerts(j); }).catch(() => {});
  }, []);

  // Save drawings (debounced), only after this ticker's set has loaded.
  const drawLoaded = useRef<string | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveDrawings = useCallback((next: Drawing[]) => {
    setDrawings(next);
    if (drawLoaded.current !== sym) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const s = sym;
    saveTimer.current = setTimeout(() => {
      fetch('/api/admin/chart/draw', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s, items: next }) }).catch(() => {});
    }, 700);
  }, [sym]);

  // ---- indicators ----
  const isDaily = !intraday(tf);
  const calc = useMemo(() => {
    if (!bars.length) return null;
    const clouds = toggles.clouds ? emaClouds(bars) : [];
    const or = toggles.or && !isDaily && daily.length ? orLevels(bars, daily, {}, exact) : null;
    const rmv = rmvSeries(bars);
    const { rme, ext } = rmeSeries(bars);
    const regime = rmveRegime(bars, rmv, rme);
    return { clouds, or, rmv, rme, ext, regime };
  }, [bars, daily, exact, toggles.clouds, toggles.or, isDaily]);

  const refPrice = daily.length ? daily[daily.length - 1].c : bars.length ? bars[bars.length - 1].c : null;
  const bLevels: BriefLevel[] = useMemo(() => (brief ? briefLevels(brief, sym, refPrice) : []), [brief, sym, refPrice]);
  const stage = useMemo(() => (daily.length >= 170 ? computeStageDetail(daily.map(b => b.c)) : null), [daily]);
  const prevClose = useMemo(() => {
    if (daily.length < 2) return null;
    const today = etClock(Date.now()).date;
    const last = daily[daily.length - 1];
    return etClock(last.t).date === today ? daily[daily.length - 2].c : last.c;
  }, [daily]);
  const last = bars.length ? bars[bars.length - 1] : null;
  const chg = last && prevClose ? (last.c / prevClose - 1) * 100 : null;

  // ---- chart ----
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const shapesRef = useRef<ShapesPrimitive | null>(null);
  const topShapesRef = useRef<ShapesPrimitive | null>(null);
  const extraRef = useRef<ISeriesApi<any>[]>([]);
  const linesRef = useRef<IPriceLine[]>([]);
  const fitNext = useRef(true);
  const barsRef = useRef<Bar[]>([]);
  const marksByTime = useRef<Map<number, string[]>>(new Map());

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { color: '#0b101a' }, textColor: '#94a3b8', fontSize: 11, panes: { separatorColor: 'rgba(255,255,255,0.08)' } },
      grid: { vertLines: { color: 'rgba(148,163,184,0.05)' }, horzLines: { color: 'rgba(148,163,184,0.05)' } },
      rightPriceScale: { borderColor: 'rgba(255,255,255,0.08)' },
      timeScale: { borderColor: 'rgba(255,255,255,0.08)', rightOffset: 6 },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const candle = chart.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderUpColor: UP, borderDownColor: DOWN, wickUpColor: UP, wickDownColor: DOWN,
    });
    const shapes = new ShapesPrimitive('bottom');
    const top = new ShapesPrimitive('top');
    candle.attachPrimitive(shapes);
    candle.attachPrimitive(top);
    chartRef.current = chart; candleRef.current = candle; shapesRef.current = shapes; topShapesRef.current = top;
    markersRef.current = createSeriesMarkers(candle, []);
    const onMove = (p: MouseEventParams<Time>) => {
      if (!p.time) { setHover(h => (h.bar ? { bar: null, marks: [] } : h)); return; }
      const d = p.seriesData.get(candle) as { open: number; high: number; low: number; close: number } | undefined;
      const t = p.time as number;
      const b = barsRef.current.find(x => x.t === t) ?? (d ? { t, o: d.open, h: d.high, l: d.low, c: d.close, v: 0 } : null);
      setHover({ bar: b, marks: marksByTime.current.get(t) ?? [] });
    };
    chart.subscribeCrosshairMove(onMove);
    return () => { chart.unsubscribeCrosshairMove(onMove); chart.remove(); chartRef.current = null; candleRef.current = null; };
  }, []);

  // Draw everything whenever data or settings change.
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current;
    if (!chart || !candle) return;
    for (const s of extraRef.current) chart.removeSeries(s);
    extraRef.current = [];
    for (const l of linesRef.current) candle.removePriceLine(l);
    linesRef.current = [];
    chart.timeScale().applyOptions({ timeVisible: !isDaily, secondsVisible: false });

    const T = (ms: number) => toChartTime(ms, isDaily);
    const shown = bars.map(b => ({ ...b, t: T(b.t) as number }));
    barsRef.current = shown;
    candle.setData(shown.map(b => ({ time: b.t as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c })));

    if (toggles.vol) {
      const vol = chart.addSeries(HistogramSeries, { priceScaleId: 'vol', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false });
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
      vol.setData(shown.map(b => ({ time: b.t as UTCTimestamp, value: b.v, color: b.c >= b.o ? 'rgba(52,211,153,0.35)' : 'rgba(244,63,94,0.35)' })));
      extraRef.current.push(vol);
    }

    const shapes: Shape[] = [];
    const topShapes: Shape[] = [];
    const marks: SeriesMarker<Time>[] = [];
    const mbt = new Map<number, string[]>();
    const addMarkTip = (t: number, tip: string) => mbt.set(t, [...(mbt.get(t) ?? []), tip]);

    if (calc) {
      // EMA Clouds: invisible lines keep the clouds inside the auto-scale (as Pine's plots do).
      for (const c of calc.clouds) {
        const pts: { t: number; a: number; b: number; color: string }[] = [];
        for (let i = 0; i < shown.length; i++) {
          const a = c.short[i], b = c.long[i];
          if (a == null || b == null) continue;
          pts.push({ t: shown[i].t, a, b, color: (a >= b ? c.spec.bull : c.spec.bear) + '26' });   // 85% transparent
        }
        shapes.push({ kind: 'band', pts });
        for (const arr of [c.short, c.long]) {
          const ls = chart.addSeries(LineSeries, { color: 'rgba(0,0,0,0)', lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
          ls.setData(shown.flatMap((b, i) => (arr[i] == null ? [] : [{ time: b.t as UTCTimestamp, value: arr[i] as number }])));
          extraRef.current.push(ls);
        }
      }

      // OR & Period Levels: today's lines from the open, the OR box, the signal marks.
      if (calc.or?.today) {
        const d = calc.or.today;
        const lastT = shown[shown.length - 1].t;
        const di = bars.findIndex(b => etClock(b.t).date === d.date);
        const dayStart = di >= 0 ? shown[di].t : lastT;
        if (d.orh != null && d.orl != null && d.orStart != null && d.orh > d.orl) {
          const px = shown[shown.length - 1].c;
          const col = px > d.orh ? 'rgba(132,204,22,0.07)' : px < d.orl ? 'rgba(239,68,68,0.07)' : 'rgba(148,163,184,0.07)';
          shapes.push({ kind: 'rect', t1: T(d.orStart), t2: lastT, p1: d.orh, p2: d.orl, color: col });
        }
        for (const l of levelLines(d)) {
          const color = l.kind === 'pm' ? (l.name.startsWith('PMH') ? 'rgba(8,153,129,0.7)' : 'rgba(242,54,69,0.7)') : l.kind === 'atr' ? 'rgba(179,157,219,0.7)' : 'rgba(255,255,255,0.65)';
          topShapes.push({ kind: 'seg', t1: dayStart, p1: l.price, t2: lastT, p2: l.price, color, width: 1 });
          linesRef.current.push(candle.createPriceLine({ price: l.price, color, lineVisible: false, axisLabelVisible: true, title: l.name, lineWidth: 1 }));
        }
        const MARK: Record<OrMark['kind'], { pos: 'aboveBar' | 'belowBar'; shape: 'arrowUp' | 'arrowDown' | 'circle'; color: string; text: string }> = {
          ORB_UP: { pos: 'belowBar', shape: 'circle', color: '#22d3ee', text: '★' }, ORB_DN: { pos: 'aboveBar', shape: 'circle', color: '#fb923c', text: '★' },
          BREAK_UP: { pos: 'belowBar', shape: 'arrowUp', color: '#22c55e', text: 'Break' }, FAIL_DN: { pos: 'aboveBar', shape: 'arrowDown', color: '#ef4444', text: 'Fail' },
          BREAK_DN: { pos: 'aboveBar', shape: 'arrowDown', color: '#ef4444', text: 'Break' }, FAIL_UP: { pos: 'belowBar', shape: 'arrowUp', color: '#22c55e', text: 'Fail' },
          SPRING: { pos: 'belowBar', shape: 'arrowUp', color: 'rgba(132,204,22,0.6)', text: '' }, REJECT: { pos: 'aboveBar', shape: 'arrowDown', color: 'rgba(217,70,239,0.6)', text: '' },
        };
        for (const m of calc.or.marks) {
          const s = MARK[m.kind], t = T(m.t);
          marks.push({ time: t, position: s.pos, shape: s.shape, color: s.color, text: s.text, size: s.shape === 'circle' ? 0.4 : 0.8 });
          addMarkTip(t, m.tip);
        }
      }

      // RMVE pane.
      let pane = 1;
      if (toggles.rmve) {
        const rme = chart.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false, lastValueVisible: true, priceFormat: { type: 'price', precision: 1, minMove: 0.1 } }, pane);
        rme.setData(shown.flatMap((b, i) => {
          const v = calc.rme[i];
          if (v == null) return [];
          const prev = i > 0 ? calc.rme[i - 1] : null;
          const rising = prev != null && v > prev;
          return [{ time: b.t as UTCTimestamp, value: v, color: v >= 0 ? (rising ? '#22c55e' : '#2962ff') : (rising ? '#eab308' : '#ef4444') }];
        }));
        for (const [p, c, st] of [[0, 'rgba(74,85,104,0.6)', LineStyle.Solid], [70, 'rgba(231,76,60,0.45)', LineStyle.Dashed], [-70, 'rgba(46,204,113,0.45)', LineStyle.Dashed]] as const) {
          rme.createPriceLine({ price: p, color: c, lineStyle: st, lineWidth: 1, axisLabelVisible: false });
        }
        const bg = new ShapesPrimitive('bottom');
        rme.attachPrimitive(bg);
        bg.set([{ kind: 'cols', pts: shown.flatMap((b, i) => (calc.regime[i].squeeze ? [{ t: b.t, color: 'rgba(155,89,182,0.10)' }] : calc.regime[i].expansion ? [{ t: b.t, color: 'rgba(230,126,34,0.08)' }] : [])) }]);
        const rmeMarks: SeriesMarker<Time>[] = [];
        calc.regime.forEach((r, i) => {
          if (r.breakout && calc.rme[i] != null) {
            rmeMarks.push({ time: shown[i].t as UTCTimestamp, position: 'atPriceMiddle', price: calc.rme[i] as number, shape: r.breakout === 1 ? 'arrowUp' : 'arrowDown', color: r.breakout === 1 ? '#22c55e' : '#ef4444', size: 0.7 });
            addMarkTip(shown[i].t, r.live);
          }
        });
        createSeriesMarkers(rme, rmeMarks);
        extraRef.current.push(rme);
        pane++;
      }
      if (toggles.rmv) {
        const rmv = chart.addSeries(LineSeries, { lineWidth: 2, priceLineVisible: false, priceFormat: { type: 'price', precision: 1, minMove: 0.1 } }, pane);
        rmv.setData(shown.flatMap((b, i) => {
          const v = calc.rmv[i];
          return v == null ? [] : [{ time: b.t as UTCTimestamp, value: v, color: v <= 20 ? '#e040fb' : v >= 70 ? '#ff5722' : '#2196f3' }];
        }));
        for (const [p, c] of [[20, 'rgba(224,64,251,0.45)'], [10, 'rgba(224,64,251,0.25)'], [5, 'rgba(224,64,251,0.25)'], [70, 'rgba(255,87,34,0.45)']] as const) {
          rmv.createPriceLine({ price: p, color: c, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false });
        }
        extraRef.current.push(rmv);
      }
      const panes = chart.panes();
      panes.forEach((p, i) => p.setStretchFactor(i === 0 ? 3 : 1));
    }

    // Brief levels.
    if (toggles.brief) {
      for (const l of bLevels) {
        linesRef.current.push(candle.createPriceLine({ price: l.price, color: 'rgba(167,139,250,0.75)', lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: true, title: `Brief: ${l.label}` }));
      }
    }
    // Drawings.
    for (const d of drawings) {
      if (d.kind === 'h') linesRef.current.push(candle.createPriceLine({ price: d.a.p, color: d.color, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: '' }));
      else if (d.b) topShapes.push({ kind: 'seg', t1: d.a.t, p1: d.a.p, t2: d.b.t, p2: d.b.p, color: d.color, width: 2 });
    }
    if (pending) topShapes.push({ kind: 'seg', t1: pending.t, p1: pending.p, t2: pending.t, p2: pending.p, color: '#facc15', width: 2 });
    // Alerts on this ticker.
    for (const a of alerts.alerts.filter(x => x.s === sym)) {
      linesRef.current.push(candle.createPriceLine({ price: a.price, color: 'rgba(251,191,36,0.85)', lineStyle: LineStyle.LargeDashed, lineWidth: 1, axisLabelVisible: true, title: `Alert ${a.dir === 'above' ? '↑' : '↓'}` }));
    }

    shapesRef.current?.set(shapes);
    topShapesRef.current?.set(topShapes);
    markersRef.current?.setMarkers(marks.sort((a, b) => (a.time as number) - (b.time as number)));
    marksByTime.current = mbt;

    if (fitNext.current && shown.length) {
      fitNext.current = false;
      const n = shown.length, visible = window.innerWidth < 768 ? 90 : 180;
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - visible), to: n + 4 });
    }
  }, [bars, calc, isDaily, toggles, bLevels, drawings, alerts, sym, pending]);

  // Taps on the chart: drawing tools and alerts.
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current;
    if (!chart || !candle) return;
    const onClick = (p: MouseEventParams<Time>) => {
      if (tool === 'none' || !p.point || (p.paneIndex ?? 0) !== 0) return;
      const price = candle.coordinateToPrice(p.point.y);
      if (price == null) return;
      const pr = roundPrice(price);
      const t = (p.time as number | undefined) ?? barsRef.current[barsRef.current.length - 1]?.t;
      if (!t) return;
      if (tool === 'h') { saveDrawings([...drawings, { id: rid(), kind: 'h', a: { t, p: pr }, color: '#facc15' }]); setTool('none'); }
      else if (tool === 'trend') {
        if (!pending) setPending({ t, p: pr });
        else { saveDrawings([...drawings, { id: rid(), kind: 'trend', a: pending, b: { t, p: pr }, color: '#38bdf8' }]); setPending(null); setTool('none'); }
      } else if (tool === 'alert') {
        const now = barsRef.current[barsRef.current.length - 1]?.c;
        setTool('none');
        if (!now || !window.confirm(`Email me when ${sym} trades ${pr >= now ? 'up to' : 'down to'} ${pr}? (checked every 5 min, 9:30–4:00 ET)`)) return;
        fetch('/api/admin/chart/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s: sym, price: pr, now }) })
          .then(r => r.json()).then(j => { if (j.alerts) setAlerts(j); else window.alert(j.error ?? 'Could not save the alert'); }).catch(() => {});
      }
    };
    chart.subscribeClick(onClick);
    return () => chart.unsubscribeClick(onClick);
  }, [tool, pending, drawings, sym, saveDrawings]);

  const go = (s: string) => {
    const v = s.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(v)) return;
    setSym(v); setInput(v); setDrawer(false); setTool('none'); setPending(null);
    window.scrollTo({ top: 0 });
  };
  const delAlert = (id: string) => fetch(`/api/admin/chart/alerts?id=${id}`, { method: 'DELETE' }).then(r => r.json()).then(j => j.alerts && setAlerts(j)).catch(() => {});

  const lastReg = calc?.regime[calc.regime.length - 1];
  const lastRmv = calc?.rmv[calc.rmv.length - 1];
  const lastRme = calc?.rme[calc.rme.length - 1];
  const today = calc?.or?.today;
  const hb = hover.bar ?? (last ? { ...last } : null);

  return (
    <div className="min-h-screen bg-[#05080f] text-slate-300 font-sans">
      <div className="max-w-[1400px] mx-auto md:px-4 md:py-4">
        {/* Top bar */}
        <div className="flex flex-wrap items-center gap-2 px-2 pt-2 pb-2 md:px-0">
          <form onSubmit={e => { e.preventDefault(); go(input); }} className="flex items-center gap-1">
            <input
              value={input} onChange={e => setInput(e.target.value.toUpperCase())} onFocus={e => e.target.select()}
              aria-label="Ticker" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              className="w-[84px] bg-[#0b101a] border border-white/10 rounded-md px-2 py-1.5 text-[13px] font-bold text-slate-100 tracking-wide uppercase"
            />
          </form>
          <div className="flex rounded-md border border-white/10 overflow-hidden">
            {TFS.map(t => (
              <button key={t} onClick={() => setTf(t)} className={`px-2 py-1.5 text-[11px] font-bold ${tf === t ? 'bg-indigo-500/25 text-indigo-200' : 'text-slate-400 hover:bg-white/5'}`}>{t}</button>
            ))}
          </div>
          <button onClick={() => setDrawer(true)} className="ml-auto px-2.5 py-1.5 rounded-md border border-violet-500/30 bg-violet-500/10 text-violet-200 text-[11px] font-bold">Cards</button>
          <a href="/dashboard" className="px-2 py-1.5 text-[11px] text-slate-500 hover:text-slate-300">Dashboard</a>
        </div>

        {/* Indicator toggles + tools */}
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-2 md:px-0">
          {TOGGLE_LABEL.map(([k, label, tip]) => (
            <InfoDot key={k} content={<span>{tip}</span>}>
              <button onClick={() => setToggles(t => ({ ...t, [k]: !t[k] }))}
                className={`px-2 py-1 rounded border text-[10px] font-bold ${toggles[k] ? 'border-sky-500/40 bg-sky-500/15 text-sky-200' : 'border-white/10 text-slate-500'}`}>{label}</button>
            </InfoDot>
          ))}
          <span className="w-px h-4 bg-white/10 mx-1" />
          {([['h', '— Line'], ['trend', '/ Trend'], ['alert', 'Alert']] as const).map(([k, label]) => (
            <button key={k} onClick={() => { setTool(tool === k ? 'none' : k); setPending(null); }}
              className={`px-2 py-1 rounded border text-[10px] font-bold ${tool === k ? 'border-amber-400/50 bg-amber-500/20 text-amber-200' : 'border-white/10 text-slate-400'}`}>{label}</button>
          ))}
        </div>
        {tool !== 'none' && (
          <p className="px-2 pb-1 md:px-0 text-[10px] text-amber-300">
            {tool === 'h' ? 'Tap the chart where the line goes.' : tool === 'trend' ? (pending ? 'Tap the second point.' : 'Tap the first point.') : 'Tap the price to be alerted at.'}
          </p>
        )}

        <div className="md:grid md:grid-cols-[1fr_320px] md:gap-4">
          {/* Chart */}
          <div className="relative">
            <div className="absolute left-2 top-1 z-10 pointer-events-none text-[10px] leading-[1.5] tabular-nums">
              <div className="text-slate-200 font-bold text-[12px]">
                {sym} <span className="text-slate-500 font-normal">{tf}</span>{' '}
                {last && <span className={chg != null && chg < 0 ? 'text-rose-300' : 'text-emerald-300'}>{fmt(last.c)} {chg != null ? `${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%` : ''}</span>}
              </div>
              {hb && <div className="text-slate-400">O {fmt(hb.o)} H {fmt(hb.h)} L {fmt(hb.l)} C {fmt(hb.c)}</div>}
              {hover.marks.map((m, i) => <div key={i} className="text-amber-200 max-w-[260px] whitespace-normal">{m}</div>)}
              {meta && <div className={meta.delayed ? 'text-amber-400' : 'text-slate-500'}>{meta.delayed ? `Delayed 15 min · ${meta.source}` : `Live · ${meta.source}`}</div>}
            </div>
            <div ref={boxRef} className={`w-full h-[62svh] md:h-[74vh] ${tool !== 'none' ? 'cursor-crosshair' : ''}`} />
            {err && <div className="absolute inset-x-0 top-1/3 text-center text-[12px] text-rose-300">{err}</div>}
            {!err && !bars.length && <div className="absolute inset-x-0 top-1/3 text-center text-[12px] text-slate-500">Loading {sym}…</div>}
          </div>

          {/* CTT panel */}
          <div className="px-2 md:px-0 py-3 md:py-0 space-y-3 text-[11px]">
            <Section title="CTT dashboard">
              <div className="flex flex-wrap items-center gap-1.5">
                <InfoDot content={<span>RS rating — 12-month relative strength percentile from the nightly RS run{ctx?.rsAsOf ? ` (as of ${ctx.rsAsOf})` : ''}.{ctx?.rsReason ? ` ${ctx.rsReason}` : ''}</span>}>
                  <span className={`${badge} ${rsCls(ctx?.rs ?? null)}`}>RS {ctx?.rs ?? '—'}</span>
                </InfoDot>
                {stage && (
                  <InfoDot content={<span>{stage.label}: {stage.description}. Computed here from daily closes (150-day average and its slope), the same rule as the scan tables.</span>}>
                    <span className={`${badge} border-white/10`} style={{ color: stageHex(stage.label) }}>{stage.short || '—'}</span>
                  </InfoDot>
                )}
                {lastReg?.regime && (
                  <InfoDot content={<span>{lastReg.live}<br />RMV {lastRmv?.toFixed(1)} · RME {lastRme?.toFixed(1)}{lastReg.squeeze ? ` · squeeze ${lastReg.sqzBars} bars` : ''}</span>}>
                    <span className={`${badge} border-white/10 ${TONE_CLS[lastReg.tone]}`}>{lastReg.regime}</span>
                  </InfoDot>
                )}
              </div>
              {!ctx ? <p className="text-slate-500 mt-2">Loading scan data…</p>
                : ctx.hits.length === 0 ? <p className="text-slate-500 mt-2">Not on any scan list today.</p>
                : (
                  <div className="mt-2 space-y-1.5">
                    {ctx.hits.map(h => (
                      <div key={h.src} className="flex items-start gap-2">
                        <InfoDot content={
                          <div>
                            <div className="font-bold mb-1">{h.label}: {h.tier ? h.tier.toUpperCase() : 'no colour'}</div>
                            {h.checks.map(([l, ok], i) => <div key={i}>{ok == null ? '·' : ok ? '✓' : '✗'} {l}</div>)}
                          </div>
                        }>
                          <span className={`${badge} ${h.tier ? TIER_CLS[h.tier] : 'border-white/10 text-slate-400'}`}>{h.label}</span>
                        </InfoDot>
                        <span className="text-slate-400 leading-[16px]">{h.reds.length ? h.reds.join(' · ') : h.tier === 'green' ? 'every check passes' : ''}</span>
                      </div>
                    ))}
                  </div>
                )}
            </Section>

            {today && (
              <Section title={`Levels today${exact ? ' (1-min exact)' : ''}`}>
                <div className="grid grid-cols-4 gap-x-2 gap-y-0.5 tabular-nums">
                  {([['ORH', today.orh], ['ORL', today.orl], ['PMH', today.pmh], ['PML', today.pml], ['PDH', today.pdh], ['PDL', today.pdl], ['+ATR', today.rthOpen != null && today.atr != null ? today.rthOpen + today.atr * 0.5 : null], ['−ATR', today.rthOpen != null && today.atr != null ? today.rthOpen - today.atr * 0.5 : null]] as [string, number | null][]).map(([k, v]) => (
                    <React.Fragment key={k}><span className="text-slate-500">{k}</span><span className="text-slate-200">{fmt(v)}</span></React.Fragment>
                  ))}
                </div>
              </Section>
            )}

            <Section title="Brief levels">
              {bLevels.length === 0 ? <p className="text-slate-500">The brief names no levels for {sym}.</p> : bLevels.map(l => (
                <InfoDot key={l.price} block className="flex gap-2 py-0.5" content={<span><b>{l.where}</b><br />{l.sentence}</span>}>
                  <span className="text-violet-300 tabular-nums w-14">{fmt(l.price)}</span><span className="text-slate-400 truncate">{l.label}</span>
                </InfoDot>
              ))}
            </Section>

            <Section title="Alerts">
              {alerts.alerts.length === 0 ? <p className="text-slate-500">None. Pick “Alert”, then tap a price.</p> : alerts.alerts.map(a => (
                <div key={a.id} className="flex items-center gap-2 py-0.5">
                  <button onClick={() => go(a.s)} className="font-bold text-slate-200 w-12 text-left">{a.s}</button>
                  <span className="text-amber-300 tabular-nums">{a.dir === 'above' ? '↑' : '↓'} {fmt(a.price)}</span>
                  <button onClick={() => delAlert(a.id)} aria-label="Delete alert" className="ml-auto px-2 text-slate-500 hover:text-rose-300">✕</button>
                </div>
              ))}
              {alerts.fired.length > 0 && <p className="text-slate-500 mt-1">Last fired: {alerts.fired.slice(0, 3).map(f => `${f.s} ${f.price} (${new Date(f.firedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })})`).join(' · ')}</p>}
            </Section>

            <Section title={`Drawings on ${sym}`}>
              {drawings.length === 0 ? <p className="text-slate-500">None. Pick “— Line” or “/ Trend”, then tap the chart.</p> : (
                <>
                  {drawings.map(d => (
                    <div key={d.id} className="flex items-center gap-2 py-0.5">
                      <span className="w-2.5 h-2.5 rounded-sm" style={{ background: d.color }} />
                      <span className="text-slate-300 tabular-nums">{d.kind === 'h' ? `Line ${fmt(d.a.p)}` : `Trend ${fmt(d.a.p)} → ${fmt(d.b?.p)}`}</span>
                      <button onClick={() => saveDrawings(drawings.filter(x => x.id !== d.id))} aria-label="Delete drawing" className="ml-auto px-2 text-slate-500 hover:text-rose-300">✕</button>
                    </div>
                  ))}
                  <button onClick={() => window.confirm(`Delete all ${drawings.length} drawings on ${sym}?`) && saveDrawings([])} className="mt-1 text-[10px] text-slate-500 hover:text-rose-300">Clear all</button>
                </>
              )}
            </Section>
          </div>
        </div>
      </div>

      {/* Watchlist = the dashboard's summary cards; a tap charts the name. */}
      {drawer && (
        <div className="fixed inset-0 z-[100] bg-[#05080f] overflow-y-auto overscroll-contain">
          <div className="sticky top-0 z-10 flex items-center justify-between px-3 py-2 bg-[#05080f]/95 border-b border-white/5">
            <span className="text-[11px] font-bold tracking-widest uppercase text-slate-400">Summary cards — tap a ticker</span>
            <button onClick={() => setDrawer(false)} className="px-3 py-1.5 rounded-md border border-white/10 text-[11px] font-bold text-slate-300">Close</button>
          </div>
          <div className="max-w-[1200px] mx-auto">
            <WatchlistProvider>
              <MarketDataProvider>
                <ActiveChartProvider>
                  <ChartPickCtx.Provider value={go}>
                    <MarketSummary />
                  </ChartPickCtx.Provider>
                </ActiveChartProvider>
              </MarketDataProvider>
            </WatchlistProvider>
          </div>
        </div>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-white/5 bg-[#0b101a] px-3 py-2.5">
      <div className="text-[9px] font-bold tracking-widest uppercase text-slate-500 mb-1.5">{title}</div>
      {children}
    </div>
  );
}
