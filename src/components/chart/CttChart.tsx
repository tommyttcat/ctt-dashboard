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
 *
 * Chart engine attribution (Apache-2.0 licence of lightweight-charts): the on-chart logo is off
 * (owner, 1 Dec 2026), so the licence's link requirement is met by the "Chart engine by
 * TradingView" link in the status bar. Do not remove that link while the logo is off.
 * NOTICE: TradingView Lightweight Charts™ Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  createChart, createSeriesMarkers, CandlestickSeries, BarSeries, AreaSeries, BaselineSeries, HistogramSeries, LineSeries, CrosshairMode, LineStyle, PriceScaleMode,
  type IChartApi, type ISeriesApi, type IPriceLine, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
  type MouseEventParams, type SeriesType,
} from 'lightweight-charts';
import { poll, pollMs } from '@/lib/poll';
import {
  etClock, emaClouds, orLevels, levelLines, rmvSeries, rmeSeries, rmveRegime,
  type Bar, type ExactLevels, type OrMark, type RmveBar,
} from '@/lib/chart/indicators';
import { briefLevels, type BriefLevel } from '@/lib/chart/briefLevels';
import { computeStageDetail, stageHex } from '@/lib/indicators/stage';
import { cleanDrawings, TOOL_POINTS, defaultTarget, type Drawing, type DrawKind, type DrawPoint, type AlertStore } from '@/lib/chart/drawings';
import { DrawLayer } from './drawLayer';
import { IndicatorDialog, SettingsDialog, drawStudy, computeInst, instLabel, lastValues, newInst, type StudyInst } from './studiesUi';
import { studyById } from '@/lib/chart/studies';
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

type ChartType = 'candles' | 'hollow' | 'ha' | 'bars' | 'line' | 'area' | 'baseline';
const CHART_TYPES: [ChartType, string][] = [['candles', 'Candles'], ['hollow', 'Hollow candles'], ['ha', 'Heikin Ashi'], ['bars', 'Bars'], ['line', 'Line'], ['area', 'Area'], ['baseline', 'Baseline']];
type ScaleMode = 'normal' | 'log' | 'pct';
/* Date ranges: the timeframe each one picks and how much it shows. */
const RANGES: { label: string; tf: Tf; span: number | 'ytd' | 'all' }[] = [
  { label: '1D', tf: '1m', span: 1 }, { label: '5D', tf: '5m', span: 5 }, { label: '1M', tf: '1h', span: 22 },
  { label: '3M', tf: 'D', span: 63 }, { label: '6M', tf: 'D', span: 126 }, { label: 'YTD', tf: 'D', span: 'ytd' },
  { label: '1Y', tf: 'D', span: 252 }, { label: '5Y', tf: 'W', span: 260 }, { label: 'All', tf: 'W', span: 'all' },
];
const COMPARE_COLORS = ['#f5b94a', '#38bdf8', '#e879f9', '#a3e635'];

/** Heikin Ashi bars from real bars. */
function heikinAshi(b: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < b.length; i++) {
    const c = (b[i].o + b[i].h + b[i].l + b[i].c) / 4;
    const o = i === 0 ? (b[i].o + b[i].c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    out.push({ t: b[i].t, o, h: Math.max(b[i].h, o, c), l: Math.min(b[i].l, o, c), c, v: b[i].v });
  }
  return out;
}

/** Poll results replace the newest bars but keep older history loaded by scroll-back. */
function mergeLatest(prev: Bar[], latest: Bar[]): Bar[] {
  if (!prev.length || !latest.length) return latest.length ? latest : prev;
  const first = latest[0].t;
  return [...prev.filter(b => b.t < first), ...latest];
}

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

