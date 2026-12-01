'use client';

/* components/chart/CttChart.tsx — the CTT chart (/admin/chart).
 *
 * v1 (30 Nov 2026): the owner's own charting tool, wired to the CTT dashboard.
 *   - candles + volume, 1m / 5m / 15m / 1h / D / W (lib/chart/feed: Webull real-time, else
 *     Polygon 15-min delayed — the source is always on screen);
 *   - ported Pine indicators (lib/chart/indicators): EMA Clouds V1.7, OR & Period Levels V2.4,
 *     RMVE V1.4 (RME line + squeeze shading + regime), RMV V1.0;
 *   - CTT data: scan hits with the card's checklist colour, RS, stage, the levels the brief names;
 *   - the dashboard's summary cards as the watchlist (tap a name to chart it);
 *   - horizontal and trend lines, synced phone ↔ desktop; price alerts by email.
 *
 * Design (owner, 30 Nov): "Quiet terminal" — deep ink canvas, one violet accent, soft green/red
 * candles, hairline dividers, tabular numbers; follows the site's dark / light switch. Desktop
 * first (owner: "focus on desktop and then do cell"): a full-window workspace — header with
 * search, timeframes, layers and tools; chart; CTT panel on the right; status bar. The phone
 * pass comes next; until then narrow screens stack the panel under the chart.
 *
 * Dev only: /admin/chart?fixture=1 on localhost draws sample data and makes no network calls.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  createChart, createSeriesMarkers, CandlestickSeries, HistogramSeries, LineSeries, CrosshairMode, LineStyle,
  type IChartApi, type ISeriesApi, type IPriceLine, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
  type MouseEventParams,
} from 'lightweight-charts';
import { poll, pollMs } from '@/lib/poll';
import {
  etClock, emaClouds, orLevels, levelLines, rmvSeries, rmeSeries, rmveRegime,
  type Bar, type ExactLevels, type OrMark, type RmveBar,
} from '@/lib/chart/indicators';
import { briefLevels, type BriefLevel } from '@/lib/chart/briefLevels';
import { computeStageDetail, stageHex } from '@/lib/indicators/stage';
import type { Drawing, AlertStore } from '@/lib/chart/drawings';
import { fixtureDaily, fixtureIntraday, FIXTURE_CONTEXT, fixtureBrief } from '@/lib/chart/fixture';
import { ShapesPrimitive, type Shape } from './primitives';
import { ChartPickCtx, ActiveChartProvider } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import { MarketDataProvider } from '@/components/MarketDataContext';
import { useTheme } from '@/components/ThemeProvider';

const MarketSummary = dynamic(() => import('@/components/MarketSummary'), { ssr: false, loading: () => <p className="p-8 text-[12px] text-[var(--muted)]">Loading the summary cards…</p> });

type Tf = '1m' | '5m' | '15m' | '1h' | 'D' | 'W';
const TFS: Tf[] = ['1m', '5m', '15m', '1h', 'D', 'W'];
const TF_MIN: Record<Tf, number> = { '1m': 1, '5m': 5, '15m': 15, '1h': 60, D: 0, W: 0 };
const intraday = (tf: Tf) => tf !== 'D' && tf !== 'W';

type Toggles = { clouds: boolean; or: boolean; rmve: boolean; rmv: boolean; brief: boolean; vol: boolean };
const DEFAULT_TOGGLES: Toggles = { clouds: true, or: true, rmve: true, rmv: false, brief: true, vol: true };
const LAYERS: [keyof Toggles, string, string][] = [
  ['clouds', 'EMA Clouds', 'V1.7 · 8/9, 5/12, 34/50 on hl2'],
  ['or', 'OR & Period Levels', 'V2.4 · ORH/ORL, PMH/PML, PDH/PDL, ±0.5 ATR, ORB marks · intraday'],
  ['rmve', 'RMVE', 'V1.4 · stretch from the 50 SMA, squeeze shading, regime'],
  ['rmv', 'RMV', 'V1.0 · volatility rank 0–100'],
  ['brief', 'Brief levels', 'Levels the analyst brief names (read from its prose)'],
  ['vol', 'Volume', ''],
];

type Tool = 'none' | 'h' | 'trend' | 'alert';

/* ---- theme ---------------------------------------------------------------------------------- */

const PALETTE = {
  dark: {
    vars: {
      '--bg': '#070b14', '--panel': '#0a101c', '--raise': '#111a2b', '--line': 'rgba(255,255,255,0.06)', '--line2': 'rgba(255,255,255,0.10)',
      '--text': '#e7eaf3', '--muted': '#8a94a8', '--faint': '#566074', '--accent': '#8b7cf6', '--accent-soft': 'rgba(139,124,246,0.14)',
      '--up': '#3ddc97', '--down': '#f0566a', '--warn': '#f5b94a', '--brief': '#b4a7ff',
    },
    chart: { bg: '#070b14', text: '#7f8aa0', grid: 'rgba(148,163,184,0.045)', border: 'rgba(255,255,255,0.06)', up: '#3ddc97', down: '#f0566a', cross: 'rgba(160,150,255,0.45)', crossLabel: '#1b2236', ext: 'rgba(148,163,184,0.035)', level: 'rgba(226,232,240,0.55)', volUp: 'rgba(61,220,151,0.26)', volDn: 'rgba(240,86,106,0.26)' },
  },
  light: {
    vars: {
      '--bg': '#f6f7fb', '--panel': '#ffffff', '--raise': '#eef0f6', '--line': 'rgba(15,23,42,0.08)', '--line2': 'rgba(15,23,42,0.14)',
      '--text': '#111827', '--muted': '#5b6577', '--faint': '#98a1b1', '--accent': '#6355f5', '--accent-soft': 'rgba(99,85,245,0.10)',
      '--up': '#0e9f6e', '--down': '#e0455a', '--warn': '#c98a12', '--brief': '#6d5ce8',
    },
    chart: { bg: '#ffffff', text: '#5b6577', grid: 'rgba(15,23,42,0.05)', border: 'rgba(15,23,42,0.08)', up: '#0e9f6e', down: '#e0455a', cross: 'rgba(99,85,245,0.4)', crossLabel: '#4f46e5', ext: 'rgba(15,23,42,0.035)', level: 'rgba(30,41,59,0.5)', volUp: 'rgba(14,159,110,0.22)', volDn: 'rgba(224,69,90,0.22)' },
  },
} as const;