type Tool = 'none' | 'alert' | DrawKind;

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
const IconCursor = () => <I d={<path d="M5 3.5 18.5 11l-6 1.6L9.6 18.5z" />} />;
const IconRay = () => <I d={<><path d="M4 18 21 6" /><circle cx="4" cy="18" r="1.8" fill="currentColor" /><circle cx="11" cy="13" r="1.8" fill="currentColor" /></>} />;
const IconExt = () => <I d={<><path d="M2 19 22 5" /><circle cx="8" cy="15" r="1.8" fill="currentColor" /><circle cx="16" cy="9" r="1.8" fill="currentColor" /></>} />;
const IconVLine = () => <I d={<><path d="M12 3v18" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /></>} />;
const IconChannel = () => <I d={<><path d="M3 15 15 5M9 19 21 9" /></>} />;
const IconFib = () => <I d={<><path d="M3 5h18M3 10h18M3 14h18M3 19h18" strokeOpacity={0.9} /></>} />;
const IconRect = () => <I d={<rect x="4" y="6" width="16" height="12" rx="1.5" />} />;
const IconText = () => <I d={<><path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6" /></>} />;
const IconMeasure = () => <I d={<><path d="M4 20V4M4 20h16" /><path d="M8 16l4-5 3 3 4-6" /></>} />;
const IconLong = () => <I d={<><rect x="4" y="4" width="16" height="8" rx="1" /><rect x="4" y="12" width="16" height="6" rx="1" strokeOpacity={0.5} /><path d="M12 10V6m-2 2 2-2 2 2" /></>} />;
const IconShort = () => <I d={<><rect x="4" y="6" width="16" height="6" rx="1" strokeOpacity={0.5} /><rect x="4" y="12" width="16" height="8" rx="1" /><path d="M12 14v4m-2-2 2 2 2-2" /></>} />;
const IconMagnet = () => <I d={<><path d="M6 4v8a6 6 0 0 0 12 0V4" /><path d="M6 8h3M15 8h3" /></>} />;
const IconUndo = () => <I d={<><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>} />;
const IconRedo = () => <I d={<><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>} />;
const IconEye = () => <I d={<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.5" /></>} />;
const IconTrash = () => <I d={<><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" /></>} />;
const IconGear = () => <I className="w-3.5 h-3.5" d={<><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></>} />;
const IconCandles = () => <I d={<><path d="M8 3v4M8 17v4M16 5v3M16 15v4" /><rect x="5.5" y="7" width="5" height="10" rx="1" /><rect x="13.5" y="8" width="5" height="7" rx="1" /></>} />;
const IconCompare = () => <I d={<><path d="M3 17l5-6 4 3 5-7 4 4" /><path d="M3 20l5-3 4 1 5-4 4 1" strokeOpacity={0.5} /></>} />;
const IconCamera = () => <I d={<><path d="M4 8h3l2-2.5h6L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>} />;
const IconX = () => <I className="w-3.5 h-3.5" d={<path d="M6 6l12 12M18 6 6 18" />} />;

const TOOLS: { id: Tool; label: string; key?: string; icon: React.ReactNode }[][] = [
  [{ id: 'none', label: 'Select / move', icon: <IconCursor /> }],
  [
    { id: 'trend', label: 'Trend line', icon: <IconTrend /> }, { id: 'ray', label: 'Ray', icon: <IconRay /> },
    { id: 'ext', label: 'Extended line', icon: <IconExt /> }, { id: 'h', label: 'Horizontal line', icon: <IconLine /> },
    { id: 'v', label: 'Vertical line', icon: <IconVLine /> }, { id: 'channel', label: 'Parallel channel (3 clicks)', icon: <IconChannel /> },
  ],
  [
    { id: 'fib', label: 'Fib retracement', icon: <IconFib /> }, { id: 'rect', label: 'Rectangle', icon: <IconRect /> },
    { id: 'text', label: 'Text note', icon: <IconText /> }, { id: 'measure', label: 'Measure', icon: <IconMeasure /> },
  ],
  [{ id: 'long', label: 'Long position (entry, then stop)', icon: <IconLong /> }, { id: 'short', label: 'Short position (entry, then stop)', icon: <IconShort /> }],
  [{ id: 'alert', label: 'Price alert', icon: <IconBell /> }],
];
const TOOL_LABEL: Record<string, string> = Object.fromEntries(TOOLS.flat().map(t => [t.id, t.label]));
const SWATCHES = ['#facc15', '#38bdf8', '#3ddc97', '#f0566a', '#b4a7ff', '#f5f7fb', '#fb923c'];
const DRAW_NAME: Record<DrawKind, string> = { h: 'Horizontal', v: 'Vertical', trend: 'Trend', ray: 'Ray', ext: 'Extended', channel: 'Channel', rect: 'Rectangle', fib: 'Fib', text: 'Text', measure: 'Measure', long: 'Long', short: 'Short' };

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
  const [studies, setStudies] = useState<StudyInst[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [bars, setBars] = useState<Bar[]>([]);
  const [barsKey, setBarsKey] = useState('');   // which ticker|timeframe `bars` belongs to
  const [daily, setDaily] = useState<Bar[]>([]);
  const [meta, setMeta] = useState<{ source: string; delayed: boolean; at: number } | null>(null);
  const [exact, setExact] = useState<ExactLevels | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ctx, setCtx] = useState<CtxResp | null>(null);
  const [brief, setBrief] = useState<unknown>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [alerts, setAlerts] = useState<AlertStore>({ alerts: [], fired: [] });
  const [tool, setTool] = useState<Tool>('none');
  const [placing, setPlacing] = useState(0);          // points placed so far with the current tool
  const [selected, setSelected] = useState<string | null>(null);
  const [magnet, setMagnet] = useState(true);
  const [drawHidden, setDrawHidden] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [hover, setHover] = useState<{ bar: Bar | null; marks: string[] }>({ bar: null, marks: [] });
  const [ready, setReady] = useState(false);
  const [fixture, setFixture] = useState(false);
  const [chartType, setChartType] = useState<ChartType>('candles');
  const [scaleMode, setScaleMode] = useState<ScaleMode>('normal');
  const [autoScale, setAutoScale] = useState(true);
  const [ext, setExt] = useState(true);
  const [compares, setCompares] = useState<string[]>([]);
  const [compareBars, setCompareBars] = useState<Record<string, Bar[]>>({});
  const [menu, setMenu] = useState<'type' | 'compare' | null>(null);
  const [compareInput, setCompareInput] = useState('');
  const [chartGen, setChartGen] = useState(0);
  const [rangeTick, setRangeTick] = useState(0);
  const rangeRef = useRef<(typeof RANGES)[number] | null>(null);
  const older = useRef<{ loading: boolean; end: boolean }>({ loading: false, end: false });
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
    const ct = localStorage.getItem('ctt_chart_type') as ChartType | null;
    if (ct && CHART_TYPES.some(x => x[0] === ct)) setChartType(ct);
    setExt(localStorage.getItem('ctt_chart_ext') !== '0');
    try { const st = JSON.parse(localStorage.getItem('ctt_chart_studies') || '[]'); if (Array.isArray(st)) setStudies(st.filter((x: StudyInst) => studyById(x?.id))); } catch { /* none */ }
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
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_studies', JSON.stringify(studies)); }, [studies, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_panel', panelOpen ? '1' : '0'); }, [panelOpen, ready]);
  useEffect(() => { if (ready) { localStorage.setItem('ctt_chart_type', chartType); localStorage.setItem('ctt_chart_ext', ext ? '1' : '0'); } }, [chartType, ext, ready]);

  // ---- data ----
  const loadBars = useCallback(async (s: string, t: Tf, signal?: { stale: boolean }) => {
    if (fixture) {
      const b = t === 'D' ? fixtureDaily(s) : t === 'W' ? fixtureDaily(s) : fixtureIntraday(s, TF_MIN[t]);
      setErr(null); setBars(b); setBarsKey(`${s}|${t}`); setExact(null); setMeta({ source: 'sample data', delayed: false, at: Date.now() });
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
    const latest = unpack(j.bars);
    setBars(prev => mergeLatest(prev, latest)); setBarsKey(`${s}|${t}`); setExact(j.exact); setMeta({ source: j.source, delayed: j.delayed, at: Date.now() });
    if (t === 'D') setDaily(unpack(j.bars));
  }, [fixture]);

  useEffect(() => {
    if (!ready) return;
    const sig = { stale: false };
    setBars([]); setBarsKey(''); setExact(null); setHover({ bar: null, marks: [] }); fitNext.current = true; older.current = { loading: false, end: fixture };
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
    setDrawings([]); drawLoaded.current = null; past.current = []; future.current = []; setSelected(null);
    if (fixture) { drawLoaded.current = sym; return; }
    fetch(`/api/admin/chart/draw?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stale && j) { setDrawings(cleanDrawings(j.items)); drawLoaded.current = sym; } }).catch(() => {});
    return () => { stale = true; };
  }, [sym, ready, fixture]);

  useEffect(() => {
    if (!ready || fixture) return;
    fetch('/api/admin/chart/alerts').then(r => (r.ok ? r.json() : null)).then(j => { if (j) setAlerts(j); }).catch(() => {});
  }, [ready, fixture]);

  // Save drawings (debounced), only after this ticker's set has loaded. commit() also records
  // the change for undo / redo.
  const past = useRef<Drawing[][]>([]);
  const future = useRef<Drawing[][]>([]);
  const drawingsRef = useRef<Drawing[]>([]);
  useEffect(() => { drawingsRef.current = drawings; }, [drawings]);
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
  const commit = useCallback((next: Drawing[]) => {
    past.current = [...past.current.slice(-49), drawingsRef.current];
    future.current = [];
    saveDrawings(next);
  }, [saveDrawings]);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current.push(drawingsRef.current);
    saveDrawings(prev); setSelected(null);
  }, [saveDrawings]);
  const redo = useCallback(() => {
    const next = future.current.pop();
    if (!next) return;
    past.current.push(drawingsRef.current);
    saveDrawings(next); setSelected(null);
  }, [saveDrawings]);

  // ---- indicators ----
  const isDaily = !intraday(tf);
  // What the chart shows: with pre/post-market off, regular-hours bars only. Indicators read the
  // shown bars; OR Levels reads every bar (it needs the pre-market).
  const view = useMemo(() => {
    if (barsKey !== `${sym}|${tf}`) return [];
    const src = isDaily || ext ? bars : bars.filter(b => { const m = etClock(b.t).mins; return m >= 570 && m < 960; });
    // Never two bars on one chart time (the chart refuses unordered data): keep the later one.
    const out: Bar[] = [];
    for (const b of src) {
      const t = toChartTime(b.t, isDaily);
      if (out.length && t <= toChartTime(out[out.length - 1].t, isDaily)) { if (t === toChartTime(out[out.length - 1].t, isDaily)) out[out.length - 1] = b; continue; }
      out.push(b);
    }
    return out;
  }, [bars, ext, isDaily, barsKey, sym, tf]);
  const calc = useMemo(() => {
    if (!view.length) return null;
    const clouds = toggles.clouds ? emaClouds(view) : [];
    const or = toggles.or && !isDaily && daily.length ? orLevels(bars, daily, {}, exact) : null;
    const rmv = rmvSeries(view);
    const { rme, ext: extPct } = rmeSeries(view);
    const regime = rmveRegime(view, rmv, rme);
    return { clouds, or, rmv, rme, ext: extPct, regime };
  }, [view, bars, daily, exact, toggles.clouds, toggles.or, isDaily]);

  const studyOut = useMemo(() => studies.map(st => ({ st, out: st.id === 'vp' ? null : computeInst(st, view) })), [studies, view]);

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
  const candleRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const shapesRef = useRef<ShapesPrimitive | null>(null);
  const topShapesRef = useRef<ShapesPrimitive | null>(null);
  const extraRef = useRef<ISeriesApi<'Line' | 'Histogram'>[]>([]);
  const linesRef = useRef<IPriceLine[]>([]);
  const fitNext = useRef(true);
  const barsRef = useRef<Bar[]>([]);
  const marksByTime = useRef<Map<number, string[]>>(new Map());
  const layerRef = useRef<DrawLayer | null>(null);
  const ohlcRef = useRef<Map<number, [number, number, number, number]>>(new Map());

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { fontFamily: 'ui-sans-serif, system-ui, -apple-system, "SF Pro Text", "Segoe UI", sans-serif', fontSize: 11, attributionLogo: false },
      timeScale: { rightOffset: 8, barSpacing: 7 },
      crosshair: { mode: CrosshairMode.Normal },
    });
    chartRef.current = chart;
    // Scroll-back: near the left edge, load an older page.
    const onRange = (r: { from: number; to: number } | null) => { if (r && r.from < 12) loadOlderRef.current?.(); };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    const onMove = (p: MouseEventParams<Time>) => {
      if (!p.time) { setHover(h => (h.bar ? { bar: null, marks: [] } : h)); return; }
      const t = p.time as number;
      const b = barsRef.current.find(x => x.t === t) ?? null;
      const marks = marksByTime.current.get(t) ?? [];
      // Only re-render when the bar under the cursor changes (setData fires crosshair moves too).
      setHover(h => (h.bar === b && h.marks.length === marks.length ? h : { bar: b, marks }));
    };
    chart.subscribeCrosshairMove(onMove);
    return () => { chart.unsubscribeCrosshairMove(onMove); chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange); chart.remove(); chartRef.current = null; candleRef.current = null; };
  }, []);

  // The price series, by chart type; drawings and overlays ride on it.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const main: ISeriesApi<SeriesType> =
      chartType === 'bars' ? chart.addSeries(BarSeries, { thinBars: false })
      : chartType === 'line' ? chart.addSeries(LineSeries, { lineWidth: 2 })
      : chartType === 'area' ? chart.addSeries(AreaSeries, { lineWidth: 2 })
      : chartType === 'baseline' ? chart.addSeries(BaselineSeries, { lineWidth: 2 })
      : chart.addSeries(CandlestickSeries, {});
    const shapes = new ShapesPrimitive('bottom');
    const top = new ShapesPrimitive('top');
    main.attachPrimitive(shapes);
    main.attachPrimitive(top);
    const layer = new DrawLayer();
    main.attachPrimitive(layer);
    layerRef.current = layer; candleRef.current = main; shapesRef.current = shapes; topShapesRef.current = top;
    vpRef.current = null;
    markersRef.current = createSeriesMarkers(main, []);
    setChartGen(g => g + 1);
    return () => {
      linesRef.current = [];
      try { chartRef.current?.removeSeries(main); } catch { /* chart already gone */ }
    };
  }, [chartType]);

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
    const hollow = chartType === 'hollow';
    if (chartType === 'line') candle.applyOptions({ color: pal.vars['--accent'] });
    else if (chartType === 'area') candle.applyOptions({ lineColor: pal.vars['--accent'], topColor: pal.vars['--accent-soft'], bottomColor: 'rgba(0,0,0,0)' });
    else if (chartType === 'baseline') candle.applyOptions({ topLineColor: c.up, bottomLineColor: c.down, topFillColor1: c.volUp, topFillColor2: 'rgba(0,0,0,0)', bottomFillColor1: 'rgba(0,0,0,0)', bottomFillColor2: c.volDn });
    else if (chartType === 'bars') candle.applyOptions({ upColor: c.up, downColor: c.down });
    else candle.applyOptions({ upColor: hollow ? 'rgba(0,0,0,0)' : c.up, downColor: c.down, borderUpColor: c.up, borderDownColor: c.down, wickUpColor: c.up, wickDownColor: c.down });
  }, [pal, chartType, chartGen]);

  // Price scale: normal / log / percent, auto-fit. Comparing tickers forces percent.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const mode = compares.length || scaleMode === 'pct' ? PriceScaleMode.Percentage : scaleMode === 'log' ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal;
    chart.priceScale('right', 0).applyOptions({ mode, autoScale });
    // Indicator panes keep their own plain scale.
    chart.panes().forEach((_, i) => { if (i > 0) chart.priceScale('right', i).applyOptions({ mode: PriceScaleMode.Normal, autoScale: true }); });
  }, [scaleMode, autoScale, compares.length, chartGen, studies, toggles.rmve, toggles.rmv]);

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
    // `view` is empty until bars for this ticker and timeframe arrive, and strictly ordered.
    const shown = view.map(b => ({ ...b, t: T(b.t) as number }));
    const prevFirst = barsRef.current[0]?.t, prevRange = chart.timeScale().getVisibleLogicalRange();
    barsRef.current = shown;
    const src = chartType === 'ha' ? heikinAshi(shown) : shown;
    if (chartType === 'line' || chartType === 'area' || chartType === 'baseline') {
      if (chartType === 'baseline' && shown.length) candle.applyOptions({ baseValue: { type: 'price', price: prevClose ?? shown[0].c } });
      candle.setData(src.map(b => ({ time: b.t as UTCTimestamp, value: b.c })) as never);
    } else {
      candle.setData(src.map(b => ({ time: b.t as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c })) as never);
    }
    // Older history arrived on the left: keep the view where it was.
    if (!fitNext.current && prevFirst && prevRange && shown.length && shown[0].t < prevFirst) {
      const off = shown.findIndex(b => b.t === prevFirst);
      if (off > 0) chart.timeScale().setVisibleLogicalRange({ from: prevRange.from + off, to: prevRange.to + off });
    }

    // Compared tickers: close as a line on the percent scale, only at this chart's bar times.
    const timeSet = new Set(shown.map(b => b.t));
    compares.forEach((cs, ci) => {
      const cb = compareBars[cs];
      if (!cb?.length) return;
      const ls = chart.addSeries(LineSeries, { color: COMPARE_COLORS[ci % COMPARE_COLORS.length], lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: cs });
      ls.setData(cb.flatMap(b => { const t = T(b.t); return timeSet.has(t) ? [{ time: t as UTCTimestamp, value: b.c }] : []; }));
      extraRef.current.push(ls);
    });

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
      const ext = view.flatMap((b, i) => { const m = etClock(b.t).mins; return m < 570 || m >= 960 ? [{ t: shown[i].t, color: c.ext }] : []; });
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
        const di = view.findIndex(b => etClock(b.t).date === d.date);
        const dayStart = di >= 0 ? shown[di].t : lastT;
        if (d.orh != null && d.orl != null && d.orStart != null && d.orh > d.orl) {
          const px = shown[shown.length - 1].c;
          const col = px > d.orh ? 'rgba(61,220,151,0.07)' : px < d.orl ? 'rgba(240,86,106,0.07)' : 'rgba(148,163,184,0.07)';
          if (timeSet.has(T(d.orStart))) shapes.push({ kind: 'rect', t1: T(d.orStart), t2: lastT, p1: d.orh, p2: d.orl, color: col });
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
          if (!timeSet.has(t)) continue;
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
      // Library indicators: overlays on the price pane, the rest one pane each.
      const times = shown.map(b => b.t);
      for (const { st, out } of studyOut) {
        if (!out) continue;
        const r = drawStudy(chart, st, out, times, pane, theme === 'light');
        extraRef.current.push(...r.series);
        if (r.usedPane) pane++;
      }
      chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 4 : 1));
    }

    if (toggles.brief) {
      for (const l of bLevels) {
        linesRef.current.push(candle.createPriceLine({ price: l.price, color: theme === 'light' ? 'rgba(109,92,232,0.7)' : 'rgba(180,167,255,0.7)', lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: true, title: `Brief · ${l.label}` }));
      }
    }
    // Drawings layer: bar times for the time ↔ logical map, OHLC for the magnet.
    const layer = layerRef.current;
    if (layer) {
      layer.map.set(shown.map(b => b.t), tf === 'W' ? 7 * 86400 : tf === 'D' ? 86400 : TF_MIN[tf] * 60);
      layer.update();
    }
    ohlcRef.current = new Map(shown.map(b => [b.t, [b.o, b.h, b.l, b.c] as [number, number, number, number]]));
    for (const a of alerts.alerts.filter(x => x.s === sym)) {
      linesRef.current.push(candle.createPriceLine({ price: a.price, color: 'rgba(245,185,74,0.9)', lineStyle: LineStyle.LargeDashed, lineWidth: 1, axisLabelVisible: true, title: `Alert ${a.dir === 'above' ? '↑' : '↓'}` }));
    }

    shapesRef.current?.set(shapes);
    topShapesRef.current?.set(topShapes);
    markersRef.current?.setMarkers(marks.sort((a, b) => (a.time as number) - (b.time as number)));
    marksByTime.current = mbt;

    if (fitNext.current && shown.length) {
      fitNext.current = false;
      const n = shown.length;
      let from = Math.max(0, n - (window.innerWidth < 768 ? 90 : 200));
      const r = rangeRef.current;
      if (r && r.tf === tf) {
        rangeRef.current = null;
        if (r.span === 'all') from = 0;
        else if (r.span === 'ytd') { const y = etClock(Date.now()).date.slice(0, 4); const i = view.findIndex(b => etClock(b.t).date >= `${y}-01-01`); from = Math.max(0, i); }
        else if (isDaily) from = Math.max(0, n - r.span);
        else {
          const dates = Array.from(new Set(view.map(b => etClock(b.t).date)));
          const startDate = dates[Math.max(0, dates.length - r.span)];
          from = Math.max(0, view.findIndex(b => etClock(b.t).date === startDate));
        }
      }
      chart.timeScale().setVisibleLogicalRange({ from, to: n + 6 });
    }
  }, [view, calc, isDaily, toggles, bLevels, alerts, sym, pal, theme, tf, studyOut, chartGen, chartType, compares, compareBars, prevClose, rangeTick, barsKey]);

  // Scroll-back: one older page at a time, until the feed has no more.
  const loadOlderRef = useRef<(() => void) | null>(null);
  loadOlderRef.current = () => {
    const o = older.current;
    if (o.loading || o.end || fixture || !bars.length) return;
    o.loading = true;
    const s = sym, t = tf, before = bars[0].t;
    fetch(`/api/admin/chart/bars?s=${encodeURIComponent(s)}&tf=${t}&before=${before}`, { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null))
      .then((j: (BarsResp & { end?: boolean }) | null) => {
        if (s !== symRef.current || t !== tfRef.current) return;
        const page = j ? unpack(j.bars).filter(b => b.t < before) : [];
        if (!page.length) { older.current.end = true; return; }
        setBars(prev => (prev.length && prev[0].t === before ? [...page, ...prev] : prev));
      })
      .catch(() => { older.current.end = true; })
      .finally(() => { older.current.loading = false; });
  };
  const symRef = useRef(sym), tfRef = useRef(tf);
  symRef.current = sym; tfRef.current = tf;

  // Compared tickers: their bars at this timeframe, refreshed every minute (not 15 s: Webull's
  // 60-a-minute limit is shared with the dashboard).
  useEffect(() => {
    if (!ready || !compares.length) { setCompareBars({}); return; }
    let stale = false;
    const load = () => Promise.all(compares.map(cs => (fixture
      ? Promise.resolve([cs, t2fix(cs)] as const)
      : fetch(`/api/admin/chart/bars?s=${encodeURIComponent(cs)}&tf=${tf}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then((j: BarsResp | null) => [cs, j ? unpack(j.bars) : []] as const))))
      .then(rows => { if (!stale) setCompareBars(Object.fromEntries(rows)); }).catch(() => {});
    const t2fix = (cs: string) => (tf === 'D' || tf === 'W' ? fixtureDaily(cs) : fixtureIntraday(cs, TF_MIN[tf]));
    load();
    const stop = fixture ? () => {} : poll(load, pollMs.marketHours(60_000, 300_000));
    return () => { stale = true; stop(); };
  }, [compares, tf, ready, fixture]);

  // Volume profile (library 'vp'): computed on the bars in view, redrawn as the view moves.
  const vpRef = useRef<ShapesPrimitive | null>(null);
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current;
    if (!chart || !candle) return;
    if (!vpRef.current) { vpRef.current = new ShapesPrimitive('bottom'); candle.attachPrimitive(vpRef.current); }
    const prim = vpRef.current;
    const inst = studies.find(x => x.id === 'vp' && !x.hidden);
    if (!inst || !view.length) { prim.set([]); return; }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const redraw = () => {
      const r = chart.timeScale().getVisibleLogicalRange();
      if (!r) return;
      const from = Math.max(0, Math.floor(r.from)), to = Math.min(view.length - 1, Math.ceil(r.to));
      const out = computeInst(inst, view.slice(from, to + 1));
      prim.set(out?.profile ? [{ kind: 'profile', bins: out.profile, poc: out.poc ?? null, up: 'rgba(61,220,151,0.22)', down: 'rgba(240,86,106,0.22)', pocColor: pal.vars['--accent'] }] : []);
    };
    const onRange = () => { if (timer) clearTimeout(timer); timer = setTimeout(redraw, 60); };
    redraw();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    return () => { chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange); if (timer) clearTimeout(timer); };
  }, [studies, view, pal, chartGen]);

  // Drawings → layer.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.drawings = drawHidden ? [] : drawings;
    layer.selected = selected;
    layer.theme = { bg: pal.chart.bg, text: pal.vars['--text'], muted: pal.vars['--muted'] };
    layer.update();
  }, [drawings, selected, drawHidden, pal, chartGen]);

  // Clicks on the chart: drawing tools and alerts.
  const addAlert = useCallback((pr: number, now: number) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: [...a.alerts, { id: rid(), s: sym, price: pr, dir: pr >= now ? 'above' : 'below', email: '', createdAt: new Date().toISOString() }] })); return; }
    fetch('/api/admin/chart/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s: sym, price: pr, now }) })
      .then(r => r.json()).then(j => { if (j.alerts) setAlerts(j); else window.alert(j.error ?? 'Could not save the alert'); }).catch(() => {});
  }, [sym, fixture]);

  // Pointer interaction on the price pane: placing tools, selecting, dragging. Runs in the capture
  // phase so a drag on a drawing never also pans the chart.
  const toolRef = useRef<Tool>('none');
  const placed = useRef<DrawPoint[]>([]);
  useEffect(() => { toolRef.current = tool; placed.current = []; setPlacing(0); if (layerRef.current) { layerRef.current.preview = null; layerRef.current.update(); } }, [tool]);
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const busy = tool !== 'none';
    chart.applyOptions({ handleScroll: !busy, handleScale: !busy });
  }, [tool]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    let drag: { id: string; handle: number; start: DrawPoint; orig: DrawPoint[]; moved: boolean } | null = null;
    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const chart = chartRef.current;
      const x = e.clientX - r.left, y = e.clientY - r.top;
      if (!chart) return null;
      const paneH = chart.panes()[0]?.getHeight() ?? r.height;
      const inPane = x >= 0 && x <= chart.timeScale().width() && y >= 0 && y <= paneH;
      return { x, y, inPane };
    };
    const ptAt = (x: number, y: number) => layerRef.current?.point(x, y, magnet, t => ohlcRef.current.get(t) ?? null) ?? null;

    const finish = (kind: DrawKind, pts: DrawPoint[]) => {
      let final = pts;
      if (kind === 'long' || kind === 'short') final = [pts[0], pts[1], { t: pts[1].t, p: Math.round(defaultTarget(pts[0].p, pts[1].p) * 100) / 100 }];
      const d: Drawing = { id: rid(), kind, pts: final, color: kind === 'long' || kind === 'short' ? '#94a3b8' : kind === 'h' ? '#facc15' : '#38bdf8' };
      if (kind === 'text') {
        const txt = window.prompt('Note text', '');
        if (!txt) return;
        d.text = txt.slice(0, 200);
      }
      commit([...drawingsRef.current, d]);
      setSelected(d.id);
      setTool('none');
    };

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const at = local(e);
      if (!at || !at.inPane) return;
      const t = toolRef.current;
      if (t !== 'none') {
        e.stopPropagation(); e.preventDefault();
        const pt = ptAt(at.x, at.y);
        if (!pt) return;
        if (t === 'alert') {
          const now = barsRef.current[barsRef.current.length - 1]?.c;
          setTool('none');
          if (!now || !window.confirm(`Email me when ${sym} trades ${pt.p >= now ? 'up to' : 'down to'} ${pt.p}?\n\nChecked every 5 minutes, 9:30–4:00 ET.`)) return;
          addAlert(pt.p, now);
          return;
        }
        placed.current = [...placed.current, pt];
        setPlacing(placed.current.length);
        if (placed.current.length >= TOOL_POINTS[t]) { const pts = placed.current; placed.current = []; setPlacing(0); finish(t, pts); }
        return;
      }
      const hit = layerRef.current?.find(at.x, at.y);
      if (!hit) { if (selected) setSelected(null); return; }
      e.stopPropagation(); e.preventDefault();
      setSelected(hit.id);
      const d = drawingsRef.current.find(x => x.id === hit.id);
      const start = ptAt(at.x, at.y);
      if (!d || !start) return;
      drag = { id: d.id, handle: hit.handle, start, orig: d.pts.map(p => ({ ...p })), moved: false };
      chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
      el.setPointerCapture?.(e.pointerId);
    };

    const onMove = (e: PointerEvent) => {
      const at = local(e);
      const layer = layerRef.current;
      if (!at || !layer) return;
      const t = toolRef.current;
      if (t !== 'none' && t !== 'alert') {
        layer.preview = { kind: t, pts: placed.current, cursor: at.inPane ? ptAt(at.x, at.y) : null, color: t === 'h' ? '#facc15' : '#38bdf8' };
        layer.update();
        return;
      }
      if (drag) {
        const cur = ptAt(at.x, at.y);
        if (!cur) return;
        drag.moved = true;
        const map = layer.map;
        const d = drawingsRef.current.find(x => x.id === drag!.id);
        if (!d) return;
        let pts: DrawPoint[];
        if (drag.handle === -1) {
          const dl = Math.round(map.toLogical(cur.t) - map.toLogical(drag.start.t)), dp = cur.p - drag.start.p;
          pts = drag.orig.map(p => ({
            t: d.kind === 'h' ? p.t : map.toTime(map.toLogical(p.t) + dl),
            p: d.kind === 'v' ? p.p : Math.round((p.p + dp) * 10000) / 10000,
          }));
        } else {
          pts = drag.orig.map(p => ({ ...p }));
          if ((d.kind === 'long' || d.kind === 'short') && drag.handle === 2) pts[2] = { t: pts[1].t, p: cur.p };
          else if ((d.kind === 'long' || d.kind === 'short') && drag.handle === 1) { pts[1] = cur; pts[2] = { ...pts[2], t: cur.t }; }
          else pts[drag.handle] = cur;
        }
        layer.drawings = layer.drawings.map(x => (x.id === d.id ? { ...x, pts } : x));
        layer.update();
        return;
      }
      if (!at.inPane) { if (layer.hover) { layer.hover = null; layer.update(); } el.style.cursor = ''; return; }
      const hit = layer.find(at.x, at.y);
      const id = hit?.id ?? null;
      if (id !== layer.hover) { layer.hover = id; layer.update(); }
      el.style.cursor = hit ? (hit.handle >= 0 ? 'grab' : 'move') : '';
    };

    const onUp = () => {
      if (!drag) return;
      const moved = drag.moved, id = drag.id;
      drag = null;
      chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      if (!moved) return;
      const d = layerRef.current?.drawings.find(x => x.id === id);
      if (d) commit(drawingsRef.current.map(x => (x.id === id ? d : x)));
    };

    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => { el.removeEventListener('pointerdown', onDown, true); el.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
  }, [magnet, sym, selected, commit, addAlert]);

  const go = useCallback((s: string) => {
    const v = s.trim().toUpperCase();
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(v)) return;
    setSym(v); setQuery(''); setSearchOpen(false); setDrawer(false); setTool('none');
  }, []);
  const delAlert = (id: string) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: a.alerts.filter(x => x.id !== id) })); return; }
    fetch(`/api/admin/chart/alerts?id=${id}`, { method: 'DELETE' }).then(r => r.json()).then(j => j.alerts && setAlerts(j)).catch(() => {});
  };

  // Keyboard: type a ticker anywhere; 1-6 timeframes; Esc cancels.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.key === 'Delete' || e.key === 'Backspace') && selected) { e.preventDefault(); commit(drawingsRef.current.filter(d => d.id !== selected)); setSelected(null); return; }
      if (e.key === 'Escape') { setTool('none'); setSelected(null); setMenu(null); setLayersOpen(false); setSearchOpen(false); setDrawer(false); return; }
      if (drawer) return;
      if (/^[1-6]$/.test(e.key)) { setTf(TFS[Number(e.key) - 1]); return; }
      if (/^[a-zA-Z]$/.test(e.key)) { setQuery(e.key.toUpperCase()); setSearchOpen(true); setTimeout(() => searchRef.current?.focus(), 0); e.preventDefault(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer, selected, undo, redo, commit]);

  const screenshot = () => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.takeScreenshot().toBlob(b => {
      if (!b) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(b);
      a.download = `${sym}-${tf}-${etClock(Date.now()).date}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
  };
  const pickRange = (r: (typeof RANGES)[number]) => {
    rangeRef.current = r;
    fitNext.current = true;
    if (r.tf !== tf) setTf(r.tf); else setRangeTick(x => x + 1);
  };

  const selDrawing = selected ? drawings.find(d => d.id === selected) ?? null : null;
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

        {/* Chart type, compare, indicators, screenshot */}
        <div className="relative flex items-center gap-0.5">
          <HeadBtn active={menu === 'type'} onClick={() => setMenu(m => (m === 'type' ? null : 'type'))} label={`Chart type: ${CHART_TYPES.find(x => x[0] === chartType)?.[1]}`}><IconCandles /></HeadBtn>
          <HeadBtn active={menu === 'compare' || compares.length > 0} onClick={() => setMenu(m => (m === 'compare' ? null : 'compare'))} label="Compare tickers"><IconCompare /></HeadBtn>
          {menu && <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />}
          {menu === 'type' && (
            <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[200px] rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] p-1.5">
              {CHART_TYPES.map(([k, label]) => (
                <button key={k} onClick={() => { setChartType(k); setMenu(null); }}
                  className={`w-full text-left px-3 py-1.5 rounded-lg text-[13px] ${chartType === k ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'hover:bg-[var(--raise)]'}`}>{label}</button>
              ))}
            </div>
          )}
          {menu === 'compare' && (
            <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[260px] rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] p-3">
              <form onSubmit={e => { e.preventDefault(); const v = compareInput.trim().toUpperCase(); if (/^[A-Z][A-Z0-9.\-]{0,9}$/.test(v) && v !== sym && !compares.includes(v) && compares.length < 4) setCompares(c => [...c, v]); setCompareInput(''); }}>
                <input autoFocus value={compareInput} onKeyDown={e => { if (e.key === 'Escape') setMenu(null); }} onChange={e => setCompareInput(e.target.value.toUpperCase())} placeholder="Add a ticker, e.g. QQQ"
                  className="w-full h-8 rounded-lg bg-[var(--raise)] px-3 text-[13px] font-medium outline-none placeholder:text-[var(--faint)] placeholder:font-normal" />
              </form>
              <p className="mt-2 text-[11px] text-[var(--muted)]">Shown as % change from the left edge. Up to 4.</p>
              {compares.map((cs, i) => (
                <div key={cs} className="flex items-center gap-2 mt-1.5 text-[13px]">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ background: COMPARE_COLORS[i % COMPARE_COLORS.length] }} />
                  <span className="font-medium">{cs}</span>
                  <button onClick={() => setCompares(c => c.filter(x => x !== cs))} className="ml-auto w-6 h-6 grid place-items-center rounded-md text-[var(--faint)] hover:text-[var(--down)] hover:bg-[var(--raise)]"><IconX /></button>
                </div>
              ))}
            </div>
          )}
          <span className="w-px h-5 bg-[var(--line)] mx-1" />
          <button onClick={() => setLayersOpen(true)} title="Indicators" className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium transition-colors ${layersOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}><IconLayers /> Indicators</button>
        </div>

        <div className="ml-auto flex items-center gap-1">
          <HeadBtn onClick={screenshot} label="Download a picture of the chart"><IconCamera /></HeadBtn>
          <button onClick={() => setDrawer(true)} className="flex items-center gap-2 h-8 px-3 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] text-[12px] font-semibold hover:brightness-110 transition">
            <IconGrid /> Cards
          </button>
          <HeadBtn active={panelOpen} onClick={() => setPanelOpen(o => !o)} label="CTT panel"><IconPanel /></HeadBtn>
          <HeadBtn onClick={toggleTheme} label={theme === 'light' ? 'Dark mode' : 'Light mode'}>{theme === 'light' ? <IconMoon /> : <IconSun />}</HeadBtn>
        </div>

      </header>

      {/* ---------------- workspace ---------------- */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row">
        <main className="relative flex-1 min-w-0 min-h-[60vh] md:min-h-0 flex">
          {/* Tool rail */}
          <nav className="shrink-0 w-11 flex flex-col items-center gap-0.5 py-2 border-r border-[var(--line)] bg-[var(--panel)] overflow-y-auto">
            {TOOLS.map((group, gi) => (
              <React.Fragment key={gi}>
                {gi > 0 && <span className="w-5 h-px bg-[var(--line)] my-1.5" />}
                {group.map(t => (
                  <RailBtn key={t.id} active={tool === t.id} label={t.label} onClick={() => setTool(tool === t.id && t.id !== 'none' ? 'none' : t.id)}>{t.icon}</RailBtn>
                ))}
              </React.Fragment>
            ))}
            <span className="w-5 h-px bg-[var(--line)] my-1.5" />
            <RailBtn active={magnet} label={`Magnet: snap to open / high / low / close (${magnet ? 'on' : 'off'})`} onClick={() => setMagnet(m => !m)}><IconMagnet /></RailBtn>
            <RailBtn label="Undo  ·  ⌘Z" onClick={undo}><IconUndo /></RailBtn>
            <RailBtn label="Redo  ·  ⇧⌘Z" onClick={redo}><IconRedo /></RailBtn>
            <RailBtn active={drawHidden} label={drawHidden ? 'Show drawings' : 'Hide drawings'} onClick={() => setDrawHidden(h => !h)}><IconEye /></RailBtn>
            <RailBtn label="Delete every drawing on this ticker" onClick={() => drawings.length && window.confirm(`Delete all ${drawings.length} drawings on ${sym}?`) && (commit([]), setSelected(null))}><IconTrash /></RailBtn>
          </nav>

          <div className="relative flex-1 min-w-0">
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
            {compares.length > 0 && (
              <div className="flex items-center gap-3">
                {compares.map((cs, i) => (
                  <span key={cs} className="group pointer-events-auto flex items-center gap-1" style={{ color: COMPARE_COLORS[i % COMPARE_COLORS.length] }}>
                    {cs}
                    <button onClick={() => setCompares(c => c.filter(x => x !== cs))} aria-label={`Remove ${cs}`} className="hidden group-hover:grid w-4 h-4 place-items-center rounded text-[var(--muted)] hover:bg-[var(--raise)]"><IconX /></button>
                  </span>
                ))}
              </div>
            )}
            {toggles.clouds && <div className="text-[var(--faint)]">EMA Clouds 8/9 · 5/12 · 34/50</div>}
            {studyOut.map(({ st, out }) => {
              const idx = hover.bar ? view.findIndex(b => toChartTime(b.t, isDaily) === hover.bar!.t) : view.length - 1;
              return (
                <div key={st.uid} className="group pointer-events-auto flex items-center gap-2 h-[20px] w-fit pr-1 rounded hover:bg-[var(--panel)]/80">
                  <span className={st.hidden ? 'text-[var(--faint)] line-through' : 'text-[var(--muted)]'}>{instLabel(st)}</span>
                  {lastValues(st, out, idx).map((v, i) => <span key={i} style={{ color: v.color }}>{fmt(v.v)}</span>)}
                  <span className="hidden group-hover:flex items-center gap-0.5 ml-1">
                    <LegendBtn label={st.hidden ? 'Show' : 'Hide'} onClick={() => setStudies(x => x.map(y => (y.uid === st.uid ? { ...y, hidden: !y.hidden } : y)))}><IconEye /></LegendBtn>
                    <LegendBtn label="Settings" onClick={() => setEditing(st.uid)}><IconGear /></LegendBtn>
                    <LegendBtn label="Remove" onClick={() => setStudies(x => x.filter(y => y.uid !== st.uid))}><IconX /></LegendBtn>
                  </span>
                </div>
              );
            })}
            {hover.marks.map((m, i) => (
              <div key={i} className="mt-1 max-w-[420px] whitespace-normal rounded-md px-2 py-1 bg-[var(--panel)]/90 border border-[var(--line)] text-[var(--text)]">{m}</div>
            ))}
          </div>

          {/* Tool hint */}
          {tool !== 'none' && (
            <div className="absolute left-1/2 -translate-x-1/2 top-3 z-20 flex items-center gap-3 rounded-full pl-4 pr-1.5 py-1.5 bg-[var(--panel)] border border-[var(--line2)] shadow-lg text-[12px]">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--warn)]" />
              <span>
                <b className="font-semibold">{TOOL_LABEL[tool]}</b>
                <span className="text-[var(--muted)]"> · {tool === 'alert' ? 'click the price to be alerted at' : TOOL_POINTS[tool as DrawKind] === 1 ? 'click to place' : `click point ${placing + 1} of ${TOOL_POINTS[tool as DrawKind]}`}</span>
              </span>
              <button onClick={() => setTool('none')} className="rounded-full px-2.5 py-1 text-[11px] text-[var(--muted)] hover:bg-[var(--raise)]">Esc</button>
            </div>
          )}

          {/* Selected drawing */}
          {selDrawing && tool === 'none' && (
            <div className="absolute left-1/2 -translate-x-1/2 top-3 z-20 flex items-center gap-1 rounded-full pl-3 pr-1 py-1 bg-[var(--panel)] border border-[var(--line2)] shadow-lg text-[12px]">
              <span className="font-semibold mr-1.5">{DRAW_NAME[selDrawing.kind]}</span>
              {SWATCHES.map(c => (
                <button key={c} onClick={() => commit(drawings.map(d => (d.id === selDrawing.id ? { ...d, color: c } : d)))} aria-label={`Colour ${c}`}
                  className={`w-5 h-5 rounded-full border ${selDrawing.color === c ? 'border-[var(--text)]' : 'border-transparent'}`}>
                  <span className="block w-3 h-3 m-auto rounded-full" style={{ background: c }} />
                </button>
              ))}
              {selDrawing.kind === 'text' && (
                <button onClick={() => { const t = window.prompt('Note text', selDrawing.text ?? ''); if (t) commit(drawings.map(d => (d.id === selDrawing.id ? { ...d, text: t.slice(0, 200) } : d))); }}
                  className="ml-1 px-2.5 h-7 rounded-full text-[var(--muted)] hover:bg-[var(--raise)]">Edit text</button>
              )}
              <button onClick={() => { commit(drawings.filter(d => d.id !== selDrawing.id)); setSelected(null); }} title="Delete  ·  ⌫"
                className="ml-1 w-7 h-7 grid place-items-center rounded-full text-[var(--muted)] hover:text-[var(--down)] hover:bg-[var(--raise)]"><IconTrash /></button>
            </div>
          )}

          <div ref={boxRef} className={`absolute inset-0 ${tool !== 'none' ? 'cursor-crosshair' : ''}`} />
          {err && <div className="absolute inset-x-0 top-1/3 z-10 text-center text-[13px] text-[var(--down)]">{err}</div>}
          {!err && !bars.length && <div className="absolute inset-x-0 top-1/3 z-10 text-center text-[13px] text-[var(--muted)]">Loading {sym}…</div>}
          </div>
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
              {drawings.length === 0 ? <p className="text-[var(--muted)]">None. Pick a tool on the left rail, then click the chart.</p> : (
                <>
                  {drawings.map(d => (
                    <Row key={d.id} onDelete={() => commit(drawings.filter(x => x.id !== d.id))}>
                      <span className="w-2.5 h-2.5 rounded-sm" style={{ background: d.color }} />
                      <button onClick={() => setSelected(d.id)} className={`tabular-nums text-left ${selected === d.id ? 'text-[var(--accent)]' : ''}`}>
                        {DRAW_NAME[d.kind]} {d.kind === 'text' ? `“${d.text}”` : d.pts.length > 1 && d.kind !== 'long' && d.kind !== 'short' ? `${fmt(d.pts[0].p)} → ${fmt(d.pts[1].p)}` : fmt(d.pts[0].p)}
                      </button>
                    </Row>
                  ))}
                  <button onClick={() => window.confirm(`Delete all ${drawings.length} drawings on ${sym}?`) && commit([])} className="mt-1.5 text-[var(--faint)] hover:text-[var(--down)]">Clear all</button>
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
        {ctx?.rsAsOf && <span className="hidden lg:inline">RS as of {ctx.rsAsOf}</span>}
        <span className="flex items-center gap-0.5 ml-2">
          {RANGES.map(r => (
            <button key={r.label} onClick={() => pickRange(r)} className="px-1.5 h-5 rounded text-[11px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]">{r.label}</button>
          ))}
        </span>
        <span className="ml-auto hidden xl:inline text-[var(--faint)]">Type a ticker · 1–6 timeframes · ⌘Z undo · Esc cancels</span>
        <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="text-[10px] text-[var(--faint)] hover:text-[var(--muted)] ml-3 xl:ml-3">Chart engine by TradingView</a>
        <span className="flex items-center gap-0.5 ml-auto xl:ml-3">
          {!isDaily && <FootBtn on={ext} onClick={() => setExt(e => !e)} label="Pre- and post-market bars">Ext hours</FootBtn>}
          <FootBtn on={autoScale} onClick={() => setAutoScale(a => !a)} label="Fit the price scale to the bars in view">Auto</FootBtn>
          <FootBtn on={scaleMode === 'log'} onClick={() => setScaleMode(m => (m === 'log' ? 'normal' : 'log'))} label="Logarithmic price scale">Log</FootBtn>
          <FootBtn on={scaleMode === 'pct' || compares.length > 0} onClick={() => setScaleMode(m => (m === 'pct' ? 'normal' : 'pct'))} label="Percent scale (always on while comparing)">%</FootBtn>
        </span>
      </footer>

      {layersOpen && (
        <IndicatorDialog
          onClose={() => setLayersOpen(false)}
          onAdd={def => { setStudies(st => [...st, newInst(def)]); setLayersOpen(false); }}
          ctt={LAYERS.map(([k, name, desc]) => ({ key: k, name, desc, on: toggles[k] }))}
          onToggleCtt={k => setToggles(t => ({ ...t, [k]: !t[k as keyof Toggles] }))}
        />
      )}
      {editing && studies.find(x => x.uid === editing) && (
        <SettingsDialog inst={studies.find(x => x.uid === editing)!} onClose={() => setEditing(null)}
          onSave={inputs => { setStudies(st => st.map(x => (x.uid === editing ? { ...x, inputs } : x))); setEditing(null); }} />
      )}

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

function FootBtn({ children, onClick, on, label }: { children: React.ReactNode; onClick: () => void; on: boolean; label: string }) {
  return <button onClick={onClick} title={label} aria-pressed={on} className={`px-1.5 h-5 rounded text-[11px] ${on ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>{children}</button>;
}

function LegendBtn({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return <button onClick={onClick} title={label} aria-label={label} className="w-5 h-5 grid place-items-center rounded text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]">{children}</button>;
}

function RailBtn({ children, onClick, active, label }: { children: React.ReactNode; onClick: () => void; active?: boolean; label: string }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} aria-pressed={active}
      className={`w-8 h-8 shrink-0 grid place-items-center rounded-lg transition-colors ${active ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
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