const TIER: Record<string, { dot: string; word: string }> = {
  green: { dot: 'var(--up)', word: 'Green' }, yellow: { dot: 'var(--warn)', word: 'Yellow' }, red: { dot: 'var(--down)', word: 'Red' },
};
const TONE: Record<RmveBar['tone'], string> = { up: 'var(--up)', down: 'var(--down)', warn: 'var(--warn)', neutral: 'var(--muted)' };

/* ---- helpers -------------------------------------------------------------------------------- */

/** Chart time: the New York wall clock, written as UTC seconds, so the axis reads ET. */
const toChartTime = (ms: number, daily: boolean): UTCTimestamp => {
  const { date, mins } = etClock(ms);
  const [y, m, d] = date.split('-').map(Number);
  return (Date.UTC(y, m - 1, d, daily ? 0 : Math.floor(mins / 60), daily ? 0 : mins % 60) / 1000) as UTCTimestamp;
};
const unpack = (rows: number[][]): Bar[] => rows.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));
const fmt = (v: number | null | undefined) => (v == null ? '—' : v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
const fmtVol = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : String(Math.round(v)));
const roundPrice = (p: number) => (p >= 1 ? Math.round(p * 100) / 100 : Math.round(p * 10000) / 10000);
const rid = () => Math.random().toString(36).slice(2, 12);
const rsColor = (rs: number | null) => (rs == null ? 'var(--faint)' : rs >= 90 ? '#e879f9' : rs >= 80 ? 'var(--up)' : rs >= 70 ? '#60a5fa' : 'var(--muted)');
const etTime = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' });

interface CtxResp { hits: { src: string; label: string; tier: string | null; checks: [string, boolean | null][]; reds: string[]; rs: number | null; stage: string | null }[]; rs: number | null; rsAsOf: string | null; rsReason: string | null }
interface BarsResp { bars: number[][]; source: string; delayed: boolean; exact: ExactLevels | null }

function loadLocal<T>(k: string, d: T): T {
  try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; }
}

/* ---- icons (1.6px strokes, 16px) ------------------------------------------------------------ */

const I = ({ d, className = 'w-4 h-4' }: { d: React.ReactNode; className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
const IconLine = () => <I d={<><path d="M3 12h18" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /></>} />;
const IconTrend = () => <I d={<><path d="M4 19 20 5" /><circle cx="4" cy="19" r="1.8" fill="currentColor" /><circle cx="20" cy="5" r="1.8" fill="currentColor" /></>} />;
const IconBell = () => <I d={<><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>} />;
const IconLayers = () => <I d={<><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>} />;
const IconGrid = () => <I d={<><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>} />;
const IconSearch = () => <I className="w-3.5 h-3.5" d={<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>} />;
const IconPanel = () => <I d={<><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M15 4.5v15" /></>} />;
const IconSun = () => <I d={<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>} />;
const IconMoon = () => <I d={<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />} />;
const IconX = () => <I className="w-3.5 h-3.5" d={<path d="M6 6l12 12M18 6 6 18" />} />;

/* ---- component ------------------------------------------------------------------------------ */

export default function CttChart() {
  const { theme, toggle: toggleTheme } = useTheme();
  const pal = PALETTE[theme === 'light' ? 'light' : 'dark'];

  const [sym, setSym] = useState('SPY');
  const [tf, setTf] = useState<Tf>('5m');
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [toggles, setToggles] = useState<Toggles>(DEFAULT_TOGGLES);
  const [layersOpen, setLayersOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const [bars, setBars] = useState<Bar[]>([]);
  const [daily, setDaily] = useState<Bar[]>([]);
  const [meta, setMeta] = useState<{ source: string; delayed: boolean; at: number } | null>(null);
  const [exact, setExact] = useState<ExactLevels | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ctx, setCtx] = useState<CtxResp | null>(null);
  const [brief, setBrief] = useState<unknown>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [alerts, setAlerts] = useState<AlertStore>({ alerts: [], fired: [] });
  const [tool, setTool] = useState<Tool>('none');
  const [pending, setPending] = useState<{ t: number; p: number } | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [hover, setHover] = useState<{ bar: Bar | null; marks: string[] }>({ bar: null, marks: [] });
  const [ready, setReady] = useState(false);
  const [fixture, setFixture] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // ---- URL + saved settings ----
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const s = (q.get('s') || localStorage.getItem('ctt_chart_sym') || 'SPY').toUpperCase();
    const t = (q.get('tf') || localStorage.getItem('ctt_chart_tf') || '5m') as Tf;
    setFixture(process.env.NODE_ENV === 'development' && q.get('fixture') === '1');
    setSym(s); setTf(TFS.includes(t) ? t : '5m');
    setToggles(loadLocal('ctt_chart_toggles', DEFAULT_TOGGLES));
    try { setRecent(JSON.parse(localStorage.getItem('ctt_chart_recent') || '[]')); } catch { /* none */ }
    setPanelOpen(localStorage.getItem('ctt_chart_panel') !== '0');
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    localStorage.setItem('ctt_chart_sym', sym); localStorage.setItem('ctt_chart_tf', tf);
    const q = new URLSearchParams(window.location.search);
    q.set('s', sym); q.set('tf', tf);
    window.history.replaceState(null, '', `?${q.toString()}`);
    setRecent(r => { const next = [sym, ...r.filter(x => x !== sym)].slice(0, 8); localStorage.setItem('ctt_chart_recent', JSON.stringify(next)); return next; });
  }, [sym, tf, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_toggles', JSON.stringify(toggles)); }, [toggles, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_panel', panelOpen ? '1' : '0'); }, [panelOpen, ready]);

  // ---- data ----
  const loadBars = useCallback(async (s: string, t: Tf, signal?: { stale: boolean }) => {
    if (fixture) {
      const b = t === 'D' ? fixtureDaily(s) : t === 'W' ? fixtureDaily(s) : fixtureIntraday(s, TF_MIN[t]);
      setErr(null); setBars(b); setExact(null); setMeta({ source: 'sample data', delayed: false, at: Date.now() });
      if (t === 'D') setDaily(b);
      return;
    }
    const res = await fetch(`/api/admin/chart/bars?s=${encodeURIComponent(s)}&tf=${t}`, { cache: 'no-store' }).catch(() => null);
    if (signal?.stale) return;
    if (!res || !res.ok) {
      const j = await res?.json().catch(() => null);
      setErr(res?.status === 401 ? 'Signed out — sign in as admin to load bars.' : `No bars for ${s} (${j?.error ?? res?.status ?? 'network'})`);
      return;
    }
    const j = (await res.json()) as BarsResp;
    if (signal?.stale) return;
    setErr(null);
    setBars(unpack(j.bars)); setExact(j.exact); setMeta({ source: j.source, delayed: j.delayed, at: Date.now() });
    if (t === 'D') setDaily(unpack(j.bars));
  }, [fixture]);

  useEffect(() => {
    if (!ready) return;
    const sig = { stale: false };
    setBars([]); setExact(null); setHover({ bar: null, marks: [] }); fitNext.current = true;
    loadBars(sym, tf, sig);
    if (tf !== 'D') {
      if (fixture) setDaily(fixtureDaily(sym));
      else fetch(`/api/admin/chart/bars?s=${encodeURIComponent(sym)}&tf=D`, { cache: 'no-store' })
        .then(r => (r.ok ? r.json() : null)).then((j: BarsResp | null) => { if (!sig.stale && j) setDaily(unpack(j.bars)); }).catch(() => {});
    }
    if (fixture) return () => { sig.stale = true; };
    const stop = poll(() => loadBars(sym, tf, sig), pollMs.marketHours(intraday(tf) ? 15_000 : 60_000, 300_000));
    return () => { sig.stale = true; stop(); };
  }, [sym, tf, ready, loadBars, fixture]);

  useEffect(() => {
    if (!ready) return;
    if (fixture) { setCtx(FIXTURE_CONTEXT); return; }
    let stale = false;
    setCtx(null);
    const load = () => fetch(`/api/admin/chart/context?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null)).then(j => { if (!stale && j) setCtx(j); }).catch(() => {});
    load();
    const stop = poll(load, 300_000);
    return () => { stale = true; stop(); };
  }, [sym, ready, fixture]);

  useEffect(() => {
    if (!ready || fixture) return;
    const load = () => fetch('/api/analyst/brief').then(r => (r.ok ? r.json() : null)).then(j => { if (j && !j.pending) setBrief(j); }).catch(() => {});
    load();
    return poll(load, 300_000);
  }, [ready, fixture]);

  const drawLoaded = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    let stale = false;
    setDrawings([]); drawLoaded.current = null;
    if (fixture) { drawLoaded.current = sym; return; }
    fetch(`/api/admin/chart/draw?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stale && j) { setDrawings(j.items ?? []); drawLoaded.current = sym; } }).catch(() => {});
    return () => { stale = true; };
  }, [sym, ready, fixture]);

  useEffect(() => {
    if (!ready || fixture) return;
    fetch('/api/admin/chart/alerts').then(r => (r.ok ? r.json() : null)).then(j => { if (j) setAlerts(j); }).catch(() => {});
  }, [ready, fixture]);

  // Save drawings (debounced), only after this ticker's set has loaded.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveDrawings = useCallback((next: Drawing[]) => {
    setDrawings(next);
    if (drawLoaded.current !== sym || fixture) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const s = sym;
    saveTimer.current = setTimeout(() => {
      fetch('/api/admin/chart/draw', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s, items: next }) }).catch(() => {});
    }, 700);
  }, [sym, fixture]);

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
  const effBrief = useMemo(() => (fixture && refPrice ? fixtureBrief(sym, refPrice) : brief), [fixture, refPrice, sym, brief]);
  const bLevels: BriefLevel[] = useMemo(() => (effBrief ? briefLevels(effBrief, sym, refPrice) : []), [effBrief, sym, refPrice]);
  const stage = useMemo(() => (daily.length >= 170 ? computeStageDetail(daily.map(b => b.c)) : null), [daily]);
  const prevClose = useMemo(() => {
    if (daily.length < 2) return null;
    const last = daily[daily.length - 1];
    const lastBarDate = bars.length ? etClock(bars[bars.length - 1].t).date : etClock(last.t).date;
    return etClock(last.t).date === lastBarDate ? daily[daily.length - 2].c : last.c;
  }, [daily, bars]);
  const last = bars.length ? bars[bars.length - 1] : null;
  const chg = last && prevClose ? (last.c / prevClose - 1) * 100 : null;

  // ---- chart ----
  const boxRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const shapesRef = useRef<ShapesPrimitive | null>(null);
  const topShapesRef = useRef<ShapesPrimitive | null>(null);
  const extraRef = useRef<ISeriesApi<'Line' | 'Histogram'>[]>([]);
  const linesRef = useRef<IPriceLine[]>([]);
  const fitNext = useRef(true);
  const barsRef = useRef<Bar[]>([]);
  const marksByTime = useRef<Map<number, string[]>>(new Map());

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { fontFamily: 'ui-sans-serif, system-ui, -apple-system, "SF Pro Text", "Segoe UI", sans-serif', fontSize: 11, attributionLogo: true },
      timeScale: { rightOffset: 8, barSpacing: 7 },
      crosshair: { mode: CrosshairMode.Normal },
    });
    const candle = chart.addSeries(CandlestickSeries, {});
    const shapes = new ShapesPrimitive('bottom');
    const top = new ShapesPrimitive('top');
    candle.attachPrimitive(shapes);
    candle.attachPrimitive(top);
    chartRef.current = chart; candleRef.current = candle; shapesRef.current = shapes; topShapesRef.current = top;
    markersRef.current = createSeriesMarkers(candle, []);
    const onMove = (p: MouseEventParams<Time>) => {
      if (!p.time) { setHover(h => (h.bar ? { bar: null, marks: [] } : h)); return; }
      const t = p.time as number;
      const b = barsRef.current.find(x => x.t === t) ?? null;
      const marks = marksByTime.current.get(t) ?? [];
      // Only re-render when the bar under the cursor changes (setData fires crosshair moves too).
      setHover(h => (h.bar === b && h.marks.length === marks.length ? h : { bar: b, marks }));
    };
    chart.subscribeCrosshairMove(onMove);
    return () => { chart.unsubscribeCrosshairMove(onMove); chart.remove(); chartRef.current = null; candleRef.current = null; };
  }, []);

  // Theme → chart colours.
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current;
    if (!chart || !candle) return;
    const c = pal.chart;
    chart.applyOptions({
      layout: { background: { color: c.bg }, textColor: c.text, panes: { separatorColor: c.border, separatorHoverColor: c.cross } },
      grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
      rightPriceScale: { borderColor: c.border },
      timeScale: { borderColor: c.border },
      crosshair: {
        vertLine: { color: c.cross, width: 1, style: LineStyle.Dashed, labelBackgroundColor: c.crossLabel },
        horzLine: { color: c.cross, width: 1, style: LineStyle.Dashed, labelBackgroundColor: c.crossLabel },
      },
    });
    candle.applyOptions({ upColor: c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
  }, [pal]);

  // Draw everything whenever data or settings change.
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current;
    if (!chart || !candle) return;
    const c = pal.chart;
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
      vol.priceScale().applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      vol.setData(shown.map(b => ({ time: b.t as UTCTimestamp, value: b.v, color: b.c >= b.o ? c.volUp : c.volDn })));
      extraRef.current.push(vol);
    }

    const shapes: Shape[] = [];
    const topShapes: Shape[] = [];
    // Pre- and post-market bars sit on a faintly shaded background, so the session reads at a glance.
    if (!isDaily) {
      const ext = bars.flatMap((b, i) => { const m = etClock(b.t).mins; return m < 570 || m >= 960 ? [{ t: shown[i].t, color: c.ext }] : []; });
      if (ext.length) shapes.push({ kind: 'cols', pts: ext });
    }
    const marks: SeriesMarker<Time>[] = [];
    const mbt = new Map<number, string[]>();
    const addMarkTip = (t: number, tip: string) => mbt.set(t, [...(mbt.get(t) ?? []), tip]);

    if (calc) {
      // EMA Clouds: invisible lines keep the clouds inside the auto-scale (as Pine's plots do).
      for (const cl of calc.clouds) {
        const pts: { t: number; a: number; b: number; color: string }[] = [];
        for (let i = 0; i < shown.length; i++) {
          const a = cl.short[i], b = cl.long[i];
          if (a == null || b == null) continue;
          pts.push({ t: shown[i].t, a, b, color: (a >= b ? cl.spec.bull : cl.spec.bear) + '26' });   // 85% transparent
        }
        shapes.push({ kind: 'band', pts });
        for (const arr of [cl.short, cl.long]) {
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
          const col = px > d.orh ? 'rgba(61,220,151,0.07)' : px < d.orl ? 'rgba(240,86,106,0.07)' : 'rgba(148,163,184,0.07)';
          shapes.push({ kind: 'rect', t1: T(d.orStart), t2: lastT, p1: d.orh, p2: d.orl, color: col });
        }
        for (const l of levelLines(d)) {
          const color = l.kind === 'pm' ? (l.name.startsWith('PMH') ? 'rgba(8,153,129,0.75)' : 'rgba(242,54,69,0.75)') : l.kind === 'atr' ? 'rgba(179,157,219,0.75)' : c.level;
          topShapes.push({ kind: 'seg', t1: dayStart, p1: l.price, t2: lastT, p2: l.price, color, width: 1, dash: l.kind === 'atr' ? [2, 3] : [5, 4] });
          linesRef.current.push(candle.createPriceLine({ price: l.price, color, lineVisible: false, axisLabelVisible: true, title: l.name, lineWidth: 1 }));
        }
        const MARK: Record<OrMark['kind'], { pos: 'aboveBar' | 'belowBar'; shape: 'arrowUp' | 'arrowDown' | 'circle'; color: string; text: string }> = {
          ORB_UP: { pos: 'belowBar', shape: 'circle', color: '#22d3ee', text: 'ORB' }, ORB_DN: { pos: 'aboveBar', shape: 'circle', color: '#fb923c', text: 'ORB' },
          BREAK_UP: { pos: 'belowBar', shape: 'arrowUp', color: c.up, text: 'Break' }, FAIL_DN: { pos: 'aboveBar', shape: 'arrowDown', color: c.down, text: 'Fail' },
          BREAK_DN: { pos: 'aboveBar', shape: 'arrowDown', color: c.down, text: 'Break' }, FAIL_UP: { pos: 'belowBar', shape: 'arrowUp', color: c.up, text: 'Fail' },
          SPRING: { pos: 'belowBar', shape: 'arrowUp', color: 'rgba(132,204,22,0.7)', text: '' }, REJECT: { pos: 'aboveBar', shape: 'arrowDown', color: 'rgba(217,70,239,0.7)', text: '' },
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
          return [{ time: b.t as UTCTimestamp, value: v, color: v >= 0 ? (rising ? c.up : '#5b7cfa') : (rising ? '#e8b931' : c.down) }];
        }));
        for (const [p, col, st] of [[0, c.border, LineStyle.Solid], [70, 'rgba(240,86,106,0.4)', LineStyle.Dashed], [-70, 'rgba(61,220,151,0.4)', LineStyle.Dashed]] as const) {
          rme.createPriceLine({ price: p, color: col, lineStyle: st, lineWidth: 1, axisLabelVisible: false });
        }
        const bg = new ShapesPrimitive('bottom');
        rme.attachPrimitive(bg);
        bg.set([{ kind: 'cols', pts: shown.flatMap((b, i) => (calc.regime[i].squeeze ? [{ t: b.t, color: 'rgba(155,89,182,0.10)' }] : calc.regime[i].expansion ? [{ t: b.t, color: 'rgba(230,126,34,0.045)' }] : [])) }]);
        const rmeMarks: SeriesMarker<Time>[] = [];
        calc.regime.forEach((r, i) => {
          if (r.breakout && calc.rme[i] != null) {
            rmeMarks.push({ time: shown[i].t as UTCTimestamp, position: 'atPriceMiddle', price: calc.rme[i] as number, shape: r.breakout === 1 ? 'arrowUp' : 'arrowDown', color: r.breakout === 1 ? c.up : c.down, size: 0.7 });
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
          return v == null ? [] : [{ time: b.t as UTCTimestamp, value: v, color: v <= 20 ? '#d16bf7' : v >= 70 ? '#f08a4b' : '#5b9cf6' }];
        }));
        for (const [p, col] of [[20, 'rgba(209,107,247,0.45)'], [10, 'rgba(209,107,247,0.22)'], [5, 'rgba(209,107,247,0.22)'], [70, 'rgba(240,138,75,0.45)']] as const) {
          rmv.createPriceLine({ price: p, color: col, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false });
        }
        extraRef.current.push(rmv);
      }
      chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 4 : 1));
    }

    if (toggles.brief) {
      for (const l of bLevels) {
        linesRef.current.push(candle.createPriceLine({ price: l.price, color: theme === 'light' ? 'rgba(109,92,232,0.7)' : 'rgba(180,167,255,0.7)', lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: true, title: `Brief · ${l.label}` }));
      }
    }
    for (const d of drawings) {
      if (d.kind === 'h') linesRef.current.push(candle.createPriceLine({ price: d.a.p, color: d.color, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: '' }));
      else if (d.b) topShapes.push({ kind: 'seg', t1: d.a.t, p1: d.a.p, t2: d.b.t, p2: d.b.p, color: d.color, width: 2, ends: true });
    }
    if (pending) topShapes.push({ kind: 'seg', t1: pending.t, p1: pending.p, t2: pending.t, p2: pending.p, color: '#facc15', width: 2, ends: true });
    for (const a of alerts.alerts.filter(x => x.s === sym)) {
      linesRef.current.push(candle.createPriceLine({ price: a.price, color: 'rgba(245,185,74,0.9)', lineStyle: LineStyle.LargeDashed, lineWidth: 1, axisLabelVisible: true, title: `Alert ${a.dir === 'above' ? '↑' : '↓'}` }));
    }

    shapesRef.current?.set(shapes);
    topShapesRef.current?.set(topShapes);
    markersRef.current?.setMarkers(marks.sort((a, b) => (a.time as number) - (b.time as number)));
    marksByTime.current = mbt;

    if (fitNext.current && shown.length) {
      fitNext.current = false;
      const n = shown.length, visible = window.innerWidth < 768 ? 90 : 200;
      chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, n - visible), to: n + 6 });
    }
  }, [bars, calc, isDaily, toggles, bLevels, drawings, alerts, sym, pending, pal, theme]);

  // Clicks on the chart: drawing tools and alerts.
  const addAlert = useCallback((pr: number, now: number) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: [...a.alerts, { id: rid(), s: sym, price: pr, dir: pr >= now ? 'above' : 'below', email: '', createdAt: new Date().toISOString() }] })); return; }
    fetch('/api/admin/chart/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s: sym, price: pr, now }) })
      .then(r => r.json()).then(j => { if (j.alerts) setAlerts(j); else window.alert(j.error ?? 'Could not save the alert'); }).catch(() => {});
  }, [sym, fixture]);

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
        if (!now || !window.confirm(`Email me when ${sym} trades ${pr >= now ? 'up to' : 'down to'} ${pr}?\n\nChecked every 5 minutes, 9:30–4:00 ET.`)) return;
        addAlert(pr, now);
      }
    };
    chart.subscribeClick(onClick);
    return () => chart.unsubscribeClick(onClick);
  }, [tool, pending, drawings, sym, saveDrawings, addAlert]);

  const go = useCallback((s: string) => {
    const v = s.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(v)) return;
    setSym(v); setQuery(''); setSearchOpen(false); setDrawer(false); setTool('none'); setPending(null);
  }, []);
  const delAlert = (id: string) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: a.alerts.filter(x => x.id !== id) })); return; }
    fetch(`/api/admin/chart/alerts?id=${id}`, { method: 'DELETE' }).then(r => r.json()).then(j => j.alerts && setAlerts(j)).catch(() => {});
  };

  // Keyboard: type a ticker anywhere; 1-6 timeframes; Esc cancels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') { setTool('none'); setPending(null); setLayersOpen(false); setSearchOpen(false); setDrawer(false); return; }
      if (drawer) return;
      if (/^[1-6]$/.test(e.key)) { setTf(TFS[Number(e.key) - 1]); return; }
      if (/^[a-zA-Z]$/.test(e.key)) { setQuery(e.key.toUpperCase()); setSearchOpen(true); setTimeout(() => searchRef.current?.focus(), 0); e.preventDefault(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer]);

  const lastReg = calc?.regime[calc.regime.length - 1];
  const lastRmv = calc?.rmv[calc.rmv.length - 1];
  const lastRme = calc?.rme[calc.rme.length - 1];
  const today = calc?.or?.today;
  const hb = hover.bar ?? (bars.length ? { ...bars[bars.length - 1] } : null);
  const hbChg = hb ? (hb.c / hb.o - 1) * 100 : null;
  const up = chg == null || chg >= 0;
  const matches = (query ? [query, ...recent.filter(r => r.startsWith(query) && r !== query)] : recent).slice(0, 8);

  return (
    <div className="ctt-chart fixed inset-0 flex flex-col bg-[var(--bg)] text-[var(--text)] font-sans antialiased" style={pal.vars as React.CSSProperties}>
      {/* ---------------- header ---------------- */}
      <header className="relative z-30 h-14 shrink-0 flex items-center gap-3 px-4 border-b border-[var(--line)] bg-[var(--panel)]">
        <a href="/dashboard" title="Back to the dashboard" className="shrink-0 opacity-90 hover:opacity-100"><img src="/logo.svg" alt="CTT" className="ctt-logo h-6 w-auto" /></a>
        <span className="w-px h-6 bg-[var(--line)]" />

        {/* Ticker + search */}
        <div className="relative">
          <button onClick={() => { setSearchOpen(true); setQuery(''); setTimeout(() => searchRef.current?.focus(), 0); }}
            className="group flex items-baseline gap-2 rounded-lg px-2 py-1 hover:bg-[var(--raise)] transition-colors">
            <span className="text-[19px] font-semibold tracking-[-0.01em]">{sym}</span>
            <span className="text-[var(--faint)] group-hover:text-[var(--muted)]"><IconSearch /></span>
          </button>
          {searchOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setSearchOpen(false)} />
              <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-[280px] rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] overflow-hidden">
                <form onSubmit={e => { e.preventDefault(); go(query || matches[0] || ''); }} className="flex items-center gap-2 px-3 border-b border-[var(--line)]">
                  <span className="text-[var(--faint)]"><IconSearch /></span>
                  <input ref={searchRef} value={query} onChange={e => setQuery(e.target.value.toUpperCase())} placeholder="Ticker"
                    autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                    className="flex-1 bg-transparent py-3 text-[14px] font-semibold tracking-wide outline-none placeholder:text-[var(--faint)] placeholder:font-normal" />
                  <kbd className="text-[10px] text-[var(--faint)]">↵</kbd>
                </form>
                <div className="py-1.5">
                  <div className="px-3 pt-1 pb-1 text-[10px] uppercase tracking-[0.14em] text-[var(--faint)]">{query ? 'Go to' : 'Recent'}</div>
                  {matches.length === 0 && <div className="px-3 py-2 text-[12px] text-[var(--muted)]">Type a ticker and press Enter.</div>}
                  {matches.map(m => (
                    <button key={m} onClick={() => go(m)} className="w-full text-left px-3 py-1.5 text-[13px] font-medium hover:bg-[var(--raise)] flex items-center justify-between">
                      <span>{m}</span>{m === sym && <span className="text-[10px] text-[var(--faint)]">showing</span>}
                    </button>
                  ))}
                  <button onClick={() => { setSearchOpen(false); setDrawer(true); }} className="w-full text-left px-3 py-2 mt-1 border-t border-[var(--line)] text-[12px] text-[var(--accent)] hover:bg-[var(--raise)] flex items-center gap-2">
                    <IconGrid /> Browse the summary cards
                  </button>
                </div>
              </div>
            </>
          )}
        </div>

        {/* Price */}
        <div className="flex items-baseline gap-2 tabular-nums">
          <span className="text-[17px] font-medium">{fmt(last?.c)}</span>
          {chg != null && (
            <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded-md" style={{ color: up ? 'var(--up)' : 'var(--down)', background: up ? 'color-mix(in srgb, var(--up) 12%, transparent)' : 'color-mix(in srgb, var(--down) 12%, transparent)' }}>
              {chg >= 0 ? '+' : ''}{chg.toFixed(2)}%
            </span>
          )}
        </div>

        {/* Timeframes */}
        <div className="ml-4 flex items-center rounded-lg bg-[var(--raise)] p-0.5">
          {TFS.map((t, i) => (
            <button key={t} onClick={() => setTf(t)} title={`${t}  ·  key ${i + 1}`}
              className={`px-2.5 h-7 rounded-md text-[12px] font-medium tabular-nums transition-colors ${tf === t ? 'bg-[var(--panel)] text-[var(--text)] shadow-[0_1px_2px_rgba(0,0,0,0.25)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>{t}</button>
          ))}
        </div>

        {/* Tools */}
        <div className="flex items-center gap-0.5">
          <HeadBtn active={layersOpen} onClick={() => setLayersOpen(o => !o)} label="Indicators"><IconLayers /></HeadBtn>
          <span className="w-px h-5 bg-[var(--line)] mx-1" />
          <HeadBtn active={tool === 'h'} onClick={() => { setTool(tool === 'h' ? 'none' : 'h'); setPending(null); }} label="Horizontal line"><IconLine /></HeadBtn>
          <HeadBtn active={tool === 'trend'} onClick={() => { setTool(tool === 'trend' ? 'none' : 'trend'); setPending(null); }} label="Trend line"><IconTrend /></HeadBtn>
          <HeadBtn active={tool === 'alert'} onClick={() => { setTool(tool === 'alert' ? 'none' : 'alert'); setPending(null); }} label="Price alert"><IconBell /></HeadBtn>
        </div>

        <div className="ml-auto flex items-center gap-1">
          <button onClick={() => setDrawer(true)} className="flex items-center gap-2 h-8 px-3 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold hover:brightness-110 transition">
            <IconGrid /> Cards
          </button>
          <HeadBtn active={panelOpen} onClick={() => setPanelOpen(o => !o)} label="CTT panel"><IconPanel /></HeadBtn>
          <HeadBtn onClick={toggleTheme} label={theme === 'light' ? 'Dark mode' : 'Light mode'}>{theme === 'light' ? <IconMoon /> : <IconSun />}</HeadBtn>
        </div>

        {/* Layers popover */}
        {layersOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setLayersOpen(false)} />
            <div className="absolute left-[520px] top-[52px] z-50 w-[300px] rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] p-1.5">
              <div className="px-2.5 pt-1.5 pb-1 text-[10px] uppercase tracking-[0.14em] text-[var(--faint)]">Indicators</div>
              {LAYERS.map(([k, name, desc]) => (
                <button key={k} onClick={() => setToggles(t => ({ ...t, [k]: !t[k] }))} className="w-full flex items-center gap-3 px-2.5 py-2 rounded-lg hover:bg-[var(--raise)] text-left">
                  <span className="flex-1 min-w-0">
                    <span className="block text-[13px] font-medium">{name}</span>
                    {desc && <span className="block text-[11px] text-[var(--muted)] truncate">{desc}</span>}
                  </span>
                  <Switch on={toggles[k]} />
                </button>
              ))}
            </div>
          </>
        )}
      </header>

      {/* ---------------- workspace ---------------- */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <main className="relative flex-1 min-w-0 min-h-[60vh] md:min-h-0">
          {/* Legend */}
          <div className="absolute left-3 top-2.5 z-10 pointer-events-none select-none text-[11px] leading-[1.6] tabular-nums">
            <div className="flex items-center gap-3 text-[var(--muted)]">
              <span className="font-semibold text-[var(--text)]">{sym}</span>
              <span>{tf}</span>
              {hb && <>
                <span>O <b className="font-medium text-[var(--text)]">{fmt(hb.o)}</b></span>
                <span>H <b className="font-medium text-[var(--text)]">{fmt(hb.h)}</b></span>
                <span>L <b className="font-medium text-[var(--text)]">{fmt(hb.l)}</b></span>
                <span>C <b className="font-medium" style={{ color: hb.c >= hb.o ? 'var(--up)' : 'var(--down)' }}>{fmt(hb.c)}</b></span>
                {hbChg != null && <span style={{ color: hbChg >= 0 ? 'var(--up)' : 'var(--down)' }}>{hbChg >= 0 ? '+' : ''}{hbChg.toFixed(2)}%</span>}
                <span>Vol <b className="font-medium text-[var(--text)]">{fmtVol(hb.v)}</b></span>
              </>}
            </div>
            {toggles.clouds && <div className="text-[var(--faint)]">EMA Clouds 8/9 · 5/12 · 34/50</div>}
            {hover.marks.map((m, i) => (
              <div key={i} className="mt-1 max-w-[420px] whitespace-normal rounded-md px-2 py-1 bg-[var(--panel)]/90 border border-[var(--line)] text-[var(--text)]">{m}</div>
            ))}
          </div>

          {/* Tool hint */}
          {tool !== 'none' && (
            <div className="absolute left-1/2 -translate-x-1/2 top-3 z-20 flex items-center gap-3 rounded-full pl-4 pr-1.5 py-1.5 bg-[var(--panel)] border border-[var(--line2)] shadow-lg text-[12px]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--warn)]" />
              <span>{tool === 'h' ? 'Click where the line goes' : tool === 'trend' ? (pending ? 'Click the second point' : 'Click the first point') : 'Click the price to be alerted at'}</span>
              <button onClick={() => { setTool('none'); setPending(null); }} className="rounded-full px-2.5 py-1 text-[11px] text-[var(--muted)] hover:bg-[var(--raise)]">Esc</button>
            </div>
          )}

          <div ref={boxRef} className={`absolute inset-0 ${tool !== 'none' ? 'cursor-crosshair' : ''}`} />
          {err && <div className="absolute inset-x-0 top-1/3 z-10 text-center text-[13px] text-[var(--down)]">{err}</div>}
          {!err && !bars.length && <div className="absolute inset-x-0 top-1/3 z-10 text-center text-[13px] text-[var(--muted)]">Loading {sym}…</div>}
        </main>

        {/* ---------------- CTT panel ---------------- */}
        {panelOpen && (
          <aside className="md:w-[340px] shrink-0 border-t md:border-t-0 md:border-l border-[var(--line)] bg-[var(--panel)] overflow-y-auto overscroll-contain">
            <Section title="On CTT today">
              <div className="grid grid-cols-3 gap-2 mb-3">
                <Stat label="RS" tip={`12-month relative strength percentile${ctx?.rsAsOf ? `, as of ${ctx.rsAsOf}` : ''}.${ctx?.rsReason ? ' ' + ctx.rsReason : ''}`}>
                  <span style={{ color: rsColor(ctx?.rs ?? null) }}>{ctx?.rs ?? '—'}</span>
                </Stat>
                <Stat label="Stage" tip={stage ? `${stage.label}: ${stage.description}` : 'Needs 170 daily bars.'}>
                  <span style={{ color: stage ? stageHex(stage.label) : 'var(--faint)' }}>{stage?.short || '—'}</span>
                </Stat>
                <Stat label="RMVE" tip={lastReg?.live || ''}>
                  <span style={{ color: lastReg ? TONE[lastReg.tone] : 'var(--faint)' }}>{lastReg?.regime || '—'}</span>
                </Stat>
              </div>
              {!ctx ? <p className="text-[var(--muted)]">Loading scan data…</p>
                : ctx.hits.length === 0 ? <p className="text-[var(--muted)]">Not on any scan list today.</p>
                : (
                  <div className="space-y-2.5">
                    {ctx.hits.map(h => (
                      <div key={h.src} className="rounded-lg bg-[var(--raise)] px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full" style={{ background: h.tier ? TIER[h.tier].dot : 'var(--faint)' }} />
                          <span className="font-semibold">{h.label}</span>
                          <span className="ml-auto text-[var(--muted)]">{h.tier ? TIER[h.tier].word : 'No colour'}</span>
                        </div>
                        {h.checks.length > 0 && (
                          <div className="mt-2 grid grid-cols-1 gap-0.5 text-[var(--muted)]">
                            {h.checks.map(([l, ok], i) => (
                              <div key={i} className="flex items-center gap-2">
                                <span className="w-3 text-center" style={{ color: ok == null ? 'var(--faint)' : ok ? 'var(--up)' : 'var(--down)' }}>{ok == null ? '·' : ok ? '✓' : '✕'}</span>
                                <span>{l}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
            </Section>

            <Section title="Readings">
              <KV k="RMV" v={lastRmv != null ? lastRmv.toFixed(1) : '—'} sub={lastReg?.squeeze ? `squeeze · ${lastReg.sqzBars} bars` : lastReg?.expansion ? 'expanding' : 'normal'} />
              <KV k="RME" v={lastRme != null ? lastRme.toFixed(1) : '—'} sub={lastRme == null ? '' : lastRme >= 70 ? 'overbought' : lastRme <= -70 ? 'oversold' : 'from the 50 SMA'} />
              {lastReg?.live && <p className="mt-1.5 text-[var(--muted)]">{lastReg.live}.</p>}
            </Section>

            {today && (
              <Section title={`Levels today${exact ? ' · 1-min exact' : ''}`}>
                <div className="grid grid-cols-2 gap-x-6">
                  {([['ORH', today.orh], ['ORL', today.orl], ['PMH', today.pmh], ['PML', today.pml], ['PDH', today.pdh], ['PDL', today.pdl], ['+½ ATR', today.rthOpen != null && today.atr != null ? today.rthOpen + today.atr * 0.5 : null], ['−½ ATR', today.rthOpen != null && today.atr != null ? today.rthOpen - today.atr * 0.5 : null]] as [string, number | null][]).map(([k, v]) => (
                    <KV key={k} k={k} v={fmt(v)} />
                  ))}
                </div>
              </Section>
            )}

            <Section title="Brief levels">
              {bLevels.length === 0 ? <p className="text-[var(--muted)]">The brief names no levels for {sym}.</p> : bLevels.map(l => (
                <div key={l.price} className="group py-1" title={`${l.where}: ${l.sentence}`}>
                  <div className="flex items-baseline gap-3">
                    <span className="tabular-nums font-medium text-[var(--brief)] w-16">{fmt(l.price)}</span>
                    <span className="text-[var(--muted)] truncate">{l.label}</span>
                  </div>
                </div>
              ))}
              {bLevels.length > 0 && <p className="mt-1 text-[var(--faint)]">Read from the brief&apos;s prose · hover a line for its sentence.</p>}
            </Section>

            <Section title="Alerts">
              {alerts.alerts.length === 0 ? <p className="text-[var(--muted)]">None. Pick the bell, then click a price.</p> : alerts.alerts.map(a => (
                <Row key={a.id} onDelete={() => delAlert(a.id)}>
                  <button onClick={() => go(a.s)} className="font-semibold w-14 text-left hover:text-[var(--accent)]">{a.s}</button>
                  <span className="tabular-nums" style={{ color: 'var(--warn)' }}>{a.dir === 'above' ? '↑' : '↓'} {fmt(a.price)}</span>
                </Row>
              ))}
              {alerts.fired.length > 0 && <p className="mt-1.5 text-[var(--faint)]">Last fired: {alerts.fired.slice(0, 3).map(f => `${f.s} ${f.price}`).join(' · ')}</p>}
            </Section>

            <Section title={`Drawings · ${sym}`}>
              {drawings.length === 0 ? <p className="text-[var(--muted)]">None. Pick a line tool, then click the chart.</p> : (
                <>
                  {drawings.map(d => (
                    <Row key={d.id} onDelete={() => saveDrawings(drawings.filter(x => x.id !== d.id))}>
                      <span className="w-2.5 h-2.5 rounded-sm" style={{ background: d.color }} />
                      <span className="tabular-nums">{d.kind === 'h' ? `Line at ${fmt(d.a.p)}` : `Trend ${fmt(d.a.p)} → ${fmt(d.b?.p)}`}</span>
                    </Row>
                  ))}
                  <button onClick={() => window.confirm(`Delete all ${drawings.length} drawings on ${sym}?`) && saveDrawings([])} className="mt-1.5 text-[var(--faint)] hover:text-[var(--down)]">Clear all</button>
                </>
              )}
            </Section>
          </aside>
        )}
      </div>

      {/* ---------------- status bar ---------------- */}
      <footer className="h-7 shrink-0 flex items-center gap-4 px-4 border-t border-[var(--line)] bg-[var(--panel)] text-[11px] text-[var(--muted)] tabular-nums">
        {meta && (
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: meta.delayed ? 'var(--warn)' : 'var(--up)' }} />
            {meta.delayed ? `Delayed 15 min · ${meta.source}` : `Live · ${meta.source}`}
          </span>
        )}
        {meta && <span>Updated {etTime(meta.at)} ET</span>}
        {ctx?.rsAsOf && <span>RS as of {ctx.rsAsOf}</span>}
        <span className="ml-auto hidden md:inline text-[var(--faint)]">Type a ticker · 1–6 timeframes · Esc cancels</span>
      </footer>

      {/* ---------------- summary cards ---------------- */}
      {drawer && (
        <div className="fixed inset-0 z-[100] flex justify-center bg-black/50 backdrop-blur-sm" onClick={() => setDrawer(false)}>
          <div className="relative w-full max-w-[1240px] md:my-6 md:rounded-2xl bg-[var(--bg-page,#05080f)] border border-[var(--line2)] overflow-y-auto overscroll-contain shadow-[0_40px_120px_-20px_rgba(0,0,0,0.7)]" onClick={e => e.stopPropagation()}>
            <div className="sticky top-0 z-10 flex items-center justify-between px-5 h-12 border-b border-[var(--line)] bg-[var(--panel)]/95 backdrop-blur">
              <span className="text-[12px] font-semibold">Summary cards <span className="font-normal text-[var(--muted)]">· click a ticker to chart it</span></span>
              <button onClick={() => setDrawer(false)} className="flex items-center gap-1.5 h-8 px-3 rounded-lg text-[12px] text-[var(--muted)] hover:bg-[var(--raise)]"><IconX /> Close</button>
            </div>
            {fixture ? <p className="p-8 text-[12px] text-[var(--muted)]">Sample-data mode: the cards need live data, so they are not loaded here.</p> : (
              <WatchlistProvider>
                <MarketDataProvider>
                  <ActiveChartProvider>
                    <ChartPickCtx.Provider value={go}>
                      <MarketSummary />
                    </ChartPickCtx.Provider>
                  </ActiveChartProvider>
                </MarketDataProvider>
              </WatchlistProvider>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---- small parts ---------------------------------------------------------------------------- */

function HeadBtn({ children, onClick, active, label }: { children: React.ReactNode; onClick: () => void; active?: boolean; label: string }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} aria-pressed={active}
      className={`w-8 h-8 grid place-items-center rounded-lg transition-colors ${active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
      {children}
    </button>
  );
}

function Switch({ on }: { on: boolean }) {
  return (
    <span className={`relative w-8 h-[18px] rounded-full transition-colors ${on ? 'bg-[var(--accent)]' : 'bg-[var(--line2)]'}`}>
      <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-[left] ${on ? 'left-[16px]' : 'left-[2px]'}`} />
    </span>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="px-4 py-4 border-b border-[var(--line)] text-[12px] leading-[1.55]">
      <h3 className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">{title}</h3>
      {children}
    </section>
  );
}

function Stat({ label, tip, children }: { label: string; tip: string; children: React.ReactNode }) {
  return (
    <div title={tip} className="rounded-lg bg-[var(--raise)] px-3 py-2">
      <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">{label}</div>
      <div className="mt-0.5 text-[15px] font-semibold tabular-nums">{children}</div>
    </div>
  );
}

function KV({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div className="flex items-baseline gap-2 py-0.5">
      <span className="text-[var(--muted)] w-14">{k}</span>
      <span className="tabular-nums font-medium">{v}</span>
      {sub && <span className="text-[var(--faint)] truncate">{sub}</span>}
    </div>
  );
}

function Row({ children, onDelete }: { children: React.ReactNode; onDelete: () => void }) {
  return (
    <div className="group flex items-center gap-2.5 py-1">
      {children}
      <button onClick={onDelete} aria-label="Delete" className="ml-auto w-6 h-6 grid place-items-center rounded-md text-[var(--faint)] opacity-60 group-hover:opacity-100 hover:text-[var(--down)] hover:bg-[var(--raise)]"><IconX /></button>
    </div>
  );
}
