'use client';

/* components/chart/ChartPane.tsx — ONE chart in the CTT chart workspace (/admin/chart).
 *
 * Split out of CttChart.tsx (1 Dec 2026) for the multi-chart workspace. A pane owns its ticker and
 * timeframe, its bars (load, poll, scroll-back), compared tickers' bars, the CTT overlays and library
 * studies, its drawings (load / save per ticker, its own undo / redo) and all pointer interaction.
 * Everything the user sets once for the whole workspace (layers, studies, chart type, scale, tool,
 * theme, alerts, the brief) comes in as props.
 *
 * Cost (Webull's 60-a-minute limit is shared with /api/macro):
 *   - the ACTIVE pane polls bars at the old cadence (15 s intraday / 60 s daily in market hours);
 *     inactive panes poll every 60 s (5 min outside market hours);
 *   - only the active pane fetches /api/admin/chart/context (the CTT panel shows the active pane);
 *   - identical GETs that are in flight at the same moment are shared through the bus (the daily bars
 *     several panes need, the drawings of a ticker shown in several panes).
 *
 * Dev only: with `fixture` every pane draws sample data and makes no network calls.
 *
 * The lightweight-charts attribution logo is off in every pane; the licence link is the status bar's
 * "Chart engine by TradingView" link (see CttChart.tsx). Do not remove that link while the logo is off.
 */

import { subscribeData } from '@/lib/cardsBus';
import { getPl, subscribeBroker, subscribePl, type BrokerState } from '@/lib/chart/brokerBus';
import { adrPct } from '@/lib/chart/adr';
import { vpci as runVpci, VPCI_TONE_COLOR, type VpciResult } from '@/lib/chart/vpci';
import VpciSettings, { useVpciOpts } from './VpciSettings';
import InfoDot from '@/components/InfoDot';
import { bdrd as runBdrd, type BdrdResult, type BdrdClusterRow } from '@/lib/chart/bdrd';
import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  createChart, createSeriesMarkers, createTextWatermark, CandlestickSeries, BarSeries, AreaSeries, BaselineSeries, HistogramSeries, LineSeries, CrosshairMode, LineStyle, PriceScaleMode, TrackingModeExitMode,
  type IChartApi, type ISeriesApi, type IPriceLine, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp,
  type MouseEventParams, type SeriesType, type ITextWatermarkPluginApi,
} from 'lightweight-charts';
import { poll, pollMs } from '@/lib/poll';
import {
  etClock, emaClouds, orLevels, levelLines, rmvSeries, rmeSeries, rmveRegime,
  type Bar, type ExactLevels, type OrMark, type RmveBar, type OrResult,
} from '@/lib/chart/indicators';
import { briefLevels, type BriefLevel } from '@/lib/chart/briefLevels';
import { computeStageDetail } from '@/lib/indicators/stage';
import { cleanDrawings, TOOL_POINTS, defaultTarget, type Drawing, type DrawKind, type DrawPoint, type AlertStore } from '@/lib/chart/drawings';
import { DrawLayer } from './drawLayer';
import { steadyAxis } from '@/lib/chart/steadyAxis';
import { Flip310Tag } from './Flip310Tag';
import { markCharted, noteTurns, turnsNow } from '@/lib/chart/turnWatch';
import { drawStudy, computeInst, instLabel, lastValues, type StudyInst } from './studiesUi';
import { restyle, type Looks } from '@/lib/chart/look';
import { fixtureDaily, fixtureIntraday, FIXTURE_CONTEXT, fixtureBrief } from '@/lib/chart/fixture';
import { RESAMPLED, resampleIntraday, bucketStart, clockText, secondsLeft } from '@/lib/chart/resample';
import { isChop, vwapChop, VWAP_CHOP_AT, HOLD_BARS } from '@/lib/chart/vwapChop';
import { noteChop } from '@/lib/chart/chopFeed';
import { flow as flowRead, nearZones } from '@/lib/chart/flow';
import { getMarketDay, inRth, rthClose } from '@/lib/marketCalendar';
import { subscribeTick, type Tick } from '@/lib/chart/liveTicks';
import { joinLive, noteLive, type LiveTail } from '@/lib/chart/liveTail';
import { isMarketSym, marketCells, mkmCell } from '@/lib/chart/vpciMarket';
import { EM_SYMS, expectedMove } from '@/lib/chart/expectedMove';
import ControlTag from './ControlTag';
import { subscribeGex, type Gex } from '@/lib/chart/gexFeed';
import { levelName, zoneName } from '@/lib/chart/tagRows';
import { wallWay } from '@/lib/chart/gex';
import BookLines, { BOOK_COL } from './BookLines';
import { closeBreakMarks, type CloseBreakMark } from '@/lib/chart/closeBreak';
import { orbDays } from '@/lib/chart/orb';
import { dayRange, RANGE_SYM } from '@/lib/chart/dayRange';
import { noPlan, planText, setDeskPlan, subscribePlans, type DeskPlan } from '@/lib/chart/deskPlan';
import { useMkm } from './useMkm';
import { bdrdLevels, bdrdZones, tfsAt } from '@/lib/chart/bdrdZones';
import { CountdownLabel, ShapesPrimitive, type Shape } from './primitives';
import EarningsMarks from './EarningsMarks';
import { smartStops } from '@/lib/chart/smartStop';
import { typedFor, type TypedStop } from '@/lib/chart/tradeType';
import { getTrails, serverTrails, subscribeTrails } from '@/lib/chart/trailer';

/* ---- shared definitions (the workspace imports these) ---------------------------------------- */

/* The owner's timeframes (30 Nov 2026). 3m / 45m / 65m are built server-side from smaller bars,
   anchored at 9:30 ET (lib/chart/resample). */
export type Tf = '1m' | '3m' | '5m' | '15m' | '45m' | '65m' | 'D' | 'W';
export const TFS: Tf[] = ['1m', '3m', '5m', '15m', '45m', '65m', 'D', 'W'];   // 1m back 11 Dec 2026 (owner: "add 1 minute chart")
const CLOSE_SYM = /^SOX[LS]$/;   // the 1:55 break was tested on SOXL / SOXS only
export const TF_MIN: Record<Tf, number> = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '45m': 45, '65m': 65, D: 0, W: 0 };
/** A stored timeframe the chart no longer offers → the nearest one it does. */
export const tfOf = (t: unknown): Tf | null => (TFS.includes(t as Tf) ? (t as Tf) : t === '1h' ? '65m' : null);
/** Sample bars for a timeframe (dev fixture mode), resampled the same way the server does. */
export const fixtureBars = (s: string, t: Tf): Bar[] =>
  t === 'D' || t === 'W' ? fixtureDaily(s) : RESAMPLED[t] ? resampleIntraday(fixtureIntraday(s, parseInt(RESAMPLED[t].base, 10)), RESAMPLED[t].n) : fixtureIntraday(s, TF_MIN[t]);
/** An rgba colour with its alpha scaled (lines lighter than their names; owner, 1 Dec 2026). */
/** A #rrggbb colour at opacity `a` (fade only takes rgba). */
const tint = (hex: string, a: number) => `${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`;
const fade = (c: string, k: number) => c.replace(/rgba\(([^)]+),\s*([\d.]+)\)/, (_, rgb, al) => `rgba(${rgb},${Math.round(Number(al) * k * 100) / 100})`);
/** Every level line is drawn in the ATR line's small dash (owner, 1 Dec 2026). */
const SMALL_DASH = [2, 3];
const LINE_FADE = 0.65;
/** Crypto symbols (Coinbase feed, lib/chart/feed isCrypto). */
const CRYPTO = /^(BTC|ETH|SOL|XRP|DOGE|LTC|AVAX|LINK|ADA)USD$/;
const PHONE_SUB_PANE = 35;   // px: each pane under the price on the phone (fixSubPanes)
const PANE_SIZES_KEY = 'ctt_chart_pane_sizes_v2';   // v1 also saved on plain clicks: dropped
function readPaneSizes(): Record<string, number[]> {
  try { const v = JSON.parse(localStorage.getItem(PANE_SIZES_KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}
export const intraday = (tf: Tf) => tf !== 'D' && tf !== 'W';

export type ChartType = 'candles' | 'hollow' | 'ha' | 'bars' | 'line' | 'area' | 'baseline';
export const CHART_TYPES: [ChartType, string][] = [['candles', 'Candles'], ['hollow', 'Hollow candles'], ['ha', 'Heikin Ashi'], ['bars', 'Bars'], ['line', 'Line'], ['area', 'Area'], ['baseline', 'Baseline']];
export type ScaleMode = 'normal' | 'log' | 'pct';
/* Date ranges: the timeframe each one picks and how much it shows. */
export const RANGES: { label: string; tf: Tf; span: number | 'ytd' | 'all' }[] = [
  { label: '1D', tf: '3m', span: 1 }, { label: '5D', tf: '5m', span: 5 }, { label: '1M', tf: '65m', span: 22 },
  { label: '3M', tf: 'D', span: 63 }, { label: '6M', tf: 'D', span: 126 }, { label: 'YTD', tf: 'D', span: 'ytd' },
  { label: '1Y', tf: 'D', span: 252 }, { label: '5Y', tf: 'W', span: 260 }, { label: 'All', tf: 'W', span: 'all' },
];
export type Range = (typeof RANGES)[number];
export const COMPARE_COLORS = ['#f5b94a', '#38bdf8', '#e879f9', '#a3e635'];

export type Toggles = { clouds: boolean; or: boolean; rmve: boolean; rmv: boolean; brief: boolean; vol: boolean; bdrd: boolean; vpci: boolean; gaps: boolean; bounce: boolean; closeBreak: boolean; book: boolean; gex: boolean; orb: boolean; range: boolean };
/** Height of the desktop VPCI row under the chart (px). */
const VPCI_STRIP_H = 38;
export const DEFAULT_TOGGLES: Toggles = { clouds: true, or: true, rmve: true, rmv: false, brief: true, vol: true, bdrd: true, vpci: true, gaps: true, bounce: true, closeBreak: true, book: true, gex: true, orb: true, range: true };

/* 'stop': ⇧X, the next click sets a paper stop order's price (owner, 1 Dec 2026). */
export type Tool = 'none' | 'alert' | 'stop' | DrawKind;

export const PALETTE = {
  dark: {
    vars: {
      '--bg': '#070b14', '--panel': '#0a101c', '--raise': '#111a2b', '--line': 'rgba(255,255,255,0.06)', '--line2': 'rgba(255,255,255,0.10)',
      '--text': '#e7eaf3', '--muted': '#8a94a8', '--faint': '#566074', '--accent': '#8b7cf6', '--accent-soft': 'rgba(139,124,246,0.14)',
      '--up': '#3ddc97', '--down': '#f0566a', '--warn': '#f5b94a', '--turn': '#4da3ff', '--brief': '#b4a7ff',
    },
    chart: { bg: '#0a0f1a', text: '#7f8aa0', grid: 'rgba(148,163,184,0.022)', border: 'rgba(255,255,255,0.06)', up: '#3ddc97', down: '#f0566a', cross: 'rgba(160,150,255,0.45)', crossLabel: '#1b2236', ext: 'rgba(148,163,184,0.02)', level: 'rgba(226,232,240,0.55)', volUp: 'rgba(77,141,255,0.30)', volDn: 'rgba(138,148,168,0.26)', candleUp: '#2f66c8', candleDown: '#7c879b' },
  },
  light: {
    vars: {
      '--bg': '#f6f7fb', '--panel': '#ffffff', '--raise': '#eef0f6', '--line': 'rgba(15,23,42,0.08)', '--line2': 'rgba(15,23,42,0.14)',
      '--text': '#111827', '--muted': '#5b6577', '--faint': '#98a1b1', '--accent': '#6355f5', '--accent-soft': 'rgba(99,85,245,0.10)',
      '--up': '#0e9f6e', '--down': '#e0455a', '--warn': '#c98a12', '--turn': '#1f6fd6', '--brief': '#6d5ce8',
    },
    chart: { bg: '#ffffff', text: '#5b6577', grid: 'rgba(15,23,42,0.05)', border: 'rgba(15,23,42,0.08)', up: '#0e9f6e', down: '#e0455a', cross: 'rgba(99,85,245,0.4)', crossLabel: '#4f46e5', ext: 'rgba(15,23,42,0.02)', level: 'rgba(30,41,59,0.5)', volUp: 'rgba(37,99,235,0.24)', volDn: 'rgba(100,116,139,0.22)', candleUp: '#2563eb', candleDown: '#94a3b8' },
  },
} as const;
export type Pal = (typeof PALETTE)[keyof typeof PALETTE];

export interface CtxResp { hits: { src: string; label: string; tier: string | null; checks: [string, boolean | null][]; reds: string[]; rs: number | null; stage: string | null }[]; catalyst?: { text: string; url: string | null; grade: string | null; from: string; summary?: string | null } | null; rs: number | null; rsAsOf: string | null; rsReason: string | null }
interface BarsResp { bars: number[][]; source: string; delayed: boolean; exact: ExactLevels | null }

export const fmt = (v: number | null | undefined) => (v == null ? '—' : v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(4));
export const fmtVol = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(1)}K` : String(Math.round(v)));
export const rid = () => Math.random().toString(36).slice(2, 12);

/* Price-axis level labels, quiet (owner, 1 Dec 2026: "a lot to look at"): a faint box in the
   level's colour with the text in that colour at full strength, instead of a solid block. */
const rgbOf = (c: string): [number, number, number] | null => {
  const m = c.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/);
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3])];
  const h = c.match(/^#([0-9a-f]{6})/i);
  return h ? [parseInt(h[1].slice(0, 2), 16), parseInt(h[1].slice(2, 4), 16), parseInt(h[1].slice(4, 6), 16)] : null;
};
/* The library drops alpha from label boxes ("no alpha" in its contrast-colour code), so the faint
   box is pre-mixed with the chart background into a solid colour. */
export const quietLabel = (c: string, bg: string) => {
  const r = rgbOf(c), b = rgbOf(bg);
  if (!r || !b) return {};
  const a = 0.2, mix = (i: number) => Math.round(b[i] * (1 - a) + r[i] * a);
  return { axisLabelColor: `rgb(${mix(0)},${mix(1)},${mix(2)})`, axisLabelTextColor: `rgb(${r[0]},${r[1]},${r[2]})` };
};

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

/** Company names for the watermark, one request per symbol per page load. */
const NAME_CACHE = new Map<string, Promise<string | null>>();

/** Chart time: the New York wall clock, written as UTC seconds, so the axis reads ET. */
const toChartTime = (ms: number, daily: boolean): UTCTimestamp => {
  const { date, mins } = etClock(ms);
  const [y, m, d] = date.split('-').map(Number);
  return (Date.UTC(y, m - 1, d, daily ? 0 : Math.floor(mins / 60), daily ? 0 : mins % 60) / 1000) as UTCTimestamp;
};
/** A covered window paints rarely, and one paint takes only the newest price: a price from the next minute flushes the last one first,
 *  so no minute's candle is lost (30 Dec 2026). */
const sameMinute = (a: number, b: number) => Math.floor(a / 60_000) === Math.floor(b / 60_000);
const unpack = (rows: number[][]): Bar[] => rows.map(r => ({ t: r[0], o: r[1], h: r[2], l: r[3], c: r[4], v: r[5] }));

/* ---- icons (1.6px strokes, 16px) ------------------------------------------------------------ */

const I = ({ d, className = 'w-4 h-4' }: { d: React.ReactNode; className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
export const IconLine = () => <I d={<><path d="M3 12h18" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /></>} />;
export const IconTrend = () => <I d={<><path d="M4 19 20 5" /><circle cx="4" cy="19" r="1.8" fill="currentColor" /><circle cx="20" cy="5" r="1.8" fill="currentColor" /></>} />;
export const IconBell = () => <I d={<><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15z" /><path d="M10 20a2 2 0 0 0 4 0" /></>} />;
export const IconLayers = () => <I d={<><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></>} />;
export const IconGrid = () => <I d={<><rect x="3.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="3.5" width="7" height="7" rx="1.5" /><rect x="3.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="13.5" y="13.5" width="7" height="7" rx="1.5" /></>} />;
export const IconSearch = () => <I className="w-3.5 h-3.5" d={<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>} />;
export const IconPanel = () => <I d={<><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M15 4.5v15" /></>} />;
export const IconSun = () => <I d={<><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></>} />;
export const IconMoon = () => <I d={<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />} />;
export const IconCursor = () => <I d={<path d="M5 3.5 18.5 11l-6 1.6L9.6 18.5z" />} />;
export const IconRay = () => <I d={<><path d="M4 18 21 6" /><circle cx="4" cy="18" r="1.8" fill="currentColor" /><circle cx="11" cy="13" r="1.8" fill="currentColor" /></>} />;
export const IconHRay = () => <I d={<><path d="M5 12h16" /><circle cx="5" cy="12" r="1.8" fill="currentColor" /></>} />;
export const IconInfo = () => <I d={<><path d="M4 19 19 4" /><circle cx="4" cy="19" r="1.8" fill="currentColor" /><circle cx="19" cy="4" r="1.8" fill="currentColor" /><rect x="13" y="14" width="8" height="6" rx="1.5" /></>} />;
export const IconArrow = () => <I d={<path d="M4 20 13.5 8.5 11 6.5 20.5 4 19 13.5l-2.3-2.2z" />} />;
export const IconAvwap = () => <I d={<><path d="M3 17c4 0 4-5 8-5s5-5 10-6" /><circle cx="3.6" cy="17" r="1.8" fill="currentColor" /><path d="M9 5v3M9 16v4M16 9v2M16 18v3" strokeOpacity={0.6} /><rect x="7.2" y="8" width="3.6" height="8" strokeOpacity={0.6} /><rect x="14.2" y="11" width="3.6" height="7" strokeOpacity={0.6} /></>} />;
export const IconExt = () => <I d={<><path d="M2 19 22 5" /><circle cx="8" cy="15" r="1.8" fill="currentColor" /><circle cx="16" cy="9" r="1.8" fill="currentColor" /></>} />;
export const IconVLine = () => <I d={<><path d="M12 3v18" /><circle cx="12" cy="12" r="1.6" fill="currentColor" /></>} />;
export const IconChannel = () => <I d={<><path d="M3 15 15 5M9 19 21 9" /></>} />;
export const IconFib = () => <I d={<><path d="M3 5h18M3 10h18M3 14h18M3 19h18" strokeOpacity={0.9} /></>} />;
export const IconRect = () => <I d={<rect x="4" y="6" width="16" height="12" rx="1.5" />} />;
export const IconText = () => <I d={<><path d="M5 6V4.5h14V6M12 4.5v15M9 19.5h6" /></>} />;
export const IconMeasure = () => <I d={<><path d="M4 20V4M4 20h16" /><path d="M8 16l4-5 3 3 4-6" /></>} />;
export const IconLong = () => <I d={<><rect x="4" y="4" width="16" height="8" rx="1" /><rect x="4" y="12" width="16" height="6" rx="1" strokeOpacity={0.5} /><path d="M12 10V6m-2 2 2-2 2 2" /></>} />;
export const IconShort = () => <I d={<><rect x="4" y="6" width="16" height="6" rx="1" strokeOpacity={0.5} /><rect x="4" y="12" width="16" height="8" rx="1" /><path d="M12 14v4m-2-2 2 2 2-2" /></>} />;
export const IconMagnet = () => <I d={<><path d="M6 4v8a6 6 0 0 0 12 0V4" /><path d="M6 8h3M15 8h3" /></>} />;
export const IconUndo = () => <I d={<><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></>} />;
export const IconRedo = () => <I d={<><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></>} />;
export const IconEye = () => <I d={<><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.5" /></>} />;
export const IconTrash = () => <I d={<><path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13" /></>} />;
export const IconGear = () => <I className="w-3.5 h-3.5" d={<><circle cx="12" cy="12" r="3" /><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1" /></>} />;
export const IconCandles = () => <I d={<><path d="M8 3v4M8 17v4M16 5v3M16 15v4" /><rect x="5.5" y="7" width="5" height="10" rx="1" /><rect x="13.5" y="8" width="5" height="7" rx="1" /></>} />;
export const IconCompare = () => <I d={<><path d="M3 17l5-6 4 3 5-7 4 4" /><path d="M3 20l5-3 4 1 5-4 4 1" strokeOpacity={0.5} /></>} />;
export const IconCamera = () => <I d={<><path d="M4 8h3l2-2.5h6L17 8h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>} />;
export const IconX = () => <I className="w-3.5 h-3.5" d={<path d="M6 6l12 12M18 6 6 18" />} />;
export const IconLayout = () => <I d={<><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M12 4.5v15M12 12h8.5" /></>} />;

export const TOOLS: { id: Tool; label: string; key?: string; icon: React.ReactNode }[][] = [
  [{ id: 'none', label: 'Select / move', icon: <IconCursor /> }],
  // The owner's own eight, in their TradingView order (3 Dec 2026); the rest below.
  [
    { id: 'avwap', label: 'Anchored VWAP', icon: <IconAvwap /> }, { id: 'channel', label: 'Parallel channel (3 clicks)', icon: <IconChannel /> },
    { id: 'trend', label: 'Trend line', icon: <IconTrend /> }, { id: 'h', label: 'Horizontal line', icon: <IconLine /> },
    { id: 'info', label: 'Info line', icon: <IconInfo /> }, { id: 'arrow', label: 'Arrow', icon: <IconArrow /> },
    { id: 'rect', label: 'Rectangle', icon: <IconRect /> }, { id: 'hray', label: 'Horizontal ray', icon: <IconHRay /> },
  ],
  [
    { id: 'ray', label: 'Ray', icon: <IconRay /> }, { id: 'ext', label: 'Extended line', icon: <IconExt /> },
    { id: 'v', label: 'Vertical line', icon: <IconVLine /> }, { id: 'fib', label: 'Fib retracement', icon: <IconFib /> },
    { id: 'text', label: 'Text note', icon: <IconText /> }, { id: 'measure', label: 'Measure', icon: <IconMeasure /> },
  ],
  [{ id: 'long', label: 'Long position (entry, then stop)', icon: <IconLong /> }, { id: 'short', label: 'Short position (entry, then stop)', icon: <IconShort /> }],
  [{ id: 'alert', label: 'Price alert', icon: <IconBell /> }],
];
const TOOL_LABEL: Record<string, string> = Object.fromEntries(TOOLS.flat().map(t => [t.id, t.label]));
const SWATCHES = ['#facc15', '#38bdf8', '#3ddc97', '#f0566a', '#b4a7ff', '#f5f7fb', '#fb923c'];
export const DRAW_NAME: Record<DrawKind, string> = { h: 'Horizontal', v: 'Vertical', trend: 'Trend', ray: 'Ray', ext: 'Extended', channel: 'Channel', rect: 'Rectangle', fib: 'Fib', text: 'Text', measure: 'Measure', long: 'Long', short: 'Short', hray: 'Horizontal ray', info: 'Info line', arrow: 'Arrow', avwap: 'Anchored VWAP' };

/* ---- the bus panes share ---------------------------------------------------------------------- */

/** A crosshair moment, in chart time (ET wall clock as UTC seconds). `span` is the source bar's
 *  length minus one second, so a daily bar maps to the last bar of that date in an intraday pane. */
export interface CrossEv { t: number; span: number }
type CrossFn = (from: string, ev: CrossEv | null) => void;
type DrawFn = (from: string, sym: string, items: Drawing[]) => void;
interface GetResult { ok: boolean; status: number; json: unknown }
export interface PaneBus {
  emitCross(from: string, ev: CrossEv | null): void;
  onCross(fn: CrossFn): () => void;
  /** A pane changed a ticker's drawings: other panes on that ticker show the same set. */
  emitDraw(from: string, sym: string, items: Drawing[]): void;
  onDraw(fn: DrawFn): () => void;
  /** GET with in-flight sharing: panes asking for the same URL at once make one request. */
  get(url: string): Promise<GetResult>;
}
export function createPaneBus(): PaneBus {
  const cross = new Set<CrossFn>(), draw = new Set<DrawFn>();
  const inflight = new Map<string, Promise<GetResult>>();
  return {
    emitCross: (from, ev) => cross.forEach(f => f(from, ev)),
    onCross: fn => { cross.add(fn); return () => { cross.delete(fn); }; },
    emitDraw: (from, sym, items) => draw.forEach(f => f(from, sym, items)),
    onDraw: fn => { draw.add(fn); return () => { draw.delete(fn); }; },
    get: url => {
      const hit = inflight.get(url);
      if (hit) return hit;
      const p = fetch(url, { cache: 'no-store' })
        .then(async r => ({ ok: r.ok, status: r.status, json: await r.json().catch(() => null) as unknown }))
        .finally(() => { inflight.delete(url); });
      inflight.set(url, p);
      return p;
    },
  };
}

/* ---- what a pane tells the workspace ---------------------------------------------------------- */

export type TradeAction = { kind: 'cancel'; id: string } | { kind: 'flatten'; last: number | null } | { kind: 'sl' | 'tp'; price: number; last: number | null };

export interface PaneInfo {
  id: string; sym: string; tf: Tf; isDaily: boolean;
  last: number | null; chg: number | null;
  meta: { source: string; delayed: boolean; at: number } | null;
  ctx: CtxResp | null;
  stage: ReturnType<typeof computeStageDetail> | null;
  /** ADR%: the average daily range over the last 20 completed days (lib/chart/adr) */
  adr: number | null;
  /** Shares traded in the latest session (pre-market included on an intraday chart), for the FLOAT tile's float rotation. */
  volToday: number | null;
  lastReg: RmveBar | undefined; lastRmv: number | null | undefined; lastRme: number | null | undefined;
  today: OrResult['today'] | undefined; exact: ExactLevels | null; bLevels: BriefLevel[];
  drawings: Drawing[]; selected: string | null;
  bdrdCluster: BdrdClusterRow[] | null;
  /** the chart timeframe's own active BD / RD levels (the cluster row for it says only 'base') */
  bdrdBase: { price: number; broken: boolean }[];
  /** where a smart stop would go now, for a long and for a short (lib/chart/smartStop); null off the active pane */
  /** `typed`: the first stop by trade type (lib/chart/tradeType), for an entry price; null when the type is unclear. */
  smart: (ReturnType<typeof smartStops> & { typed: (side: 'long' | 'short', entry: number) => TypedStop | null }) | null;
  /** VPCI's readings for the last bar */
  vpci: (Omit<VpciResult['cells'][number], 'key'> & { key: string })[] | null;
  deleteDrawing: (id: string) => void; selectDrawing: (id: string | null) => void; clearDrawings: () => void;
}

export interface PaneHandle {
  undo(): void; redo(): void; deleteSelected(): void; screenshot(): void; pickRange(r: Range): void;
  /** ⌘↑ / ⌘↓: zoom the time axis in (+1) or out (−1), keeping the latest bar in place. */ zoom(dir: 1 | -1): void;
  /** ⌘← / ⌘→: scroll back (−1) or forward (+1) by a tenth of the bars in view. */ pan(dir: 1 | -1): void;
  /** ⌥R: back to the latest bars, price scale fitted. */ resetView(): void;
  /** ⌥I: flip the price scale upside down; returns the new state. */ toggleInvert(): boolean;
}

export interface PaneProps {
  id: string; sym: string; tf: Tf;
  active: boolean; multi: boolean;
  onActivate: (id: string) => void;
  onTfChange: (id: string, tf: Tf) => void;
  onInfo: (info: PaneInfo) => void;
  /** Send `onInfo` reports: the chart the right column follows (the active one, or the last stock chart while ATHI is active). */
  report?: boolean;
  toggles: Toggles; studies: StudyInst[]; setStudies: React.Dispatch<React.SetStateAction<StudyInst[]>>;
  /** The CTT indicators' own colours on this chart (lib/chart/look). */ look?: Looks;
  onEditStudy: (uid: string) => void; onOpenIndicators: () => void;
  /** Phone: drop this ticker's phone-only indicator edits. */
  onResetStudies?: () => void;
  /** The EMA Clouds row's settings and its × (not on the phone). */
  onEditClouds?: () => void; onRemoveClouds?: () => void;
  chartType: ChartType; scaleMode: ScaleMode; autoScale: boolean; ext: boolean;
  /** Flow mode (lib/chart/flow): only trend, zones and breaks are drawn; everything else keeps running unseen. */ flow?: boolean;
  magnet: boolean; drawHidden: boolean; tool: Tool; setTool: (t: Tool) => void;
  /** Phone draw mode (owner, 19 Dec 2026): a tap on a drawing picks it (to delete or move) instead of sliding the chart. */
  drawEdit?: boolean;
  pal: Pal; light: boolean; fixture: boolean;
  alerts: AlertStore; addAlert: (sym: string, price: number, now: number) => void;
  /** A dragged alert line was dropped at a new price (desktop only; the phone's finger slides the chart). */
  moveAlert?: (id: string, price: number, now: number) => void;
  /** A click (phone: a tap) on an alert line offers "Delete alert" (owner, 10 Dec 2026). */
  delAlert?: (id: string) => void;
  placeStop?: (sym: string, price: number, last: number | null) => void;
  /** A dragged order line was dropped: replace that paper order at the new price(s). */
  onPlan?: (sym: string) => void;   // PLAT: plan this ticker on the Trading Desk
  moveOrder?: (id: string, prices: { limit?: number; stop?: number }) => void;
  /** The trade tags' hover buttons: ⊖ cancels an order / closes the position, SL / TP dragged to a price. */
  tradeAction?: (sym: string, a: TradeAction) => void;
  brief: unknown;
  compares: string[]; setCompares: React.Dispatch<React.SetStateAction<string[]>>;
  bus: PaneBus; syncCross: boolean;
  /** The phone app: VPCI's readings go under the chart (PaneInfo.vpci), not on it. */
  phone?: boolean;
}

/* ---- the pane ------------------------------------------------------------------------------- */

const ChartPane = forwardRef<PaneHandle, PaneProps>(function ChartPane(props, ref) {
  const {
    id, sym, tf, active, multi, onActivate, onTfChange, onInfo, report, toggles, studies, setStudies, onEditStudy, onOpenIndicators, onResetStudies, onEditClouds, onRemoveClouds, look = NO_LOOK,
    chartType, scaleMode, autoScale, ext, flow = false, magnet, drawHidden, tool, setTool, pal, light, fixture, alerts, addAlert, moveAlert, delAlert, placeStop, moveOrder, tradeAction, brief, onPlan,
    compares: comparesAll, setCompares, bus, syncCross, phone = false, drawEdit = false,
  } = props;
  /* Compare lines only on the active chart: every pane fetching every compared ticker would be
     panes × tickers Webull calls a minute (6 × 4 = 24 of the shared 60). */
  const compares = active ? comparesAll : NO_COMPARES;

  const [bars, setBars] = useState<Bar[]>([]);
  const [barsKey, setBarsKey] = useState('');   // which ticker|timeframe `bars` belongs to
  const [daily, setDaily] = useState<Bar[]>([]);
  const [meta, setMeta] = useState<{ source: string; delayed: boolean; at: number } | null>(null);
  const [exact, setExact] = useState<ExactLevels | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ctxState, setCtxState] = useState<{ s: string; d: CtxResp } | null>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [placing, setPlacing] = useState(0);          // points placed so far with the current tool
  const [selected, setSelected] = useState<string | null>(null);
  /* The drawing whose bars · time shows (owner, 19 Dec 2026: "should disappear after its drawn and then show on reclick then disappear"):
     set only when an existing drawing is clicked, so a just-finished line (auto-selected) shows no time. */
  const [spanFor, setSpanFor] = useState<string | null>(null);
  const [hover, setHover] = useState<{ bar: Bar | null; marks: string[] }>({ bar: null, marks: [] });
  const [compareBars, setCompareBars] = useState<Record<string, Bar[]>>({});
  const [chartGen, setChartGen] = useState(0);
  /* The paper account's working orders and position on this ticker, as TradingView draws them (owner, 1 Dec 2026):
     a dashed line per order at its limit / stop, pending included, and a solid line at the position's average. */
  const [broker, setBroker] = useState<BrokerState>({ orders: [], positions: [] });
  useEffect(() => subscribeBroker(setBroker), []);
  const trailsNow = useSyncExternalStore(subscribeTrails, getTrails, serverTrails), trailing = !!(trailsNow[sym] || trailsNow[`${sym}|wb`]);
  // `o`: the working order a line stands for, so a drag can move it (owner, 1 Dec 2026: "slidable in the chart").
  const brokerLines = useRef<{ s: ISeriesApi<SeriesType>; l: ReturnType<ISeriesApi<SeriesType>['createPriceLine']>; price: number; o?: { id: string; side: string; type: string; limit: number | null; stop: number | null } }[]>([]);
  const [rangeTick, setRangeTick] = useState(0);
  const rangeRef = useRef<Range | null>(null);
  const older = useRef<{ loading: boolean; end: boolean }>({ loading: false, end: false });
  const ctx = ctxState?.s === sym ? ctxState.d : null;

  // ---- data ----
  const loadBars = useCallback(async (s: string, t: Tf, signal?: { stale: boolean }) => {
    if (fixture) {
      const b = fixtureBars(s, t);
      setErr(null); setBars(b); setBarsKey(`${s}|${t}`); setExact(null); setMeta({ source: 'sample data', delayed: false, at: Date.now() });
      if (t === 'D') setDaily(b);
      return;
    }
    const res = await bus.get(`/api/admin/chart/bars?s=${encodeURIComponent(s)}&tf=${t}`).catch(() => null);
    if (signal?.stale) return;
    const j = res?.json as (BarsResp & { error?: string }) | null | undefined;
    if (!res || !res.ok || !Array.isArray(j?.bars)) {
      setErr(res?.status === 401 ? 'Signed out — sign in as admin to load bars.' : `No bars for ${s} (${j?.error ?? res?.status ?? 'network'})`);
      return;
    }
    setErr(null);
    const latest = unpack(j!.bars);
    setBars(prev => mergeLatest(prev, latest)); setBarsKey(`${s}|${t}`); setExact(j!.exact); setMeta({ source: j!.source, delayed: j!.delayed, at: Date.now() });
    if (t === 'D') setDaily(unpack(j!.bars));
  }, [fixture, bus]);

  // Load on ticker / timeframe change; the poll below reuses this load's stale flag.
  const sigRef = useRef<{ stale: boolean }>({ stale: true });
  useEffect(() => {
    const sig = { stale: false };
    sigRef.current = sig;
    // Keep the candle size the owner had when flipping to another ticker / timeframe (1 Dec 2026).
    { const ts = chartRef.current?.timeScale(), r = ts?.getVisibleLogicalRange(), w = ts?.width();
      if (r && w && r.to > r.from) keepSpacing.current = w / (r.to - r.from); }
    setBars([]); setBarsKey(''); setExact(null); setHover({ bar: null, marks: [] }); fitNext.current = true; older.current = { loading: false, end: fixture };
    loadBars(sym, tf, sig);
    if (tf !== 'D') {
      if (fixture) setDaily(fixtureDaily(sym));
      else bus.get(`/api/admin/chart/bars?s=${encodeURIComponent(sym)}&tf=D`)
        .then(r => { const j = r.json as BarsResp | null; if (!sig.stale && r.ok && Array.isArray(j?.bars)) setDaily(unpack(j!.bars)); }).catch(() => {});
    }
    return () => { sig.stale = true; };
  }, [sym, tf, loadBars, fixture, bus]);

  /* BDRD's timeframe cluster (2, 3, 5, 15, 45, 65 min) is built from 1-minute and 5-minute bars.
     Fetched only while BDRD is on; the active pane refreshes them every 60 s, others load once
     (Webull's 60 calls a minute are shared). A chart already on 1m / 5m reuses its own bars. */
  const [pane0H, setPane0H] = useState<number | null>(null);   // the price pane's height: VPCI's tables sit at its foot
  const [paneW, setPaneW] = useState<number | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);   // collapsed on every load; opening one chart's list is not remembered (owner, 3 Dec 2026)
  /* MKM for VPCI's metrics table: the dashboard scorecard's Market Momentum (lib/cardsBus 'market'). */
  const [mkm, setMkm] = useState<{ mkm: number | null; mkmSignal: number; mkmRising: boolean; mkmTone: string | null } | null>(null);
  useEffect(() => {
    if (fixture) { setMkm({ mkm: 57, mkmSignal: 61, mkmRising: false, mkmTone: 'red' }); return; }
    return subscribeData<{ mkm: number | null; mkmSignal: number; mkmRising: boolean; mkmTone: string | null }>('market', setMkm);
  }, [fixture]);
  const paneKeyRef = useRef('');
  /** The RES / SUP zones last drawn, and any that price has since broken through (they flip colour). */
  const zoneMem = useRef<{ key: string; res: { lo: number; hi: number; tfs: string[] } | null; sup: { lo: number; hi: number; tfs: string[] } | null; flipRes: { lo: number; hi: number; tfs: string[] } | null; flipSup: { lo: number; hi: number; tfs: string[] } | null }>({ key: '', res: null, sup: null, flipRes: null, flipSup: null });
  /* Pane sizes stay where the owner leaves them (30 Nov 2026): after a divider drag the heights are
     saved per set of panes (same indicators → same sizes, on every chart, across reloads) and put
     back on every rebuild. Saved as fractions of the chart's height. */
  const savePaneSizes = useCallback(() => {
    const c = chartRef.current, key = paneKeyRef.current;
    if (!c || !key) return;
    const hs = c.panes().map(p => p.getHeight()), sum = hs.reduce((a, b) => a + b, 0);
    if (hs.length < 2 || sum <= 0 || key.split('|')[0] !== String(hs.length)) return;
    const fr = hs.map(h => Math.round((h / sum) * 1000) / 1000);
    const all = readPaneSizes();
    if (JSON.stringify(all[key]) === JSON.stringify(fr)) return;
    all[key] = fr;
    try { localStorage.setItem(PANE_SIZES_KEY, JSON.stringify(all)); } catch { /* storage full or off */ }
  }, []);
  /* Phone: the panes under the price (volume, 3/10, RMV…) are a fixed height and their dividers don't move (owner, 10 Dec 2026:
     "lock the cells for volume and 3/10 so the chart doesn't interfere with them. separate panes and fixed height"). The library
     sizes panes by share, so the shares are re-set from the chart's height whenever it changes. */
  const fixSubPanes = useCallback(() => {
    const c = chartRef.current;
    if (!c || !phone) return;
    const ps = c.panes();
    if (ps.length < 2) return;
    // From the box itself, not the panes' current heights: those may still be the old layout mid-resize.
    const total = (boxRef.current?.clientHeight ?? 0) - c.timeScale().height() - (ps.length - 1);
    if (total <= 0) return;
    const sub = Math.min(PHONE_SUB_PANE, Math.floor((total * 0.45) / (ps.length - 1)));   // a short screen: the price keeps most of it
    const want = [total - sub * (ps.length - 1), ...ps.slice(1).map(() => sub)];
    ps.forEach((p, i) => p.setStretchFactor(want[i]));
  }, [phone]);
  const measurePane0 = useCallback(() => {
    requestAnimationFrame(() => {
      const c = chartRef.current;
      if (!c) return;
      const h = c.panes()[0]?.getHeight(), w = c.timeScale().width();
      if (h) setPane0H(prev => (prev === h ? prev : h));
      if (w) setPaneW(prev => (prev === w ? prev : w));
    });
  }, []);
  // A dragged pane divider or a resized window moves the price pane's foot: re-measure.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { fixSubPanes(); requestAnimationFrame(fixSubPanes); measurePane0(); });
    ro.observe(el);
    // Save only when a divider actually moved between press and release (not on every click).
    let before = '';
    const heights = () => chartRef.current?.panes().map(p => p.getHeight()).join(',') ?? '';
    const down = () => { before = heights(); };
    const up = () => { measurePane0(); setTimeout(() => { measurePane0(); if (before && heights() !== before) savePaneSizes(); before = ''; }, 50); };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('pointerup', up);
    return () => { ro.disconnect(); el.removeEventListener('pointerdown', down, true); el.removeEventListener('pointerup', up); };
  }, [measurePane0, savePaneSizes, fixSubPanes]);
  /* VPCI's Day Trader profile reads RS against QQQ (14-day RSI of the daily close ratio): QQQ's
     daily bars, fetched once per ticker while VPCI is on (no polling; the RS uses the last
     completed day). */
  const [qqqDaily, setQqqDaily] = useState<Bar[]>([]);
  useEffect(() => {
    if (!toggles.vpci) { setQqqDaily([]); return; }
    if (fixture) { setQqqDaily(fixtureDaily('QQQ')); return; }
    let stale = false;
    bus.get('/api/admin/chart/bars?s=QQQ&tf=D')
      .then(r => { const j = r.json as BarsResp | null; if (!stale && r.ok && Array.isArray(j?.bars)) setQqqDaily(unpack(j!.bars)); }).catch(() => {});
    return () => { stale = true; };
  }, [toggles.vpci, fixture, bus]);
  const [m1, setM1] = useState<Bar[]>([]);
  const [m5, setM5] = useState<Bar[]>([]);
  useEffect(() => {
    setM1([]); setM5([]);
    // VWAP chop badge (lib/chart/vwapChop) reads the 1m bars too: the active intraday stock chart loads them (owner only, 1 call a minute).
    if (!toggles.bdrd && !toggles.vpci && !(toggles.closeBreak && CLOSE_SYM.test(sym)) && !(active && intraday(tf) && !CRYPTO.test(sym))) return;
    let stale = false;
    const load = () => {
      for (const [t, set] of [['1m', setM1], ['5m', setM5]] as const) {
        if (tf === t as string) continue;
        if (fixture) { set(fixtureIntraday(sym, t === '1m' ? 1 : 5)); continue; }
        bus.get(`/api/admin/chart/bars?s=${encodeURIComponent(sym)}&tf=${t}`)
          .then(r => { const j = r.json as BarsResp | null; if (!stale && r.ok && Array.isArray(j?.bars)) set(unpack(j!.bars)); }).catch(() => {});
      }
    };
    load();
    const stop = active && !fixture ? poll(load, pollMs.marketHours(60_000, 600_000)) : () => {};
    return () => { stale = true; stop(); };
  }, [sym, tf, toggles.bdrd, toggles.vpci, toggles.closeBreak, active, fixture, bus]);

  // Poll: the active pane at the old cadence, the others once a minute (Webull's 60/min is shared).
  useEffect(() => {
    if (fixture) return;
    const sig = sigRef.current;
    // Crypto trades round the clock (Coinbase feed, no Webull limit): live every 10 s on the active
    // pane, every minute on the rest, at any hour (owner, 1 Dec 2026: "nothing is moving").
    const period = CRYPTO.test(sym) ? (active && intraday(tf) ? 10_000 : 60_000)
      : active ? pollMs.marketHours(intraday(tf) ? 15_000 : 60_000, 300_000) : pollMs.marketHours(60_000, 300_000);
    return poll(() => loadBars(sym, tf, sig), period);
  }, [sym, tf, active, loadBars, fixture]);

  // CTT context: only the active pane (the panel shows it).
  useEffect(() => {
    if (!active) return;
    if (fixture) { setCtxState({ s: sym, d: FIXTURE_CONTEXT as CtxResp }); return; }
    let stale = false;
    const load = () => fetch(`/api/admin/chart/context?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null)).then(j => { if (!stale && j) setCtxState({ s: sym, d: j }); }).catch(() => {});
    load();
    const stop = poll(load, 300_000);
    return () => { stale = true; stop(); };
  }, [sym, active, fixture]);

  // Drawings: one set per ticker, shared live with other panes on the same ticker.
  const drawLoaded = useRef<string | null>(null);
  const drawGen = useRef(0);
  const past = useRef<Drawing[][]>([]);
  const future = useRef<Drawing[][]>([]);
  useEffect(() => {
    const gen = ++drawGen.current;
    setDrawings([]); drawLoaded.current = null; past.current = []; future.current = []; setSelected(null);
    if (fixture) { drawLoaded.current = sym; return; }
    bus.get(`/api/admin/chart/draw?s=${encodeURIComponent(sym)}`)
      .then(r => { const j = r.json as { items?: unknown } | null; if (gen === drawGen.current && r.ok && j) { setDrawings(cleanDrawings(j.items)); drawLoaded.current = sym; } }).catch(() => {});
    return () => { drawGen.current++; };
  }, [sym, fixture, bus]);
  useEffect(() => bus.onDraw((from, s, items) => {
    if (from === id || s !== symRef.current) return;
    // Another pane on this ticker changed the set: take it, and drop this pane's undo history so an
    // undo here can never bring back a set without that change.
    drawGen.current++;
    drawLoaded.current = s; past.current = []; future.current = [];
    setDrawings(items);
    setSelected(sel => (sel && items.some(d => d.id === sel) ? sel : null));
  }), [bus, id]);

  // Save drawings (debounced), only after this ticker's set has loaded. commit() also records
  // the change for undo / redo.
  const drawingsRef = useRef<Drawing[]>([]);
  useEffect(() => { drawingsRef.current = drawings; }, [drawings]);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveDrawings = useCallback((next: Drawing[]) => {
    setDrawings(next);
    drawingsRef.current = next;
    if (drawLoaded.current !== sym) return;
    bus.emitDraw(id, sym, next);
    if (fixture) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const s = sym;
    saveTimer.current = setTimeout(() => {
      fetch('/api/admin/chart/draw', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s, items: next }) }).catch(() => {});
    }, 700);
  }, [sym, fixture, bus, id]);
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
    const src = isDaily || ext ? bars : bars.filter(b => { const k = etClock(b.t); return inRth(k.date, k.mins); });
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
    const or = toggles.or && !isDaily && !CRYPTO.test(sym) && daily.length ? orLevels(bars, daily, {}, exact) : null;   // crypto: no opening range
    /* The last bar counts as still forming: a break needs a bar that has closed, so it shows once the next bar starts. */
    const orb = toggles.orb && !isDaily && !CRYPTO.test(sym) ? orbDays(view, TF_MIN[tf], true) : [];
    const range = toggles.range && RANGE_SYM.test(sym) && !isDaily ? dayRange(sym, view, daily, TF_MIN[tf]) : null;
    const rmv = rmvSeries(view);
    const { rme, ext: extPct } = rmeSeries(view);
    const regime = rmveRegime(view, rmv, rme);
    return { clouds, or, orb, range, rmv, rme, ext: extPct, regime };
  }, [view, bars, daily, exact, toggles.clouds, toggles.or, toggles.orb, toggles.range, isDaily, sym, tf]);

  const studyOut = useMemo(() => studies.map(st => {
    if (st.id === 'vp') return { st, out: null };
    if (st.id !== 'vwap' || ext || isDaily) return { st, out: computeInst(st, view) };
    // Ext hours off: the pre-market VWAP still counts the hidden pre-market bars (owner, 2 Jan 2027).
    const all = computeInst(st, bars), at = new Map(bars.map((b, i) => [b.t, i]));
    return { st, out: all && { ...all, series: Object.fromEntries(Object.entries(all.series).map(([k, s]) => [k, view.map(b => s[at.get(b.t) ?? -1] ?? null)])) } };
  }), [studies, view, bars, ext, isDaily]);

  /* Flow mode (owner, 2 Jan 2027). Drawing only: BDRD, VPCI and the studies still compute, so smart stops and reversal alerts don't change. */
  const flowOut = useMemo(() => (flow && view.length ? flowRead(view) : null), [flow, view]);
  const flowPaint = useRef<((o: number, c: number) => { color: string; borderColor: string; wickColor: string }) | null>(null);   // the live candle's colour

  // CTT VPCI V12.3 (lib/chart/vpci): an overlay — coil bar colours and the two tables
  // (RVOL VOL $VOL CNF TRD VM MST RHY · CHG% VTR MF). V12.3 draws no GO / STP marks; neither do we.
  const marketSym = isMarketSym(sym);
  const vpciOpts = useVpciOpts();   // the owner's VPCI inputs (double-click a table to edit)
  const [vpciEdit, setVpciEdit] = useState(false);
  const vpciOut = useMemo<VpciResult | null>(() => {
    if (!toggles.vpci || !view.length) return null;
    const chartTf = tf === 'D' || tf === 'W' ? tf : TF_MIN[tf];
    try {
      return runVpci({
        bars: view, chartTf, daily: daily.length ? daily : undefined,
        m1: m1.length ? m1 : undefined, m5: tf === '5m' ? view : m5.length ? m5 : undefined,
        qqq: qqqDaily.length ? { daily: qqqDaily } : undefined, opts: marketSym ? { ...vpciOpts, profile: 'Market' } : vpciOpts,
      });
    } catch { return null; }
  }, [toggles.vpci, view, tf, daily, m1, m5, qqqDaily, vpciOpts, marketSym]);
  /* QQQ shows VPCI's Market profile (owner, 3 Dec 2026), every other ticker the Day Trader one plus MKM. */
  const [mktQuotes, setMktQuotes] = useState<Record<string, { price: number; pct: number }> | null>(null);
  const [hl, setHl] = useState<{ nh: number | null; nl: number | null }>({ nh: null, nl: null });
  useEffect(() => {
    if (!marketSym && !EM_SYMS.has(sym.toUpperCase())) return;   // SPY too: its expected move reads SPY and VIX from here
    if (fixture) { setMktQuotes({ BTC: { price: 52860, pct: -10.2 }, ETH: { price: 1567, pct: -4.7 }, VIX: { price: 18.3, pct: -0.27 }, SPY: { price: 731.8, pct: 0.42 }, QQQ: { price: 656.8, pct: 0.65 } }); setHl({ nh: 126, nl: 201 }); return; }
    const a = subscribeData<Record<string, { price: number; pct: number }>>('marketQuotes', setMktQuotes);
    const b = subscribeData<string>('scoreTiles', x => { try { const j = x ? JSON.parse(x) : null; setHl({ nh: j?.nh ?? null, nl: j?.nl ?? null }); } catch { /* keep the last */ } });
    return () => { a(); b(); };
  }, [marketSym, fixture, sym]);
  /* Expected move on SPY / QQQ (lib/chart/expectedMove): VIX ÷ 16 around yesterday's close. The lines only redraw when an
     edge moves by a cent, not on every quote. */
  const em = useMemo(() => expectedMove(sym, mktQuotes), [sym, mktQuotes]);
  const emKey = em && toggles.or ? `${em.up.toFixed(2)}|${em.dn.toFixed(2)}` : '';
  /* GEX (lib/chart/gex, owner 23 Dec 2026): call wall, put wall and gamma flip from TradeStation's option chain. The lines redraw only when one moves. */
  const [gex, setGex] = useState<{ sym: string; g: Gex } | null>(null);
  const gexOn = toggles.gex !== false && tf !== 'W' && !CRYPTO.test(sym);
  useEffect(() => { if (gexOn && !fixture) return subscribeGex(sym, g => setGex(g && { sym, g })); }, [gexOn, fixture, sym]);
  const sampleC = fixture && gexOn ? Math.round(view[view.length - 1]?.c ?? 0) : 0;
  const gexNow = !gexOn ? null : sampleC ? { callWall: sampleC + 1, putWall: sampleC - 1, flip: sampleC - 0.4 } : gex?.sym === sym ? gex.g : null;
  const gexDay = useMemo(() => {   // the latest day's regular-hours low and high
    const lastB = view[view.length - 1];
    if (!gexOn || !lastB) return null;
    if (isDaily) return { l: lastB.l, h: lastB.h };
    const d = etClock(lastB.t).date;
    let l = Infinity, h = -Infinity;
    for (let i = view.length - 1; i >= 0; i--) { const c = etClock(view[i].t); if (c.date !== d) break; if (inRth(d, c.mins)) { l = Math.min(l, view[i].l); h = Math.max(h, view[i].h); } }
    return h > 0 ? { l, h } : null;
  }, [gexOn, isDaily, view]);
  const gexWay = gexNow ? wallWay(gexNow, gexDay) : null;
  const planKey = useSyncExternalStore(subscribePlans, () => planText(sym), noPlan);   // the Trading Desk's plan for this ticker (lib/chart/deskPlan)
  const deskPlan = useMemo(() => (planKey ? JSON.parse(planKey) as DeskPlan : null), [planKey]);
  const gexKey = gexNow ? [gexNow.callWall, gexNow.putWall, gexNow.flip].map(x => x?.toFixed(2) ?? '').concat(gexWay?.call ? 'dn' : '', gexWay?.put ? 'up' : '').join('|') : '';
  // Bounce marks and bounce levels: removed (owner, 16 Dec 2026: "take them out"). lib/chart/bounce is unused.
  /* 1:55 break (lib/chart/closeBreak, owner 15 Dec 2026): the 3:55 ET minute moving 0.5%+ on SOXL / SOXS, from the minute bars. */
  /* VWAP chop (owner, 21 Dec 2026): today's 3m closes crossing VWAP; amber at 4+, the line his losing days crossed. */
  const vwapX = useMemo(() => (!intraday(tf) || CRYPTO.test(sym) ? null : vwapChop(tf === '1m' ? view : m1)), [sym, tf, view, m1]);
  // The watchlists' blue rows use the same count (lib/chart/chopFeed), so the charted ticker costs nothing there.
  useEffect(() => { const b = tf === '1m' ? view : m1; if (!fixture && vwapX && b.length) noteChop(sym, vwapX, b[b.length - 1].t); }, [sym, tf, view, m1, vwapX, fixture]);
  const closeOut = useMemo<CloseBreakMark[] | null>(() => {
    if (!toggles.closeBreak || isDaily || !CLOSE_SYM.test(sym)) return null;
    const src = tf === '1m' ? view : m1;
    return src.length ? closeBreakMarks(src) : null;
  }, [toggles.closeBreak, isDaily, sym, view, tf, m1]);
  const mkmTf = useMkm(toggles.vpci && !fixture, TF_MIN[tf]);   // the phone too, now that it shows the Day Trader set (19 Dec 2026)
  const shownCells = useMemo(() => {
    if (!vpciOut) return [];
    // No EM cell (owner, 14 Dec 2026: "maybe just have the lines on the chart"); the EM+ / EM− lines stay.
    if (marketSym) return marketCells(vpciOut.cells, { quotes: mktQuotes, mkm: mkmTf ?? mkm, nh: hl.nh, nl: hl.nl });
    const m = mkmCell(mkmTf ?? mkm);
    return [...vpciOut.cells, ...(m ? [m] : [])];
  }, [vpciOut, marketSym, mktQuotes, mkm, mkmTf, hl]);

  /* CTT BDRD Full V1.4 (lib/chart/bdrd): base + MTF Buy / Red dots and levels, only from oversold / overbought turns (%K past 20 / 80; owner,
     26 Dec 2026). Smart stop (⇧P) reads the same levels, so it never names one the chart does not show; VPCI's dots follow the same rule. */
  const bdrdOut = useMemo<BdrdResult | null>(() => {
    if (!toggles.bdrd || !view.length) return null;
    const chartTf = tf === 'D' || tf === 'W' ? tf : TF_MIN[tf];
    try {
      return runBdrd({
        chart: view, chartTf, daily: daily.length ? daily : undefined,
        m1: m1.length ? m1 : undefined, m5: tf === '5m' ? view : m5.length ? m5 : undefined,
        now: Date.now(), opts: { extendedHours: ext, extreme: 20 },
      });
    } catch { return null; }
  }, [toggles.bdrd, view, tf, daily, m1, m5, ext]);

  /* Reversal pop-ups (lib/chart/turnWatch, owner 29 Dec 2026): the blue / red dot as its bar closes, then the + that follows it.
     Checked when the bars change and every 5 s, so a mark on the bar that just closed is not missed between polls. */
  useEffect(() => {
    if (fixture || !bdrdOut || !intraday(tf) || !view.length || barsKey !== `${sym}|${tf}`) return;
    const g = studyOut.find(x => x.st.id === 'ctt-macdx')?.out?.glyphs ?? [], hasX = g.length > 0;   // without the + this chart cannot confirm a turn, so the Favorites sweep keeps the ticker
    const cross = { up: g.find(x => x.below)?.i ?? -1, down: g.find(x => !x.below)?.i ?? -1 };
    const check = () => { if (hasX) markCharted(sym, tf); noteTurns(turnsNow(sym, tf, TF_MIN[tf], view, bdrdOut.baseDots, cross, Date.now())); };
    check();
    return poll(check, 5_000);
  }, [fixture, bdrdOut, studyOut, view, barsKey, sym, tf]);

  const refPrice = daily.length ? daily[daily.length - 1].c : bars.length ? bars[bars.length - 1].c : null;
  const effBrief = useMemo(() => (fixture && refPrice ? fixtureBrief(sym, refPrice) : brief), [fixture, refPrice, sym, brief]);
  const bLevels: BriefLevel[] = useMemo(() => (effBrief ? briefLevels(effBrief, sym, refPrice) : []), [effBrief, sym, refPrice]);
  const stage = useMemo(() => (daily.length >= 170 ? computeStageDetail(daily.map(b => b.c)) : null), [daily]);
  // Today's date only decides whether the last daily bar is still forming; recomputed whenever the daily bars refresh.
  // eslint-disable-next-line react-hooks/purity
  const adr = useMemo(() => adrPct(daily, etClock(Date.now()).date, t => etClock(t).date), [daily]);
  const prevClose = useMemo(() => {
    if (daily.length < 2) return null;
    const last = daily[daily.length - 1];
    const lastBarDate = bars.length ? etClock(bars[bars.length - 1].t).date : etClock(last.t).date;
    return etClock(last.t).date === lastBarDate ? daily[daily.length - 2].c : last.c;
  }, [daily, bars]);
  /* The stock panes' live last price (lib/chart/liveTicks, once a second in regular hours) — the header and
     legend read it; the candle itself is patched straight on the series below. */
  const [live, setLive] = useState<{ s: string; p: number } | null>(null);
  /* Pre- and post-market price on a daily chart (owner, 9 Dec 2026, a TradingView daily: "show pre market like this", then "add
     post market too"): the daily candle moves with the regular session only, so the last extended-hours tick is a dotted line,
     orange "Pre" 4:00-9:30 ET and blue "Post" 16:00-20:00 ET (TradingView's colours). Gone in regular hours. */
  const [pre, setPre] = useState<{ s: string; p: number; post: boolean } | null>(null);
  const lastBar = bars.length ? bars[bars.length - 1] : null;
  const last = lastBar && live && live.s === sym ? { ...lastBar, c: live.p, h: Math.max(lastBar.h, live.p), l: Math.min(lastBar.l, live.p) } : lastBar;
  /* Crypto trades round the clock: its change is the rolling 24 hours, as the market strip and every
     crypto quote reads (owner, 1 Dec 2026 — "ETH is up 2.26%" while the UTC-day change read −0.01%).
     The close 24 h back from this chart's own bars, when they reach that far. */
  const base24 = useMemo(() => {
    if (!CRYPTO.test(sym) || isDaily || bars.length < 2) return null;
    const cut = bars[bars.length - 1].t - 86_400_000;
    if (bars[0].t > cut) return null;
    let j = 0;
    while (j + 1 < bars.length && bars[j + 1].t <= cut) j++;
    return bars[j].c;
  }, [sym, isDaily, bars]);
  const refClose = base24 ?? prevClose;
  const chg = last && refClose ? (last.c / refClose - 1) * 100 : null;

  // ---- chart ----
  const boxRef = useRef<HTMLDivElement>(null);
  /* TradingView's "+" on the price scale (owner, 10 Dec 2026: "wheres the add button?"): it rides the crosshair's price; a click
     opens "Add alert on SYM at 34.04". Moved by hand, not by React, so a mouse move never re-renders the pane. On the phone it shows
     while a finger holds the chart and stays 4 s after it lifts, long enough to tap. */
  const plusRef = useRef<HTMLButtonElement>(null);
  const plusAt = useRef<{ x: number; y: number; price: number } | null>(null);
  const plusHold = useRef(false);
  const plusHide = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [plusMenu, setPlusMenu] = useState<{ x: number; y: number; price: number } | null>(null);
  const [alertMenu, setAlertMenu] = useState<{ id: string; x: number; y: number; price: number; w: number } | null>(null);
  const canDel = !!delAlert;
  const chartRef = useRef<IChartApi | null>(null);
  const candleRef = useRef<ISeriesApi<SeriesType> | null>(null);
  const autoScaleRef = useRef(autoScale);
  autoScaleRef.current = autoScale;
  /** The owner dragged the price pane up / down: don't re-fit it on zoom / scroll until reset. */
  const manualYRef = useRef(false);
  const axisRef = useRef<ReturnType<typeof steadyAxis> | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const shapesRef = useRef<ShapesPrimitive | null>(null);
  const topShapesRef = useRef<ShapesPrimitive | null>(null);
  const extraRef = useRef<ISeriesApi<'Line' | 'Histogram'>[]>([]);
  const linesRef = useRef<IPriceLine[]>([]);
  const alertLines = useRef<{ id: string; price: number; l: IPriceLine }[]>([]);   // the price alerts' lines, for dragging
  const fitNext = useRef(true);
  /* The last framing (first bar shown) and whether the owner has moved the chart since. Until they do,
     a change of pane width re-applies it — a pane framed while the layout was still settling kept a
     ~540 px gap on the right once it widened (owner, 1 Dec 2026: "this needs to be zoomed in"). */
  const fitFromRef = useRef<number | null>(null);
  const touchedRef = useRef(false);
  const keepSpacing = useRef<number | null>(null);   // px per bar before a ticker / timeframe flip
  const barsRef = useRef<Bar[]>([]);
  // Every candle ticked since the last reload (lib/chart/liveTail), and when a hole last forced one.
  const liveTailRef = useRef<LiveTail | null>(null), gapAt = useRef(0);
  // The forming candle as the live ticks last left it (chart time), so a bar reload can't pull it back.
  const liveBarRef = useRef<{ s: string; tf: string; at: number; b: { t: number; o: number; h: number; l: number; c: number } } | null>(null);
  const marksByTime = useRef<Map<number, string[]>>(new Map());
  const layerRef = useRef<DrawLayer | null>(null);
  const ohlcRef = useRef<Map<number, [number, number, number, number]>>(new Map());
  // Double-click on a plotted line: which study instance (uid) or CTT built-in drew it.
  const studyBySeries = useRef<Map<ISeriesApi<SeriesType>, string>>(new Map());
  const cttSeries = useRef<Set<ISeriesApi<SeriesType>>>(new Set());

  // Live values the chart's own event handlers read.
  const idRef = useRef(id), busRef = useRef(bus), syncRef = useRef(syncCross);
  const spanRef = useRef(0);
  const applyingRemote = useRef(false);
  const editRef = useRef(onEditStudy), openIndRef = useRef(onOpenIndicators);
  useEffect(() => {
    idRef.current = id; busRef.current = bus; syncRef.current = syncCross;
    spanRef.current = tf === 'W' ? 7 * 86400 - 1 : tf === 'D' ? 86400 - 1 : 0;
    editRef.current = onEditStudy; openIndRef.current = onOpenIndicators;
  });

  /* Re-frame on a width change until the owner touches the chart (drag, wheel, zoom / pan keys). */
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const touch = () => { touchedRef.current = true; };
    el.addEventListener('wheel', touch, { passive: true });
    el.addEventListener('pointerdown', touch);
    let lastW = 0;
    const ro = new ResizeObserver(() => {
      const chart = chartRef.current, main = candleRef.current, from = fitFromRef.current;
      const W = chart?.timeScale().width() ?? 0;
      if (!chart || !main || from == null || touchedRef.current || W < 200 || Math.abs(W - lastW) < 4) { lastW = W || lastW; return; }
      lastW = W;
      const n = main.data().length, shownBars = Math.max(1, n - from);
      chart.timeScale().setVisibleLogicalRange({ from, to: n + Math.max(6, Math.ceil((130 * shownBars) / (W - 130))) });
    });
    ro.observe(el);
    return () => { ro.disconnect(); el.removeEventListener('wheel', touch); el.removeEventListener('pointerdown', touch); };
  }, []);

  /* Watermark (owner, 1 Dec 2026, TradingView's): "SOXL, 5" and the company name, faint in the middle
     of the price pane. The name comes from /api/admin/chart/name (Polygon reference, cached a week). */
  const wmRef = useRef<ITextWatermarkPluginApi<Time> | null>(null);
  const [coName, setCoName] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    setCoName(null);
    if (fixture) { setCoName('Sample data'); return; }
    const hit = NAME_CACHE.get(sym);
    (hit ?? (NAME_CACHE.set(sym, fetch(`/api/admin/chart/name?s=${encodeURIComponent(sym)}&v=3`).then(r => (r.ok ? r.json() : null)).then(j => (j?.name as string) ?? null).catch(() => null)), NAME_CACHE.get(sym)!))
      .then(n => { if (!stale) setCoName(n); });
    return () => { stale = true; };
  }, [sym, fixture]);
  useEffect(() => {
    const chart = chartRef.current, pane = chart?.panes()[0];
    if (!chart || !pane) return;
    const color = light ? 'rgba(15,23,42,0.11)' : 'rgba(148,163,184,0.11)';   // brighter (owner, 3 Dec 2026)
    const lines = [
      { text: `${sym}, ${tf.replace(/m$/, '')}`, color, fontSize: multi ? 40 : 64 },
      ...(coName ? [{ text: coName, color, fontSize: multi ? 15 : 26 }] : []),
    ];
    if (wmRef.current) wmRef.current.applyOptions({ lines });
    else wmRef.current = createTextWatermark(pane, { horzAlign: 'center', vertAlign: 'center', lines });
  }, [sym, tf, coName, multi, light, chartGen]);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const chart = createChart(el, {
      autoSize: true,
      layout: { fontFamily: 'ui-sans-serif, system-ui, -apple-system, "SF Pro Text", "Segoe UI", sans-serif', fontSize: 10, attributionLogo: false, panes: { enableResize: !phone } },   // phone: pane dividers locked (fixSubPanes). 10 px: the axis tags read lighter (owner, 1 Dec 2026)
      timeScale: { rightOffset: 22, barSpacing: 7 },   // room right of the last bar for the level names
      crosshair: { mode: CrosshairMode.Normal },
      // Phone: a held finger shows the crosshair only until it lifts. The library's default keeps it until the next tap, so
      // after one slow press every slide moved the crosshair and never the chart (owner, 2 Dec 2026).
      ...(phone ? { trackingMode: { exitMode: TrackingModeExitMode.OnTouchEnd } } : {}),
    });
    chartRef.current = chart;
    axisRef.current = steadyAxis(chart);
    if (process.env.NODE_ENV === 'development') ((window as unknown as { __cttCharts?: Record<string, IChartApi> }).__cttCharts ??= {})[id] = chart;   // dev-only, for checks
    // Scroll-back: near the left edge, load an older page.
    /* Zooming or dragging the candles re-fits the price scale (owner, 1 Dec 2026): a drag on the
       price axis turns the library's auto-scale off for good, so with "Auto" on it is switched back
       on whenever the time range moves — no need to drag the axis after a zoom. */
    const onRange = (r: { from: number; to: number } | null) => {
      if (r && r.from < 12) loadOlderRef.current?.();
      if (autoScaleRef.current && !manualYRef.current) chart.panes().forEach((_, i) => { const ps = chart.priceScale('right', i); if (!ps.options().autoScale) ps.applyOptions({ autoScale: true }); });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    const onMove = (p: MouseEventParams<Time>) => {
      const pb = plusRef.current, pt = p.point, h0 = chart.panes()[0]?.getHeight() ?? 0;
      if (pb && pt && p.sourceEvent && toolRef.current === 'none' && pt.y >= 8 && pt.y <= h0 - 8) {
        const pr = candleRef.current?.coordinateToPrice(pt.y);
        if (pr != null && pr > 0) {
          if (plusHide.current) { clearTimeout(plusHide.current); plusHide.current = null; }
          const price = pr >= 1 ? Math.round(pr * 100) / 100 : Math.round(pr * 10000) / 10000;
          const x = chart.timeScale().width() - (phone ? 30 : 22);
          plusAt.current = { x, y: pt.y, price };
          pb.style.left = `${x}px`;
          pb.style.top = `${pt.y - (phone ? 13 : 9)}px`;
          pb.style.display = 'grid';
          pb.title = `Add alert at ${price}`;
        }
      } else if (pb && !pt && !plusHide.current) {
        plusHide.current = setTimeout(() => { plusHide.current = null; if (!plusHold.current) pb.style.display = 'none'; }, phone ? 4000 : 250);
      }
      if (!p.time) {
        setHover(h => (h.bar ? { bar: null, marks: [] } : h));
        // The pointer left this chart: clear the others. (Programmatic crosshairs fire no event.)
        if (!p.point && syncRef.current && !applyingRemote.current) busRef.current.emitCross(idRef.current, null);
        return;
      }
      const t = p.time as number;
      const b = barsRef.current.find(x => x.t === t) ?? null;
      const marks = marksByTime.current.get(t) ?? [];
      // Only re-render when the bar under the cursor changes (setData fires crosshair moves too).
      setHover(h => (h.bar === b && h.marks.length === marks.length ? h : { bar: b, marks }));
      // Only a real pointer move is shared, never a data update or another pane's crosshair.
      if (p.sourceEvent && syncRef.current && !applyingRemote.current) busRef.current.emitCross(idRef.current, { t, span: spanRef.current });
    };
    chart.subscribeCrosshairMove(onMove);
    // Double-click a study's line → its settings; a CTT built-in → the Indicators dialog.
    const onDbl = (p: MouseEventParams<Time>) => {
      if (toolRef.current !== 'none' || !p.point || !p.hoveredSeries) return;
      if ((p.paneIndex ?? 0) === 0 && layerRef.current?.find(p.point.x, p.point.y)) return;
      const uid = studyBySeries.current.get(p.hoveredSeries);
      if (uid) editRef.current(uid);
      else if (cttSeries.current.has(p.hoveredSeries)) openIndRef.current();
    };
    chart.subscribeDblClick(onDbl);
    return () => {
      chart.unsubscribeCrosshairMove(onMove); chart.unsubscribeDblClick(onDbl); chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      wmRef.current?.detach(); wmRef.current = null;
      axisRef.current?.stop(); axisRef.current = null;
      chart.remove(); chartRef.current = null; candleRef.current = null; extraRef.current = []; linesRef.current = []; alertLines.current = [];
    };
  }, []);

  useEffect(() => { axisRef.current?.reset(); }, [sym, tf, scaleMode]);

  // Another pane's crosshair: show ours at the same moment (latest bar at or before it).
  useEffect(() => bus.onCross((from, ev) => {
    if (from === id) return;
    const chart = chartRef.current, main = candleRef.current;
    if (!chart || !main) return;
    applyingRemote.current = true;
    try {
      const arr = barsRef.current;
      let k = -1;
      if (ev) {
        const end = ev.t + ev.span;
        let lo = 0, hi = arr.length - 1;
        while (lo <= hi) { const mid = (lo + hi) >> 1; if (arr[mid].t <= end) { k = mid; lo = mid + 1; } else hi = mid - 1; }
      }
      if (k < 0) { chart.clearCrosshairPosition(); setHover(h => (h.bar ? { bar: null, marks: [] } : h)); return; }
      const b = arr[k];
      chart.setCrosshairPosition(b.c, b.t as UTCTimestamp, main);
      const marks = marksByTime.current.get(b.t) ?? [];
      setHover(h => (h.bar === b && h.marks.length === marks.length ? h : { bar: b, marks }));
    } catch { /* chart mid-rebuild */ } finally {
      applyingRemote.current = false;
    }
  }), [bus, id]);

  // Time left in the candle, under the last price on the axis. Redrawn each second in this browser only (no requests).
  const countdownRef = useRef<CountdownLabel | null>(null);
  useEffect(() => {
    const tick = () => {
      const b = barsRef.current[barsRef.current.length - 1], now = new Date();
      const day = getMarketDay(now);
      const left = !b || tf === 'W' ? null : secondsLeft(now.getTime(), TF_MIN[tf], { crypto: CRYPTO.test(sym), ext, trading: day.isTradingDay, close: day.status === 'early-close' ? 780 : 960 });
      countdownRef.current?.set(left == null ? '' : clockText(left), b && b.c >= b.o ? pal.chart.candleUp : pal.chart.candleDown);
    };
    tick();
    return poll(tick, 1000);
  }, [sym, tf, ext, pal, chartGen]);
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
    const countdown = new CountdownLabel(() => barsRef.current[barsRef.current.length - 1]?.c ?? null);
    main.attachPrimitive(countdown);
    countdownRef.current = countdown;
    layerRef.current = layer; candleRef.current = main; shapesRef.current = shapes; topShapesRef.current = top;
    vpRef.current = null;
    markersRef.current = createSeriesMarkers(main, []);
    setChartGen(g => g + 1);
    return () => {
      linesRef.current = []; alertLines.current = [];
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
    // Candles: blue up, gray down (owner, 1 Dec 2026). Signal marks and price text keep green / red.
    else if (chartType === 'bars') candle.applyOptions({ upColor: c.candleUp, downColor: c.candleDown });
    else candle.applyOptions({ upColor: hollow ? 'rgba(0,0,0,0)' : c.candleUp, downColor: c.candleDown, borderUpColor: c.candleUp, borderDownColor: c.candleDown, wickUpColor: c.candleUp, wickDownColor: c.candleDown });
  }, [pal, chartType, chartGen]);

  // Price scale: normal / log / percent, auto-fit. Comparing tickers forces percent.
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const mode = compares.length || scaleMode === 'pct' ? PriceScaleMode.Percentage : scaleMode === 'log' ? PriceScaleMode.Logarithmic : PriceScaleMode.Normal;
    chart.priceScale('right', 0).applyOptions({ mode, autoScale });
    manualYRef.current = false;
    // Indicator panes keep their own plain scale.
    chart.panes().forEach((_, i) => { if (i > 0) chart.priceScale('right', i).applyOptions({ mode: PriceScaleMode.Normal, autoScale: true }); });
  }, [scaleMode, autoScale, compares.length, chartGen, studies, toggles.rmve, toggles.rmv]);

  // Draw everything whenever data or settings change.
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current;
    if (!chart || !candle) return;
    const c = pal.chart;
    const lk = (key: string, color: string) => restyle(color, look[key]);
    // A level's line is fainter than its name, unless its colour was chosen.
    const lineOf = (key: string, color: string) => (look[key] ? lk(key, color) : fade(color, LINE_FADE));
    // Series from a chart that has since been torn down (dev double-mount, pane remount) are gone already.
    for (const s of extraRef.current) { try { chart.removeSeries(s); } catch { /* not on this chart */ } }
    extraRef.current = [];
    studyBySeries.current = new Map();
    cttSeries.current = new Set();
    for (const l of linesRef.current) { try { candle.removePriceLine(l); } catch { /* not on this series */ } }
    linesRef.current = [];
    alertLines.current = [];
    chart.timeScale().applyOptions({ timeVisible: !isDaily, secondsVisible: false });

    const axisLabels: { price: number; color: string; title: string; col?: 0 | 1; zone?: boolean }[] = [];   // level names, drawn right of the last bar
    const dayExt: { price: number; color: string; title: string }[] = [];   // HOD / LOD: full-width lines with their own price tag
    const T = (ms: number) => toChartTime(ms, isDaily);
    // `view` is empty until bars for this ticker and timeframe arrive, and strictly ordered.
    const reloaded = view.map(b => ({ ...b, t: T(b.t) as number }));
    const prevFirst = barsRef.current[0]?.t, prevRange = chart.timeScale().getVisibleLogicalRange();
    /* Keep the live-tick candle over a reload's (owner, 1 Dec 2026: "the chart is kind of twitching" on the iPad):
       the 15 s bar reload lags the 1 s ticks, so it pulled the forming candle back and the next tick pushed it on,
       re-scaling the price axis twice a reload. The ticked bar wins at its own time, or is appended when the
       reload doesn't have it yet. Every ticked candle since, not only the newest (lib/chart/liveTail).
       So `shown` can run past `view` and everything in `calc`: read those with ?. (3 Dec 2026: this crashed the iPad) */
    const shown = joinLive(reloaded, liveTailRef.current, `${sym}|${tf}`, Date.now());
    barsRef.current = shown;
    /* Flow: every candle takes the trend's colour, the ones against it dimmer. */
    const flowNow = flowOut?.dir[flowOut.dir.length - 1] ?? 0;
    const flowColor = (d: number, o: number, x: number) => { const k = !d ? c.candleDown : d > 0 ? c.up : c.down, col = d && (x - o) * d < 0 ? tint(k, 0.55) : k; return { color: col, borderColor: col, wickColor: col }; };
    flowPaint.current = flowOut ? (o, x) => flowColor(flowNow, o, x) : null;
    const src = chartType === 'ha' ? heikinAshi(shown) : shown;
    if (chartType === 'line' || chartType === 'area' || chartType === 'baseline') {
      if (chartType === 'baseline' && shown.length) candle.applyOptions({ baseValue: { type: 'price', price: prevClose ?? shown[0].c } });
      candle.setData(src.map(b => ({ time: b.t as UTCTimestamp, value: b.c })) as never);
    } else {
      // VPCI's coil bars take its colour (the Pine's barcolor); every other bar keeps the chart's.
      const bc = flowOut ? null : vpciOut?.barColor;
      if (flowOut) candle.setData(src.map((b, i) => ({ time: b.t as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c, ...flowColor(flowOut.dir[i] ?? flowNow, b.o, b.c) })) as never);
      else candle.setData(src.map((b, i) => (bc?.[i]
        ? { time: b.t as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c, color: bc[i], borderColor: bc[i], wickColor: bc[i] }
        : { time: b.t as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c })) as never);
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

    // Volume in its own pane under the price (owner, 1 Dec 2026), candle colours, with its 20-bar average.
    if (toggles.vol) {
      const vol = chart.addSeries(HistogramSeries, { priceFormat: { type: 'volume' }, lastValueVisible: true, priceLineVisible: false }, 1);
      vol.setData(shown.map(b => ({ time: b.t as UTCTimestamp, value: b.v, color: b.c >= b.o ? lk('volU', c.candleUp) : lk('volD', c.candleDown) })));
      const va = chart.addSeries(LineSeries, { color: lk('volA', 'rgba(34,197,94,0.85)'), lineWidth: look.volA?.w ?? 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: { type: 'volume' } }, 1);
      const vs: number[] = [];
      va.setData(shown.flatMap((b, i) => { vs.push(b.v); if (vs.length > 20) vs.shift(); return i < 19 ? [] : [{ time: b.t as UTCTimestamp, value: vs.reduce((x, y) => x + y, 0) / 20 }]; }));
      extraRef.current.push(vol, va);
    }

    const shapes: Shape[] = [];
    const topShapes: Shape[] = [];
    // Pre- and post-market bars sit on a faintly shaded background, so the session reads at a glance.
    if (!isDaily && !CRYPTO.test(sym)) {   // crypto trades round the clock: no session shading
      const ext = view.flatMap((b, i) => { const k = etClock(b.t); return !inRth(k.date, k.mins) ? [{ t: shown[i].t, color: c.ext }] : []; });
      if (ext.length) shapes.push({ kind: 'cols', pts: ext });
    }
    // Gap shading (lib/chart/gaps) removed 22 Dec 2026 (owner: "ditch the gaps background too"); the `gaps` toggle stays only for saved charts.
    const marks: SeriesMarker<Time>[] = [];
    const mbt = new Map<number, string[]>();
    const addMarkTip = (t: number, tip: string) => mbt.set(t, [...(mbt.get(t) ?? []), tip]);

    if (flowOut && shown.length) {
      const f = flowOut, n = Math.min(view.length, shown.length), lastT = shown[shown.length - 1].t, hue = (up: boolean) => (up ? c.up : c.down);
      const ls = chart.addSeries(LineSeries, { lineWidth: 2, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
      // A segment takes the colour of the point it leaves from: clear at a flip, so the two trends don't join.
      ls.setData(shown.slice(0, n).flatMap((b, i) => (f.line[i] == null ? [] : [{ time: b.t as UTCTimestamp, value: f.line[i] as number, color: i + 1 < n && f.dir[i + 1] !== f.dir[i] ? 'rgba(0,0,0,0)' : hue(f.dir[i] > 0) }])));
      extraRef.current.push(ls);
      cttSeries.current.add(ls);
      let run: { t: number; a: number; b: number; color: string }[] = [];
      for (let i = 0; i < n; i++) {
        if (i && f.dir[i] !== f.dir[i - 1] && run.length) { shapes.push({ kind: 'band', pts: run }); run = []; }
        if (f.line[i] != null) run.push({ t: shown[i].t, a: f.line[i] as number, b: shown[i].c, color: tint(hue(f.dir[i] > 0), 0.08) });
      }
      if (run.length) shapes.push({ kind: 'band', pts: run });
      for (const z of nearZones(f, shown[shown.length - 1].c)) {
        shapes.push({ kind: 'rect', t1: shown[z.origin].t, t2: lastT, p1: z.lo, p2: z.hi, color: tint(hue(z.demand), 0.16) });
        axisLabels.push({ price: (z.lo + z.hi) / 2, color: hue(z.demand), title: z.demand ? 'Demand' : 'Supply' });
      }
      f.shifts.forEach((x, i) => {
        marks.push({ time: shown[x.i].t as UTCTimestamp, position: x.up ? 'belowBar' : 'aboveBar', shape: x.up ? 'arrowUp' : 'arrowDown', color: hue(x.up), text: i === f.shifts.length - 1 ? (x.up ? 'Shift up' : 'Shift down') : '', size: 0.8 });
        addMarkTip(shown[x.i].t, `Shift ${x.up ? 'up' : 'down'}: closed through the trend line. Tested 2022-26: about a coin flip on its own.`);
      });
      f.breaks.forEach((x, i) => {
        topShapes.push({ kind: 'seg', t1: shown[x.from].t, p1: x.p, t2: shown[x.at].t, p2: x.p, color: tint(hue(x.up), 0.7), width: 1, dash: SMALL_DASH });
        marks.push({ time: shown[x.at].t as UTCTimestamp, position: x.up ? 'aboveBar' : 'belowBar', shape: 'circle', color: hue(x.up), text: i === f.breaks.length - 1 ? 'Break' : '', size: 0.4 });
        addMarkTip(shown[x.at].t, `Break: first close past the last swing ${x.up ? 'high' : 'low'} (${x.p.toFixed(2)}) since the shift.`);
      });
      const paneKey = `${chart.panes().length}|${toggles.vol}|flow`, saved = readPaneSizes()[paneKey];
      paneKeyRef.current = paneKey;
      const fit = Array.isArray(saved) && saved.length === chart.panes().length && saved.every(x => typeof x === 'number' && x > 0);
      chart.panes().forEach((p, i) => p.setStretchFactor(fit ? saved[i] * 100 : i === 0 ? 12 : 1));
      if (phone) { fixSubPanes(); requestAnimationFrame(fixSubPanes); }
      measurePane0();
    }
    if (calc && !flowOut) {
      // EMA Clouds: invisible lines keep the clouds inside the auto-scale (as Pine's plots do).
      for (const [ci, cl] of calc.clouds.entries()) {
        const up = lk(`c${ci}u`, `${cl.spec.bull}1a`), dn = lk(`c${ci}d`, `${cl.spec.bear}1a`);   // 90% transparent (owner, 3 Dec 2026)
        const pts: { t: number; a: number; b: number; color: string }[] = [];
        for (let i = 0; i < shown.length; i++) {
          const a = cl.short[i], b = cl.long[i];
          if (a == null || b == null) continue;
          pts.push({ t: shown[i].t, a, b, color: a >= b ? up : dn });
        }
        shapes.push({ kind: 'band', pts });
        for (const arr of [cl.short, cl.long]) {
          const ls = chart.addSeries(LineSeries, { color: 'rgba(0,0,0,0)', lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
          ls.setData(shown.flatMap((b, i) => (arr[i] == null ? [] : [{ time: b.t as UTCTimestamp, value: arr[i] as number }])));
          extraRef.current.push(ls);
          cttSeries.current.add(ls);
        }
      }

      // OR & Period Levels: today's lines from the open, the OR box, the signal marks.
      if (calc.or?.today) {
        const d = calc.or.today;
        const lastT = shown[shown.length - 1].t;
        const di = view.findIndex(b => etClock(b.t).date === d.date);
        const dayStart = di >= 0 ? shown[di].t : lastT;
        // No fill between ORH and ORL (owner, 22 Dec 2026: "remove the color for opening range too"); their lines stay.
        for (const l of levelLines(d)) {
          const part = l.kind === 'pm' ? (l.name.startsWith('PMH') ? 'orPH' : 'orPL') : l.kind === 'atr' ? 'orA' : 'orL';
          const base = l.kind === 'pm' ? (l.name.startsWith('PMH') ? 'rgba(8,153,129,0.75)' : 'rgba(242,54,69,0.75)') : l.kind === 'atr' ? 'rgba(179,157,219,0.75)' : c.level, color = lk(part, base);
          topShapes.push({ kind: 'seg', t1: dayStart, p1: l.price, t2: lastT, p2: l.price, color: lineOf(part, base), width: look[part]?.w ?? 1, dash: SMALL_DASH });
          axisLabels.push({ price: l.price, color, title: l.name });
        }
        /* HOD / LOD (owner, 11 Dec 2026): today's regular-hours high and low so far, from the bar that made it to now. A level
           already labelled at the same price gets "/HOD" added instead of a second tag. */
        {
          let hi: { p: number; t: number } | null = null, lo: { p: number; t: number } | null = null;
          for (const b of view) {
            const k = etClock(b.t);
            if (k.date !== d.date || !inRth(k.date, k.mins)) continue;
            if (!hi || b.h > hi.p) hi = { p: b.h, t: b.t };
            if (!lo || b.l < lo.p) lo = { p: b.l, t: b.t };
          }
          // A faint dashed line all the way across, with its price on the scale (owner, 11 Dec 2026: "should go all the way across and
          // label on price scale").
          for (const [x, name, base] of [[hi, 'HOD', 'rgba(61,220,151,0.75)'], [lo, 'LOD', 'rgba(240,86,106,0.75)']] as const) if (x) dayExt.push({ price: x.p, color: base, title: name });
        }
        const MARK: Record<OrMark['kind'], { pos: 'aboveBar' | 'belowBar'; shape: 'arrowUp' | 'arrowDown' | 'circle'; color: string; text: string }> = {
          ORB_UP: { pos: 'belowBar', shape: 'circle', color: lk('orbU', '#22d3ee'), text: '' }, ORB_DN: { pos: 'aboveBar', shape: 'circle', color: lk('orbD', '#fb923c'), text: '' },   // no label, small dot (owner, 4 Dec 2026: "distracting"); the hover says ORB
          BREAK_UP: { pos: 'belowBar', shape: 'arrowUp', color: c.up, text: 'Break' }, FAIL_DN: { pos: 'aboveBar', shape: 'arrowDown', color: c.down, text: 'Fail' },
          BREAK_DN: { pos: 'aboveBar', shape: 'arrowDown', color: c.down, text: 'Break' }, FAIL_UP: { pos: 'belowBar', shape: 'arrowUp', color: c.up, text: 'Fail' },
          SPRING: { pos: 'belowBar', shape: 'arrowUp', color: 'rgba(132,204,22,0.7)', text: '' }, REJECT: { pos: 'aboveBar', shape: 'arrowDown', color: 'rgba(217,70,239,0.7)', text: '' },
        };
        for (const m of calc.or.marks) {
          const s = MARK[m.kind], t = T(m.t);
          if (!timeSet.has(t)) continue;
          /* The opening-range break is a small star, not a dot (owner, 9 Dec 2026). The library's marks have no star, so it is
             drawn as text under the bar's low (up) or over its high (down); the hover still says ORB. */
          if (m.kind === 'ORB_UP' || m.kind === 'ORB_DN') {
            const bar = shown.find(b => b.t === t);
            if (bar) { topShapes.push({ kind: 'glyph', t, p: m.kind === 'ORB_UP' ? bar.l : bar.h, text: '★', color: s.color, below: m.kind === 'ORB_UP', size: 13 }); addMarkTip(t, m.tip); }
            continue;
          }
          marks.push({ time: t, position: s.pos, shape: s.shape, color: s.color, text: s.text, size: s.shape === 'circle' ? 0.2 : 0.8 });
          addMarkTip(t, m.tip);
        }
      }

      /* ORB & Targets (lib/chart/orb, owner 26 Dec 2026): the 30-minute range and its middle, an arrow on each break, the targets
         it reached and, today, the next one. Names for the latest day only. */
      for (const d of calc.orb) {
        const today = d === calc.orb[calc.orb.length - 1] && etClock(view[view.length - 1].t).date === d.date;
        const a = T(d.t0), z = T(d.t1), H = 'rgba(232,185,49,0.85)', M = 'rgba(232,185,49,0.45)', U = 'rgba(61,220,151,0.75)', D = 'rgba(240,86,106,0.75)';
        for (const [p, part, base, name] of [[d.hi, 'orbH', H, '30m high'], [d.lo, 'orbH', H, '30m low'], [d.mid, 'orbM', M, '30m mid']] as const) {
          topShapes.push({ kind: 'seg', t1: a, p1: p, t2: z, p2: p, color: lineOf(part, base), width: look[part]?.w ?? 1, dash: part === 'orbM' ? SMALL_DASH : undefined });
          if (today) axisLabels.push({ price: p, color: lk(part, base), title: name });
        }
        for (const k of d.breaks) {
          const t = T(k.t), part = k.up ? 'orbTU' : 'orbTD', base = k.up ? U : D;
          if (timeSet.has(t)) {
            marks.push({ time: t, position: k.up ? 'belowBar' : 'aboveBar', shape: k.up ? 'arrowUp' : 'arrowDown', color: lk(part, base), text: '', size: 0.8 });
            addMarkTip(t, k.tip);
          }
          for (const x of k.targets) {
            const next = x.hit == null;
            if (next && (!today || k.end != null)) continue;
            topShapes.push({ kind: 'seg', t1: T(x.from), p1: x.price, t2: T(x.hit ?? d.t1), p2: x.price, color: lineOf(part, base), width: look[part]?.w ?? 1, dash: next ? SMALL_DASH : undefined });
            if (next) axisLabels.push({ price: x.price, color: lk(part, base), title: `Target ${x.n}` });
          }
        }
      }

      // SOXL / SOXS likely high and low (lib/chart/dayRange, owner 26 Dec 2026): two dashed lines from 10:00, set once.
      if (calc.range) for (const [p, name] of [[calc.range.high, 'Likely high'], [calc.range.low, 'Likely low']] as const) {
        const base = light ? 'rgba(13,148,136,0.9)' : 'rgba(45,212,191,0.8)';
        topShapes.push({ kind: 'seg', t1: T(calc.range.t0), p1: p, t2: T(calc.range.t1), p2: p, color: lineOf('rng', base), width: look.rng?.w ?? 1, dash: [6, 4] });
        axisLabels.push({ price: p, color: lk('rng', base), title: name });
      }

      const snap = (ms: number) => isDaily ? T(ms) : T(Math.floor(ms / (TF_MIN[tf] * 60_000)) * TF_MIN[tf] * 60_000);
      // 1:55 break: "1:55" over the bar holding the 3:55 ET minute when it rose, under it when it fell.
      if (closeOut) for (const m of closeOut) {
        const t = snap(m.t), bar = timeSet.has(t) ? shown.find(b => b.t === t) : undefined;
        if (!bar) continue;
        const up = m.pct > 0;
        topShapes.push({ kind: 'glyph', t, p: up ? bar.h : bar.l, text: '1:55', color: up ? c.up : c.down, below: !up, size: 10 });
        addMarkTip(t, m.tip);
      }

      // RMVE pane.
      let pane = toggles.vol ? 2 : 1;
      if (toggles.rmve) {
        const rme = chart.addSeries(LineSeries, { lineWidth: look.rm1?.w ?? 1, priceLineVisible: false, lastValueVisible: true, priceFormat: { type: 'price', precision: 1, minMove: 0.1 } }, pane);
        rme.setData(shown.flatMap((b, i) => {
          const v = calc.rme[i];
          if (v == null) return [];
          const prev = i > 0 ? calc.rme[i - 1] : null;
          const rising = prev != null && v > prev;
          return [{ time: b.t as UTCTimestamp, value: v, color: v >= 0 ? (rising ? lk('rm1', c.up) : lk('rm2', '#5b7cfa')) : (rising ? lk('rm3', '#e8b931') : lk('rm4', c.down)) }];
        }));
        for (const [p, col, st] of [[0, c.border, LineStyle.Solid], [70, 'rgba(240,86,106,0.4)', LineStyle.Dashed], [-70, 'rgba(61,220,151,0.4)', LineStyle.Dashed]] as const) {
          rme.createPriceLine({ price: p, color: col, lineStyle: st, lineWidth: 1, axisLabelVisible: false });
        }
        const bg = new ShapesPrimitive('bottom');
        rme.attachPrimitive(bg);
        bg.set([{ kind: 'cols', pts: shown.flatMap((b, i) => (calc.regime[i]?.squeeze ? [{ t: b.t, color: 'rgba(155,89,182,0.10)' }] : calc.regime[i]?.expansion ? [{ t: b.t, color: 'rgba(230,126,34,0.045)' }] : [])) }]);
        const rmeMarks: SeriesMarker<Time>[] = [];
        calc.regime.forEach((r, i) => {
          if (r.breakout && calc.rme[i] != null) {
            rmeMarks.push({ time: shown[i].t as UTCTimestamp, position: 'atPriceMiddle', price: calc.rme[i] as number, shape: r.breakout === 1 ? 'arrowUp' : 'arrowDown', color: r.breakout === 1 ? c.up : c.down, size: 0.7 });
            addMarkTip(shown[i].t, r.live);
          }
        });
        createSeriesMarkers(rme, rmeMarks);
        extraRef.current.push(rme);
        cttSeries.current.add(rme);
        pane++;
      }
      if (toggles.rmv) {
        const rmv = chart.addSeries(LineSeries, { lineWidth: look.rv1?.w ?? 1, priceLineVisible: false, priceFormat: { type: 'price', precision: 1, minMove: 0.1 } }, pane);
        rmv.setData(shown.flatMap((b, i) => {
          const v = calc.rmv[i];
          return v == null ? [] : [{ time: b.t as UTCTimestamp, value: v, color: v <= 20 ? lk('rv1', '#d16bf7') : v >= 70 ? lk('rv3', '#f08a4b') : lk('rv2', '#5b9cf6') }];
        }));
        for (const [p, col] of [[20, 'rgba(209,107,247,0.45)'], [10, 'rgba(209,107,247,0.22)'], [5, 'rgba(209,107,247,0.22)'], [70, 'rgba(240,138,75,0.45)']] as const) {
          rmv.createPriceLine({ price: p, color: col, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false });
        }
        extraRef.current.push(rmv);
        cttSeries.current.add(rmv);
      }
      // Library indicators: overlays on the price pane, the rest one pane each.
      const times = shown.map(b => b.t);
      for (const { st, out } of studyOut) {
        if (!out) continue;
        const r = drawStudy(chart, st, out, times, pane, light);
        for (const tp of r.tips) addMarkTip(tp.t, tp.tip);
        extraRef.current.push(...r.series);
        for (const s of r.series) studyBySeries.current.set(s, st.uid);
        if (r.usedPane) pane++;
      }
      /* Every rebuild re-applies the owner's saved sizes for this set of panes (savePaneSizes), else
         the default: a tall price pane, each pane under it about a twelfth of it (owner, 30 Nov 2026,
         from the owner's own screenshot). */
      const paneKey = `${chart.panes().length}|${toggles.vol}|${toggles.rmve}|${toggles.rmv}|${studies.map(x => x.id).join(',')}`;
      paneKeyRef.current = paneKey;
      const saved = readPaneSizes()[paneKey];
      const fit = Array.isArray(saved) && saved.length === chart.panes().length && saved.every(x => typeof x === 'number' && x > 0);
      chart.panes().forEach((p, i) => p.setStretchFactor(fit ? saved[i] * 100 : i === 0 ? 12 : 1));
      if (phone) { fixSubPanes(); requestAnimationFrame(fixSubPanes); }   // fixed heights; the second pass once the library has laid them out
      measurePane0();
    }

    // BDRD: dots as markers, levels as lines (active ones with an axis label), the weekly green line.
    if (bdrdOut && !flowOut && shown.length) {
      const lastT = shown[shown.length - 1].t, firstT = shown[0].t;
      const BD = lk('bd', '#2b5bf9'), RD = lk('rd', '#ef4444');
      for (const d of bdrdOut.baseDots) {
        if (!d.visible) continue;
        const t = T(d.t);
        if (!timeSet.has(t)) continue;
        marks.push({ time: t as UTCTimestamp, position: d.kind === 'BD' ? 'belowBar' : 'aboveBar', shape: 'circle', color: d.kind === 'BD' ? BD : RD, size: 0.7 });
        addMarkTip(t, d.tip);
      }
      for (const d of bdrdOut.mtfDots) {
        if (!d.visible) continue;
        const t = T(d.t);
        if (!timeSet.has(t)) continue;
        marks.push({ time: t as UTCTimestamp, position: d.kind === 'BD' ? 'belowBar' : 'aboveBar', shape: 'circle', color: d.kind === 'BD' ? (look.bd ? BD : 'rgba(96,165,250,0.75)') : look.rd ? RD : 'rgba(248,113,113,0.75)', size: 0.4 });
        addMarkTip(t, d.tip);
      }
      // Live levels only: an ended one was a line with no name (owner, 22 Dec 2026: "theres a green line with no label"). Its dot stays.
      for (const l of bdrdOut.levels) {
        if (!l.visible || !l.active) continue;
        const t1 = Math.max(firstT, T(l.fromT)), t2 = l.toT != null ? Math.min(lastT, T(l.toT)) : lastT;
        if (t2 < t1) continue;
        /* Colour by where price is (owner, 21 Dec 2026): an RD turns GREEN while price is above it and is red again back under it;
           a BD turns RED while price is below it. Live levels read the last price; old (ended) lines keep how they ended. */
        const px = shown[shown.length - 1].c;
        const through = l.active ? (l.kind === 'RD' ? px > l.price : px < l.price) : l.broken;
        const flip = through ? (l.kind === 'RD' ? 'rgba(34,197,94,0.9)' : 'rgba(239,68,68,0.9)') : null;
        const part = l.kind === 'BD' ? 'bd' : 'rd', base = l.kind === 'BD' ? 'rgba(43,91,249,0.9)' : 'rgba(239,68,68,0.9)', col = flip ?? lk(part, base);
        topShapes.push({ kind: 'seg', t1, p1: l.price, t2, p2: l.price, color: flip ? fade(flip, LINE_FADE) : lineOf(part, base), width: l.active ? 1.5 : 1, dash: SMALL_DASH });
        if (l.active) axisLabels.push({ price: l.price, color: col, title: l.label === '' ? '' : levelName(l.price, px, l.group ?? [l.tf]), col: 1 });
      }
      const g = bdrdOut.glb;
      if (g?.visible) {
        topShapes.push({ kind: 'seg', t1: Math.max(firstT, T(g.fromT)), p1: g.price, t2: lastT, p2: g.price, color: lk('glb', 'rgba(34,197,94,0.85)'), width: 1, dash: SMALL_DASH });
        axisLabels.push({ price: g.price, color: lk('glb', 'rgba(34,197,94,0.85)'), title: g.label || 'GLB', col: 1 });
      }
      /* The strongest support and resistance (the right panel's BDRD summary), marked on the chart
         as a shaded band with edge lines across the whole view (owner, 30 Nov 2026). A one-level
         zone gets a thin band so it still reads as a zone. */
      const lastPx = shown[shown.length - 1].c;
      const zBase = (bdrdOut.levels ?? []).filter(l => l.active && l.scope === 'base').map(l => ({ price: l.price, broken: l.broken }));
      const zs = bdrdZones(bdrdOut.cluster ?? [], zBase, tf, lastPx, calc?.or?.today?.atr ?? null);
      /* A zone price breaks through flips (owner, 1 Dec 2026): broken resistance stays on the chart as
         support (blue), broken support as resistance (red) — even when it is no longer the strongest
         on its new side — until price crosses back. One flipped zone per side, per ticker and timeframe. */
      const key = `${sym}|${tf}`;
      if (zoneMem.current.key !== key) zoneMem.current = { key, res: null, sup: null, flipRes: null, flipSup: null };
      const mem = zoneMem.current;
      const same = (a: { lo: number; hi: number } | null, b: { lo: number; hi: number } | null) => !!a && !!b && Math.abs(a.lo - b.lo) < 1e-9 && Math.abs(a.hi - b.hi) < 1e-9;
      if (mem.res && lastPx > mem.res.hi && !same(mem.res, zs.support)) mem.flipSup = mem.res;          // resistance broken → support
      if (mem.sup && lastPx < mem.sup.lo && !same(mem.sup, zs.resistance)) mem.flipRes = mem.sup;       // support broken → resistance
      if (mem.flipSup && lastPx < mem.flipSup.lo) mem.flipSup = null;   // crossed back: it is resistance again (or gone)
      if (mem.flipRes && lastPx > mem.flipRes.hi) mem.flipRes = null;
      if (zs.resistance) mem.res = { lo: zs.resistance.lo, hi: zs.resistance.hi, tfs: zs.resistance.tfs };
      if (zs.support) mem.sup = { lo: zs.support.lo, hi: zs.support.hi, tfs: zs.support.tfs };
      const bands: [{ lo: number; hi: number; tfs: string[] } | null, string, 'RES' | 'SUP'][] = [
        [zs.resistance, '240,86,106', 'RES'], [zs.support, '59,130,246', 'SUP'],
        [same(mem.flipRes, zs.resistance) ? null : mem.flipRes, '240,86,106', 'RES'], [same(mem.flipSup, zs.support) ? null : mem.flipSup, '59,130,246', 'SUP'],
      ];
      for (const [z, rgb, name] of bands) {
        if (!z) continue;
        /* Edges only, no fill (owner, 22 Dec 2026: "ditch the background color for support / resistance except for opening range"). The name sits on
           the edge nearest price ("shouldnt there be a line?"), with only the timeframes at that price (23 Dec 2026); a thin zone is one line,
           on that level, not two a hair apart. */
        const thin = z.hi - z.lo < lastPx * 0.0012, near = name === 'SUP' ? z.hi : z.lo;
        for (const p of thin ? [near] : [z.hi, z.lo]) topShapes.push({ kind: 'seg', t1: firstT, p1: p, t2: lastT, p2: p, color: restyle(`rgba(${rgb},${p === near ? 0.22 : 0.12})`, look[name === 'RES' ? 'zR' : 'zS']?.c ? { c: look[name === 'RES' ? 'zR' : 'zS'].c } : undefined), width: 1 });
        axisLabels.push({ price: near, color: `rgba(${rgb},0.95)`, title: zoneName(name, tfsAt(bdrdOut.cluster ?? [], zBase, tf, near)), col: 1, zone: true });
      }
    }

    // GEX: one colour for all three, so they never read as an order level or a BD / RD. A wall price went through today: green up, red down (owner, 23 Dec 2026).
    if (gexKey && !flowOut && shown.length) {
      const firstT = shown[0].t, lastT = shown[shown.length - 1].t, col = light ? 'rgba(14,116,144,0.75)' : 'rgba(34,211,238,0.7)';
      const at = new Map<string, string[]>();
      const [cw, pw, , dn, up] = gexKey.split('|');
      gexKey.split('|').slice(0, 3).forEach((x, i) => { if (x) at.set(x, [...(at.get(x) ?? []), ['Call Wall', 'Put Wall', 'G Flip'][i]]); });
      for (const [x, names] of at) {
        const way = up && x === pw ? 'up' : dn && x === cw ? 'dn' : '', c = !way ? col : way === 'up' ? (light ? 'rgba(21,128,61,0.85)' : 'rgba(34,197,94,0.85)') : light ? 'rgba(185,28,28,0.85)' : 'rgba(239,68,68,0.85)';
        topShapes.push({ kind: 'seg', t1: firstT, p1: Number(x), t2: lastT, p2: Number(x), color: fade(c, LINE_FADE), width: 1, dash: SMALL_DASH });
        axisLabels.push({ price: Number(x), color: c, title: names.join(' / ') });
      }
    }

    // The Trading Desk's plan (owner, 26 Dec 2026): entry, stop, target across the chart, kept in view on intraday charts.
    if (deskPlan && shown.length) {
      const firstT = shown[0].t, lastT = shown[shown.length - 1].t;
      for (const [p, name, col] of [[deskPlan.entry, deskPlan.long ? 'Buy' : 'Short', light ? 'rgba(109,92,232,0.6)' : 'rgba(167,139,250,0.55)'], [deskPlan.stop, 'Stop', light ? 'rgba(185,28,28,0.6)' : 'rgba(248,113,113,0.55)'], [deskPlan.target, 'Target', light ? 'rgba(21,128,61,0.6)' : 'rgba(74,222,128,0.55)']] as const) {   // light and finely dashed (owner, 26 Dec 2026)
        topShapes.push({ kind: 'seg', t1: firstT, p1: p, t2: lastT, p2: p, color: col, width: 1, dash: [3, 3] });
        axisLabels.push({ price: p, color: fade(col, 1.5), title: name });   // the words a little stronger, to stay readable
      }
      if (!isDaily && shown.length > 1) {   // an invisible line from stop to target keeps both inside the auto-scale
        const ls = chart.addSeries(LineSeries, { color: 'rgba(0,0,0,0)', lineWidth: 1, lastValueVisible: false, priceLineVisible: false, crosshairMarkerVisible: false });
        ls.setData([{ time: shown[shown.length - 2].t as UTCTimestamp, value: deskPlan.stop }, { time: lastT as UTCTimestamp, value: deskPlan.target }]);
        extraRef.current.push(ls);
        cttSeries.current.add(ls);
      }
    }

    if (toggles.brief && !flowOut) {
      for (const l of bLevels) {
        const bc = lk('brf', light ? 'rgba(109,92,232,0.7)' : 'rgba(180,167,255,0.7)');
        linesRef.current.push(candle.createPriceLine({ price: l.price, color: bc, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: '' }));
        axisLabels.push({ price: l.price, color: bc, title: `Brief · ${l.label}` });
      }
    }
    // Drawings layer: bar times for the time ↔ logical map, OHLC for the magnet.
    const layer = layerRef.current;
    if (layer) {
      layer.bars = shown;
      layer.barLen = tf === 'D' || tf === 'W' ? tf : TF_MIN[tf];
      layer.map.set(shown.map(b => b.t), tf === 'W' ? 7 * 86400 : tf === 'D' ? 86400 : TF_MIN[tf] * 60);
      layer.update();
    }
    ohlcRef.current = new Map(shown.map(b => [b.t, [b.o, b.h, b.l, b.c] as [number, number, number, number]]));
    for (const a of alerts.alerts.filter(x => x.s === sym)) {
      // White dashed like TradingView's alert line (owner, 10 Dec 2026); dark grey on the light theme. Drag it to move the alert.
      const ac = light ? 'rgba(51,65,85,0.9)' : 'rgba(255,255,255,0.85)';
      const l = candle.createPriceLine({ price: a.price, color: ac, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: true, title: '', ...quietLabel(ac, c.bg) });   // no "Alert ↑" tag on the line (owner, 10 Dec 2026)
      linesRef.current.push(l); alertLines.current.push({ id: a.id, price: a.price, l });
    }
    // HOD / LOD: faint dashed across the whole chart, name on the line, price on the scale in its colour.
    for (const x of dayExt) linesRef.current.push(candle.createPriceLine({
      // Grey and readable (owner, 11 Dec 2026): the name on the line in light grey, a solid grey tag on the scale.
      price: x.price, color: light ? 'rgba(71,85,105,0.7)' : 'rgba(203,213,225,0.6)', lineWidth: 1, lineStyle: LineStyle.Dashed, lineVisible: true,
      axisLabelVisible: true, title: x.title, axisLabelColor: light ? '#475569' : '#64748b', axisLabelTextColor: '#ffffff',
    }));
    /* Expected-move edges (SPY / QQQ, with OR & Period Levels on): the first profit target in SMB's VIX ÷ 16 method. */
    if (emKey && !flowOut) {
      const [up, dn] = emKey.split('|').map(Number);
      for (const [p, title] of [[up, 'EM+'], [dn, 'EM−']] as const) linesRef.current.push(candle.createPriceLine({
        // Dashed, softened (owner, 11 Dec 2026 white; 14 Dec: "the EM+ or − can be lightened"): a quieter grey tag and fainter line.
        price: p, color: light ? 'rgba(51,65,85,0.45)' : 'rgba(255,255,255,0.4)', lineWidth: 1, lineStyle: LineStyle.Dashed, lineVisible: true,
        axisLabelVisible: true, title, axisLabelColor: light ? '#94a3b8' : '#94a3b8', axisLabelTextColor: '#0f172a',
      }));
    }
    /* Level names (OR / PM / ATR, BDRD, brief) as quiet text right of the last bar, the way the
       Pine scripts show them on TradingView — the price axis keeps only price, last value and alerts
       (owner, 30 Nov 2026: a tag per level made a wall down the axis). Same price → one name. */
    if (axisLabels.length && shown.length) {
      // Two columns (owner, 2 Dec 2026): the day's levels on the left, BDRD on the right. One name per price in each.
      const merged = new Map<string, { p: number; text: string; color: string; col: 0 | 1 }>();
      for (const a of axisLabels) {
        const k = `${a.col ?? 0}|${a.price.toFixed(2)}`, m = merged.get(k);
        // A Support / Resistance zone leads its tag and sets the colour: red resistance, blue support.
        if (m) { if (a.zone) { m.text = `${a.title} · ${m.text}`; m.color = a.color; } else m.text = `${m.text} · ${a.title}`; }
        else merged.set(k, { p: a.price, text: a.title, color: a.color, col: a.col ?? 0 });
      }
      /* Every level NAME is quiet text right of the last bar. The two nearest levels each way (30 Nov 2026: "two
         levels up and down") keep their PRICE on the axis, in their tint, with no name box there (owner, 1 Dec 2026:
         "ORH should be around the cross with only the price highlighted"). */
      const lastPx = shown[shown.length - 1].c, all = [...merged.values()], onAxis = [...new Map(all.map(a => [a.p.toFixed(2), a])).values()];
      const near = [
        ...onAxis.filter(a => a.p >= lastPx).sort((x, y) => x.p - y.p).slice(0, 2),
        ...onAxis.filter(a => a.p < lastPx).sort((x, y) => y.p - x.p).slice(0, 2),
      ];
      for (const a of near) if (!dayExt.some(x => x.price.toFixed(2) === a.p.toFixed(2))) linesRef.current.push(candle.createPriceLine({ price: a.p, color: a.color, lineVisible: false, axisLabelVisible: true, title: '', lineWidth: 1, ...quietLabel(a.color, c.bg) }));
      topShapes.push({ kind: 'tags', t: shown[shown.length - 1].t, items: all });
    }

    shapesRef.current?.set(shapes);
    topShapesRef.current?.set(topShapes);
    if (process.env.NODE_ENV === 'development') ((window as unknown as { __cttGlyphs?: Record<string, string[]> }).__cttGlyphs ??= {})[id] = topShapes.flatMap(x => x.kind === 'glyph' ? [x.text] : []);   // dev-only, for checks
    markersRef.current?.setMarkers(marks.sort((a, b) => (a.time as number) - (b.time as number)));
    marksByTime.current = mbt;

    if (fitNext.current && shown.length) {
      fitNext.current = false;
      const n = shown.length;
      /* A new ticker opens framed (owner, 1 Dec 2026 — skimming charts fast): as many bars as the
         pane shows at a readable ~7 px each (40-200), room on the right for the level names, and the
         price scale fitted again even if it was dragged on the last ticker. */
      // The candle size carried over from the last ticker / timeframe, else ~7 px on first load;
      // either way the view lands on the latest bars, re-centred (owner, 1 Dec 2026).
      const spacing = keepSpacing.current && keepSpacing.current > 0.5 ? keepSpacing.current : 10;   // 10 px like the intraday panes, so all panes match
      const fitBars = Math.max(10, Math.min(2000, Math.round(Math.max(60, chart.timeScale().width() - 130) / spacing)));
      let from = Math.max(0, n - (window.innerWidth < 768 ? Math.min(90, fitBars) : fitBars));
      /* Intraday opens at ONE candle size on every pane — ~10 px, the latest bars that fit (owner, 1 Dec 2026:
         "they need to match by default"). The earlier "today + previous session" framing stretched a 45m / 65m
         pane's ~14 candles across the pane while a 5m pane sat at 10 px, so side-by-side panes never matched. A
         ticker / timeframe flip still keeps the candle size the owner zoomed to (keepSpacing). */
      if (!isDaily) {
        const px = keepSpacing.current && keepSpacing.current > 0.5 ? keepSpacing.current : 10;
        from = Math.max(0, n - Math.floor(Math.max(60, chart.timeScale().width() - 130) / px));
      }
      chart.priceScale('right').applyOptions({ autoScale: true });
      manualYRef.current = false;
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
      // Right padding in pixels, not bars: ~130 px clear of the last bar, so the candles never sit
      // under the axis tags and level names (owner, 1 Dec 2026).
      const W = chart.timeScale().width(), shownBars = n - from;
      const pad = W > 200 ? Math.max(6, Math.ceil((130 * shownBars) / (W - 130))) : 6;
      chart.timeScale().setVisibleLogicalRange({ from, to: n + pad });
      fitFromRef.current = from; touchedRef.current = false;
    }
  }, [view, calc, isDaily, toggles, bLevels, alerts, sym, pal, light, tf, studyOut, chartGen, chartType, compares, compareBars, prevClose, rangeTick, barsKey, flowOut, bdrdOut, vpciOut, look, daily, emKey, gexKey, closeOut, deskPlan]);

  /* Crypto ticks in real time (owner, 1 Dec 2026: "it should be real time"): Coinbase's public
     WebSocket ticker, straight from the browser (no key, no server, no KV). Each trade updates the
     forming candle (or opens the next one) through the series' update(), coalesced to one paint per
     frame; the 10 s bars refresh keeps the full history and indicators in step. Not for weekly or
     Heikin Ashi, whose last bar can't be patched from a single price. */
  useEffect(() => {
    if (!CRYPTO.test(sym) || fixture || tf === 'W' || chartType === 'ha') return;
    const n = tf === 'D' ? 1440 : TF_MIN[tf];
    let ws: WebSocket | null = null, raf = 0, closed = false, retry: ReturnType<typeof setTimeout> | null = null;
    let pending: { t: number; p: number } | null = null;
    const flush = () => {
      raf = 0;
      const tk = pending, candle = candleRef.current, bars = barsRef.current;
      pending = null;
      if (!tk || !candle || !bars.length) return;
      const day = Math.floor(tk.t / 86400000) * 86400000, m = Math.floor((tk.t - day) / 60000);
      const time = toChartTime(n >= 1440 ? day : day + Math.floor(m / n) * n * 60000, isDaily) as number;
      const last = bars[bars.length - 1];
      if (time < last.t) return;
      const b = time === last.t ? { ...last, h: Math.max(last.h, tk.p), l: Math.min(last.l, tk.p), c: tk.p } : { t: time, o: tk.p, h: tk.p, l: tk.p, c: tk.p, v: 0 };
      if (time === last.t) bars[bars.length - 1] = b; else bars.push(b);
      liveTailRef.current = noteLive(liveTailRef.current, `${sym}|${tf}`, { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }, Date.now());
      try {
        if (chartType === 'line' || chartType === 'area' || chartType === 'baseline') candle.update({ time: time as UTCTimestamp, value: b.c } as never);
        else candle.update({ time: time as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c, ...flowPaint.current?.(b.o, b.c) } as never);
      } catch { /* series rebuilt meanwhile — the next refresh catches up */ }
    };
    const open = () => {
      ws = new WebSocket('wss://ws-feed.exchange.coinbase.com');
      ws.onopen = () => ws?.send(JSON.stringify({ type: 'subscribe', product_ids: [`${sym.slice(0, -3)}-USD`], channels: ['ticker'] }));
      ws.onmessage = ev => {
        let j: { type?: string; price?: string; time?: string };
        try { j = JSON.parse(ev.data as string); } catch { return; }
        if (j.type !== 'ticker' || !j.price || !j.time) return;
        const at = Date.parse(j.time);
        if (pending && !sameMinute(pending.t, at)) flush();
        pending = { t: at, p: Number(j.price) };
        if (!raf) raf = requestAnimationFrame(flush);
      };
      ws.onclose = () => { if (!closed) retry = setTimeout(open, 3000); };   // dropped: reconnect
    };
    open();
    return () => { closed = true; ws?.close(); if (raf) cancelAnimationFrame(raf); if (retry) clearTimeout(retry); };
  }, [sym, tf, chartType, fixture, isDaily]);

  /* Stocks tick in real time too (owner, 1 Dec 2026: "charts need to be real time"): FMP's last price once a
     second (lib/chart/liveTicks — one shared request for every pane), 4:00-20:00 ET (pre / post when extended hours show). Each tick patches the
     forming candle (or opens the next, session-anchored like the 3 / 45 / 65m bars) through update(), one paint
     per frame; the 15 s / 60 s bar reloads keep history, volume and indicators in step. */
  useEffect(() => {
    setLive(null);
    if (CRYPTO.test(sym) || fixture || tf === 'W' || chartType === 'ha') return;
    const n = TF_MIN[tf];
    let raf = 0, pending: Tick | null = null;
    // The candle takes every price; the header, legend and panel (a full redraw of the page's text) at most four times a second.
    let shownAt = 0, later: ReturnType<typeof setTimeout> | null = null;
    const show = (p: number) => {
      if (later) clearTimeout(later);
      later = null;
      const wait = shownAt + 250 - Date.now();
      if (wait > 0) { later = setTimeout(() => show(p), wait); return; }
      shownAt = Date.now();
      setLive(prev => (prev && prev.s === sym && prev.p === p ? prev : { s: sym, p }));
    };
    const flush = () => {
      raf = 0;
      const tk = pending, candle = candleRef.current, bars = barsRef.current;
      pending = null;
      if (!tk || !candle || !bars.length) return;
      const { date, mins } = etClock(tk.t), close = rthClose(date);
      if (tf === 'D') {
        const post = mins >= close && mins < 1200, pm = (mins >= 240 && mins < 570) || post ? tk.p : null;
        setPre(prev => (pm == null ? (prev ? null : prev) : prev && prev.s === sym && prev.p === pm && prev.post === post ? prev : { s: sym, p: pm, post }));
      }
      // Pre / post ticks only where the chart shows extended hours; daily candles move with the regular session only.
      if ((mins < 570 || mins >= close) && (isDaily || !ext)) return;
      if (mins < 240 || mins >= 1200) return;
      const bucketMs = isDaily ? tk.t : Math.floor(tk.t / 60000) * 60000 - (mins - bucketStart(mins, n, close)) * 60000;
      const time = toChartTime(bucketMs, isDaily) as number;
      const last = bars[bars.length - 1];
      if (time < last.t) return;
      const b = time === last.t ? { ...last, h: Math.max(last.h, tk.p), l: Math.min(last.l, tk.p), c: tk.p } : { t: time, o: tk.p, h: tk.p, l: tk.p, c: tk.p, v: 0 };
      if (time === last.t) bars[bars.length - 1] = b; else bars.push(b);
      liveTailRef.current = noteLive(liveTailRef.current, `${sym}|${tf}`, { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c }, Date.now());
      // A hole before a new candle (the tab was hidden, or a reload failed): fetch now, not at the next poll.
      if (!isDaily && time - last.t > n * 60 && Date.now() - gapAt.current > 15_000) { gapAt.current = Date.now(); loadBars(sym, tf, sigRef.current); }
      liveBarRef.current = { s: sym, tf, at: Date.now(), b: { t: b.t, o: b.o, h: b.h, l: b.l, c: b.c } };
      try {
        if (chartType === 'line' || chartType === 'area' || chartType === 'baseline') candle.update({ time: time as UTCTimestamp, value: b.c } as never);
        else candle.update({ time: time as UTCTimestamp, open: b.o, high: b.h, low: b.l, close: b.c, ...flowPaint.current?.(b.o, b.c) } as never);
      } catch { /* series rebuilt meanwhile — the next reload catches up */ }
      show(tk.p);
    };
    const unsub = subscribeTick(sym, tk => { if (pending && !sameMinute(pending.t, tk.t)) flush(); pending = tk; if (!raf) raf = requestAnimationFrame(flush); });
    return () => { unsub(); if (raf) cancelAnimationFrame(raf); if (later) clearTimeout(later); };
  }, [sym, tf, chartType, fixture, isDaily, ext, loadBars]);

  // Scroll-back: one older page at a time, until the feed has no more.
  const loadOlderRef = useRef<(() => void) | null>(null);
  const symRef = useRef(sym), tfRef = useRef(tf);
  useEffect(() => {
    symRef.current = sym; tfRef.current = tf;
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
  });

  // An anchored VWAP older than the loaded bars: page back to its start (at most 8 pages a ticker and timeframe).
  const avPages = useRef<{ k: string; n: number }>({ k: '', n: 0 });
  useEffect(() => {
    const k = `${sym}|${tf}`, first = barsRef.current[0]?.t;
    if (avPages.current.k !== k) avPages.current = { k, n: 0 };
    if (drawHidden || first == null || barsKey !== k || avPages.current.n >= 8 || older.current.loading || older.current.end) return;
    if (drawings.some(d => d.kind === 'avwap' && d.pts[0].t < first)) { avPages.current.n++; loadOlderRef.current?.(); }
  }, [bars, drawings, drawHidden, sym, tf, barsKey]);

  // Compared tickers: their bars at this timeframe, refreshed every minute (not 15 s: Webull's
  // 60-a-minute limit is shared with the dashboard).
  useEffect(() => {
    if (!compares.length) { setCompareBars({}); return; }
    let stale = false;
    const t2fix = (cs: string) => fixtureBars(cs, tf);
    const load = () => Promise.all(compares.map(cs => (fixture
      ? Promise.resolve([cs, t2fix(cs)] as const)
      : fetch(`/api/admin/chart/bars?s=${encodeURIComponent(cs)}&tf=${tf}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then((j: BarsResp | null) => [cs, j ? unpack(j.bars) : []] as const))))
      .then(rows => { if (!stale) setCompareBars(Object.fromEntries(rows)); }).catch(() => {});
    load();
    const stop = fixture ? () => {} : poll(load, pollMs.marketHours(60_000, 300_000));
    return () => { stale = true; stop(); };
  }, [compares, tf, fixture]);

  // Volume profile (library 'vp'): computed on the bars in view, redrawn as the view moves.
  const vpRef = useRef<ShapesPrimitive | null>(null);
  useEffect(() => {
    const chart = chartRef.current, candle = candleRef.current;
    if (!chart || !candle) return;
    if (!vpRef.current) { vpRef.current = new ShapesPrimitive('bottom'); candle.attachPrimitive(vpRef.current); }
    const prim = vpRef.current;
    const inst = studies.find(x => x.id === 'vp' && !x.hidden);
    if (!inst || flow || !view.length) { prim.set([]); return; }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const redraw = () => {
      const r = chart.timeScale().getVisibleLogicalRange();
      if (!r) return;
      const from = Math.max(0, Math.floor(r.from)), to = Math.min(view.length - 1, Math.ceil(r.to));
      /* Range "Today" (the default since 13 Dec 2026): the last day's regular hours on a minute chart, its pre-market
         before the open. Daily / weekly charts always use the bars on screen. */
      let use = view.slice(from, to + 1);
      if (String(inst.inputs?.range ?? 'Today') === 'Today' && !isDaily) {
        const day = etClock(view[view.length - 1].t).date;
        const of = (lo: number, hi: number) => view.filter(b => { const k = etClock(b.t); return k.date === day && k.mins >= lo && k.mins < hi; });
        const rth = of(570, rthClose(day));
        use = rth.length ? rth : of(240, 570);
      }
      /* Same row thickness on every chart (owner, 13 Dec 2026: "the width"): the range's height on screen ÷ the row height. */
      let bins = 40;
      if (use.length) {
        const yh = candle.priceToCoordinate(Math.max(...use.map(b => b.h))), yl = candle.priceToCoordinate(Math.min(...use.map(b => b.l)));
        const px = Number(inst.inputs?.rowPx ?? 12) || 12;
        if (yh != null && yl != null) bins = Math.max(4, Math.min(200, Math.round(Math.abs(yl - yh) / px)));
      }
      const out = use.length ? computeInst({ ...inst, inputs: { ...inst.inputs, bins } }, use) : null;
      prim.set(out?.profile ? [{ kind: 'profile', bins: out.profile, poc: out.poc ?? null, vah: out.vah ?? null, val: out.val ?? null, up: `${pal.chart.candleUp}3d`, down: `${pal.chart.candleDown}33`, pocColor: pal.chart.candleUp, lineColor: light ? 'rgba(71,85,105,0.7)' : 'rgba(203,213,225,0.55)' }] : []);
    };
    const onRange = () => { if (timer) clearTimeout(timer); timer = setTimeout(redraw, 60); };
    redraw();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    return () => { chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange); if (timer) clearTimeout(timer); };
  }, [studies, view, pal, chartGen, isDaily, light, flow]);

  /* The trade chips + their lines, on their own layer so the levels' redraw never wipes them (primitives 'trade').
     `items` are kept so a drag can move a chip with its line. */
  type TradeItem = { id: string; p: number; color: string; line: string; dash: number[]; qty: string; text: string; textColor: string; fill: string; pos: boolean; hover?: boolean };
  const tradeHover = useRef<string | null>(null);
  const brokerTags = useRef<{ s: ISeriesApi<SeriesType>; prim: ShapesPrimitive; items: TradeItem[] } | null>(null);
  const drawBrokerTags = useCallback(() => {
    const bt = brokerTags.current;
    if (!bt) return;
    bt.prim.set(bt.items.map(t => ({ kind: 'trade' as const, ...t, hover: t.id === tradeHover.current })));
  }, []);

  /* Open profit as the broker streams it, else at the last tick (under 20 s old), else the broker's last read. */
  const livePl = useCallback((p: { symbol: string; qty: number | null; avg: number | null; pl: number | null }): number | null => {
    const streamed = getPl(p.symbol);
    if (streamed != null) return streamed;
    const lt = liveBarRef.current;
    return lt && lt.s === p.symbol && Date.now() - lt.at < 20_000 && p.avg != null && p.qty ? (lt.b.c - p.avg) * p.qty : p.pl;
  }, []);

  useEffect(() => {
    const candle = candleRef.current;
    if (!candle || tf !== 'D' || !pre || pre.s !== sym) return;
    const col = pre.post ? '#2962ff' : '#f7931a';
    const l = candle.createPriceLine({ price: pre.p, color: col, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: true, title: pre.post ? 'Post' : 'Pre', axisLabelColor: col, axisLabelTextColor: '#ffffff' });
    return () => { try { candle.removePriceLine(l); } catch { /* series gone */ } };
  }, [pre, sym, tf, chartType, chartGen, barsKey]);

  // Paper orders + position on this ticker (lib/chart/brokerBus), redrawn when they change or the series is rebuilt.
  useEffect(() => {
    for (const x of brokerLines.current) { try { x.s.removePriceLine(x.l); } catch { /* series gone */ } }
    brokerLines.current = [];
    const candle = candleRef.current;
    if (!candle) return;
    /* TradingView's trade labels (owner, 2 Dec 2026, "similar to this"): the position is a solid box with the share
       count joined to a dark box with the open P&L in green / red; an order is an outlined tag "qty | Buy limit /
       Sell stop …" with a pointed right end on a dash-dot line. Buys and the position CTT blue, sells red. The
       library's price line carries only the solid price box on the axis; line + tag are drawn by the layer. */
    const BLUE = pal.chart.candleUp, RED = pal.chart.down;
    const soft = (hex: string, a: number) => { const m = /^#([0-9a-f]{6})$/i.exec(hex); if (!m) return hex; const n = parseInt(m[1], 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
    const FILL = light ? '#ffffff' : pal.chart.bg;
    if (!brokerTags.current || brokerTags.current.s !== candle) {
      const prim = new ShapesPrimitive('top');
      candle.attachPrimitive(prim);
      brokerTags.current = { s: candle, prim, items: [] };
    }
    const items: TradeItem[] = [];
    const add = (price: number, color: string, it: Omit<TradeItem, 'p' | 'color' | 'line' | 'fill' | 'id'>, o?: { id: string; side: string; type: string; limit: number | null; stop: number | null }) => {
      const l = candle.createPriceLine({ price, color, lineVisible: false, axisLabelVisible: true, title: '', axisLabelColor: color, axisLabelTextColor: '#ffffff' });
      brokerLines.current.push({ s: candle, price, o, l });
      items.push({ id: o?.id ?? 'pos', p: price, color, line: soft(color, 0.85), fill: FILL, ...it });
    };
    for (const o of broker.orders) {
      if (o.symbol !== sym || o.status === 'pending_cancel') continue;   // already cancelled as far as the owner is concerned
      const px = o.type === 'stop' ? o.stop : o.limit ?? o.stop;
      if (px == null) continue;   // a market order has no price to draw (and fills at once)
      const left = (o.qty ?? 0) - (o.filled ?? 0);
      const kind = o.type === 'limit' ? 'limit' : o.type === 'stop' ? 'stop' : o.type === 'stop_limit' ? 'stop limit' : o.type;
      const color = o.side === 'buy' ? BLUE : RED;
      add(px, color, { qty: String(left), text: trailing && o.type === 'stop' ? 'Trailing stop' : `${o.side === 'buy' ? 'Buy' : 'Sell'} ${kind}`, textColor: color, dash: o.type === 'stop' || o.type === 'stop_limit' ? [] : [8, 3, 2, 3], pos: false },   // stops solid (owner, 3 Dec 2026)
        { id: o.id, side: o.side, type: o.type, limit: o.limit, stop: o.stop });
    }
    const p = broker.positions.find(x => x.symbol === sym);
    if (p?.avg != null && p.qty) {
      const pl = livePl(p) ?? 0;
      add(p.avg, BLUE, { qty: `${p.qty < 0 ? '−' : ''}${Math.abs(p.qty)}`, text: `${pl >= 0 ? '+' : '−'}${Math.abs(pl).toFixed(2)} USD`, textColor: pl >= 0 ? pal.chart.up : RED, dash: [], pos: true });
    }
    brokerTags.current.items = items;
    drawBrokerTags();
  }, [broker, sym, light, pal, chartType, chartGen, barsKey, drawBrokerTags, livePl, trailing]);
  // The amount moves with every tick and every message of the broker's stream (owner, 3 Dec 2026: "slow at updating"). Straight on
  // the tag, one paint a frame: no pane re-renders for it.
  useEffect(() => {
    const p = broker.positions.find(x => x.symbol === sym);
    let raf = 0;
    const paint = () => {
      raf = 0;
      const tag = brokerTags.current?.items.find(x => x.id === 'pos'), pl = p ? livePl(p) : null;
      if (!tag || pl == null) return;
      const text = `${pl >= 0 ? '+' : '−'}${Math.abs(pl).toFixed(2)} USD`;
      if (tag.text === text) return;
      tag.text = text; tag.textColor = pl >= 0 ? pal.chart.up : pal.chart.down;
      drawBrokerTags();
    };
    if (!p) return;
    paint();
    const off = subscribePl(() => { if (!raf) raf = requestAnimationFrame(paint); });
    return () => { off(); if (raf) cancelAnimationFrame(raf); };
  }, [live, broker, sym, pal, livePl, drawBrokerTags]);

  // Drawings → layer.
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.drawings = drawHidden ? [] : drawings;
    layer.selected = selected;
    layer.spanFor = spanFor && spanFor === selected ? spanFor : null;
    layer.theme = { bg: pal.chart.bg, text: pal.vars['--text'], muted: pal.vars['--muted'] };
    layer.update();
  }, [drawings, selected, spanFor, drawHidden, pal, chartGen]);

  // An inactive pane keeps no selection (Delete and the toolbar act on the active pane).
  useEffect(() => { if (!active) setSelected(null); }, [active]);

  const scaleCtl = useRef<{ freeze: () => void; thaw: () => void } | null>(null);
  const panState = useRef<{ v: { x: number; y: number; at: number; touch: boolean; on?: boolean; lx?: number; ly?: number } | null; easing: number; frozen: boolean; axis: boolean; lock: { from: number; to: number } | null; wheelEnd?: ReturnType<typeof setTimeout> }>({ v: null, easing: 0, frozen: false, axis: false, lock: null });
  useEffect(() => {   // another ticker / timeframe: a fit still easing belongs to the old one
    const P = panState.current;
    if (P.easing) cancelAnimationFrame(P.easing);
    clearTimeout(P.wheelEnd);
    P.easing = 0; P.frozen = false; P.v = null; P.lock = null;
  }, [sym, tf, chartGen]);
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
    /* A drag moves the price pane both ways, as on TradingView, and nothing re-fits until it ends (owner, 3 Dec 2026: "jittery";
       measured: with auto on, one sideways drag re-fitted the scale 18 times, moving the candles 150 px up and down). After a
       mostly sideways drag, or a trackpad pan, auto comes back with one eased fit; after a clear up / down drag it stays off
       until a new ticker / timeframe, ⌥R, Auto or a double-click on the price axis. */
    const P = panState.current;   // kept across this effect's re-runs: a live tick mid-drag must not lose the drag
    const freezeY = () => {
      const ps = chartRef.current?.priceScale('right');
      if (P.easing) { cancelAnimationFrame(P.easing); P.easing = 0; }
      clearTimeout(P.wheelEnd);
      if (!ps) return;
      ps.applyOptions({ autoScale: false }); manualYRef.current = true; P.frozen = true;
    };
    /** Where auto would put the price scale now: the low and high of everything drawn on it in view. */
    const fitRange = (): { from: number; to: number } | null => {
      const chart = chartRef.current, vr = chart?.timeScale().getVisibleRange();
      if (!chart || !vr || chart.priceScale('right').options().mode !== PriceScaleMode.Normal) return null;
      const a = vr.from as number, b = vr.to as number;
      let lo = Infinity, hi = -Infinity;
      for (const s of chart.panes()[0]?.getSeries() ?? []) {
        if (s.options().visible === false || (s.options().priceScaleId ?? 'right') !== 'right') continue;
        for (const d of s.data() as unknown as { time: number; value?: number; high?: number; low?: number }[]) {
          if (d.time < a || d.time > b) continue;
          const l = d.low ?? d.value, h = d.high ?? d.value;
          if (l != null && l < lo) lo = l;
          if (h != null && h > hi) hi = h;
        }
      }
      return hi > lo ? { from: lo, to: hi } : null;
    };
    const thawNow = () => {
      if (!P.frozen) return;
      if (P.easing) { cancelAnimationFrame(P.easing); P.easing = 0; }
      P.frozen = false; manualYRef.current = false;
      if (autoScaleRef.current) chartRef.current?.priceScale('right').applyOptions({ autoScale: true });
    };
    /** After the library has moved the chart with the finger: put the prices back where they were. */
    const onTouchMove = () => { if (P.lock && P.v?.on) chartRef.current?.priceScale('right').setVisibleRange(P.lock); };
    const thawLater = () => { if (!P.frozen) return; clearTimeout(P.wheelEnd); P.wheelEnd = setTimeout(() => thawY(false), 180); };
    scaleCtl.current = { freeze: () => { if (P.frozen || chartRef.current?.priceScale('right').options().autoScale) freezeY(); }, thaw: thawLater };
    const thawY = (waitStill: boolean) => {
      if (!P.frozen) return;
      const ps = chartRef.current?.priceScale('right');
      const done = () => { P.easing = 0; P.frozen = false; manualYRef.current = false; if (autoScaleRef.current) ps?.applyOptions({ autoScale: true }); };
      if (!ps || !autoScaleRef.current) { done(); return; }
      let still = 0, last = '';
      const ease = () => {
        const from = ps.getVisibleRange(), to = fitRange(), t0 = performance.now();
        if (!from || !to) { done(); return; }
        const step = () => {
          const k = Math.min(1, (performance.now() - t0) / 220), e = 1 - (1 - k) ** 3;
          ps.setVisibleRange({ from: from.from + (to.from - from.from) * e, to: from.to + (to.to - from.to) * e });
          P.easing = k < 1 ? requestAnimationFrame(step) : 0;
          if (k >= 1) done();
        };
        P.easing = requestAnimationFrame(step);
      };
      const hold = () => {   // a flicked phone chart keeps gliding: fit when it stops
        const r = JSON.stringify(chartRef.current?.timeScale().getVisibleLogicalRange() ?? null);
        still = r === last ? still + 1 : 0; last = r;
        if (still >= 4) ease(); else P.easing = requestAnimationFrame(hold);
      };
      P.easing = requestAnimationFrame(waitStill ? hold : ease);
    };
    /* Order lines slide like TradingView (owner, 1 Dec 2026): press within 5 px of a working order's line, drag,
       release — the order is replaced at the new price (stop-limit: both prices move together). */
    let odrag: { line: (typeof brokerLines.current)[number]; startPrice: number; cur: number; moved: boolean } | null = null;
    let bdrag: { kind: 'sl' | 'tp'; cur: number; moved: boolean } | null = null;   // an SL / TP tag being dragged off the position
    /* Alert lines slide too (owner, 10 Dec 2026: alerts like TradingView's): press within 5 px of one, drag, release — moved there.
       Desktop only: on the phone the finger slides the chart. An order line under the press wins. */
    let adrag: { a: (typeof alertLines.current)[number]; cur: number; moved: boolean; x: number; y: number } | null = null;
    let atap: { a: (typeof alertLines.current)[number]; x: number; y: number; at: number } | null = null;   // phone: a tap on an alert line
    const alertAt = (y: number, tol = 6) => {
      const c = candleRef.current;
      if (!c) return null;
      let best: (typeof alertLines.current)[number] | null = null, bd = tol;
      for (const al of alertLines.current) {
        const yy = c.priceToCoordinate(al.price);
        if (yy == null) continue;
        const d = Math.abs(yy - y);
        if (d < bd) { bd = d; best = al; }
      }
      return best;
    };
    /* Phone (owner, 15 Dec 2026: "stops should be doble click on the phone"): one touch on an order line slides the chart like
       anywhere else; a quick tap on it arms the line, and a second touch within 400 ms picks it up to drag. */
    let otapDown: { id: string; cx: number; cy: number; at: number } | null = null;
    let otapArmed: { id: string; at: number } | null = null;
    const orderAt = (y: number) => {
      const c = candleRef.current;
      if (!c) return null;
      let best: (typeof brokerLines.current)[number] | null = null, bd = phone ? 14 : 6;   // a finger needs more room than a mouse
      for (const bl of brokerLines.current) {
        if (!bl.o) continue;
        const yy = c.priceToCoordinate(bl.price);
        if (yy == null) continue;
        const d = Math.abs(yy - y);
        if (d < bd) { bd = d; best = bl; }
      }
      return best;
    };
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
      const d: Drawing = { id: rid(), kind, pts: final, color: kind === 'long' || kind === 'short' ? '#94a3b8' : kind === 'h' || kind === 'hray' ? '#facc15' : '#38bdf8' };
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
      /* Never locked (owner, 9 Dec 2026: "windows seems locked", the price scale would not move): a press that starts no drag of
         ours always finds the chart free to move, whatever an earlier drag left behind. */
      if (toolRef.current === 'none' && !drag && !odrag && !bdrag && !adrag) chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      if (e.button !== 0) return;
      const at = local(e);
      /* Volume and the panes under it (3/10, RS…) never stretch or slide up and down (owner, 19 Dec 2026: "Volume and 3/10 you
         shouldnt be able to adjust the levels up or down … that should be locked"): a press below the price pane can't drag a price
         axis, and those panes go back to fitting their own data. Time still moves. */
      const ch = chartRef.current;
      if (ch && at) {
        const lower = at.y > (ch.panes()[0]?.getHeight() ?? Infinity);
        if (lower) {
          ch.applyOptions({ handleScale: { axisPressedMouseMove: { time: true, price: false } } });
          ch.panes().forEach((_, i) => { if (i > 0) ch.priceScale('right', i).applyOptions({ autoScale: true }); });
        }
      }
      // A press on the price axis itself: see keepScale.
      P.axis = !!at && at.x > (chartRef.current?.timeScale().width() ?? Infinity) && at.y >= 0 && at.y <= (chartRef.current?.panes()[0]?.getHeight() ?? 0);
      if (!at || !at.inPane) return;
      const t = toolRef.current;
      const th = t === 'none' && tradeAction ? brokerTags.current?.prim.hitTrade(at.x, at.y) : null;
      if (th && th.id !== 'ghost' && (th.part === 'x' || ((th.part === 'tag' || th.part === 'zone') && e.pointerType !== 'mouse'))) {
        // ⊖ closes (no confirm, like the hotkeys). On a touch screen a tap on a tag shows its buttons (no hover there).
        e.stopPropagation(); e.preventDefault();
        if (th.part === 'x') { tradeHover.current = null; drawBrokerTags(); tradeAction?.(sym, th.id === 'pos' ? { kind: 'flatten', last: barsRef.current[barsRef.current.length - 1]?.c ?? null } : { kind: 'cancel', id: th.id }); return; }
        if (tradeHover.current !== th.id) { tradeHover.current = th.id; drawBrokerTags(); return; }
      }
      if (th && (th.part === 'sl' || th.part === 'tp')) {
        e.stopPropagation(); e.preventDefault();
        const pos = brokerTags.current?.items.find(x => x.id === 'pos');
        bdrag = { kind: th.part, cur: pos?.p ?? 0, moved: false };
        chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
        el.setPointerCapture?.(e.pointerId);
        return;
      }
      if (t !== 'none') {
        e.stopPropagation(); e.preventDefault();
        const pt = ptAt(at.x, at.y);
        if (!pt) return;
        if (t === 'alert') {
          const now = barsRef.current[barsRef.current.length - 1]?.c;
          setTool('none');
          if (!now || !window.confirm(`Alert me when ${sym} trades ${pt.p >= now ? 'up to' : 'down to'} ${pt.p}?\n\nPops up with a bell within seconds while TapeDeck is open (4:00 am–8:00 pm ET). With it closed, an email instead (checked every 5 minutes, 9:30–4:00 ET).`)) return;
          addAlert(sym, pt.p, now);
          return;
        }
        if (t === 'stop') {   // no confirm: the owner's hotkeys fire at once
          setTool('none');
          placeStop?.(sym, pt.p, barsRef.current[barsRef.current.length - 1]?.c ?? null);
          return;
        }
        placed.current = [...placed.current, pt];
        setPlacing(placed.current.length);
        if (placed.current.length >= TOOL_POINTS[t]) { const pts = placed.current; placed.current = []; setPlacing(0); finish(t, pts); }
        return;
      }
      let ord = moveOrder ? orderAt(at.y) : null;
      if (ord && phone) {
        const id = ord.o?.id ?? '', armed = otapArmed && otapArmed.id === id && Date.now() - otapArmed.at < 400;
        otapArmed = null;
        if (!armed) { otapDown = { id, cx: e.clientX, cy: e.clientY, at: Date.now() }; ord = null; }   // first touch: the chart slides
      }
      if (ord) {
        e.stopPropagation(); e.preventDefault();
        odrag = { line: ord, startPrice: ord.price, cur: ord.price, moved: false };
        chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
        el.setPointerCapture?.(e.pointerId);
        return;
      }
      if (phone) { const ta = canDel ? alertAt(at.y, 14) : null; atap = ta ? { a: ta, x: at.x, y: at.y, at: Date.now() } : null; }
      const al = moveAlert && !phone ? alertAt(at.y) : null;
      if (al) {
        e.stopPropagation(); e.preventDefault();
        adrag = { a: al, cur: al.price, moved: false, x: at.x, y: at.y };
        chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
        el.setPointerCapture?.(e.pointerId);
        return;
      }
      const hit = phone && !drawEdit ? null : layerRef.current?.find(at.x, at.y);   // phone: drawings are looked at, never dragged (the finger slides the chart), except in draw mode
      if (!hit) { if (selected) setSelected(null);
        if (!e.isPrimary && P.v?.on) { P.lock = null; thawNow(); }   // a pinch: auto straight back
        P.v = e.isPrimary ? { x: at.x, y: at.y, at: Date.now(), touch: e.pointerType !== 'mouse' } : null; return; }   // a second finger is a pinch
      e.stopPropagation(); e.preventDefault();
      setSelected(hit.id); setSpanFor(hit.id);
      const d = drawingsRef.current.find(x => x.id === hit.id);
      const start = ptAt(at.x, at.y);
      if (!d || !start) return;
      drag = { id: d.id, handle: hit.handle, start, orig: d.pts.map(p => ({ ...p })), moved: false };
      chartRef.current?.applyOptions({ handleScroll: false, handleScale: false });
      el.setPointerCapture?.(e.pointerId);
    };

    /* A price scale stretched by its axis stays as it was set (owner, 3 Dec 2026: "then click in to move the chart, it stalls and
       resets"): moving or zooming the chart no longer fits it again. Double-click on the axis, Auto, ⌥R or a new ticker does. */
    const keepScale = () => {
      const ps = chartRef.current?.priceScale('right');
      if (!ps || ps.options().autoScale) return;
      if (P.easing) { cancelAnimationFrame(P.easing); P.easing = 0; }
      clearTimeout(P.wheelEnd);
      P.frozen = false; manualYRef.current = true;
    };
    const onDblAxis = () => setTimeout(() => { if (chartRef.current?.priceScale('right').options().autoScale) { P.frozen = false; manualYRef.current = false; } }, 0);
    const onMove = (e: PointerEvent) => {
      if (P.axis && (e.buttons & 1)) keepScale();
      const at = local(e);
      if (atap && at && Math.abs(at.x - atap.x) + Math.abs(at.y - atap.y) > 8) atap = null;
      const layer = layerRef.current;
      if (!at || !layer) return;
      const t = toolRef.current;
      if (t !== 'none' && t !== 'alert' && t !== 'stop') {
        layer.preview = { kind: t, pts: placed.current, cursor: at.inPane ? ptAt(at.x, at.y) : null, color: t === 'h' || t === 'hray' ? '#facc15' : '#38bdf8' };
        layer.update();
        return;
      }
      if (bdrag) {
        const p = candleRef.current?.coordinateToPrice(at.y), bt = brokerTags.current;
        if (p == null || !bt) return;
        const pos = bt.items.find(x => x.id === 'pos'), px = Math.round(p * 100) / 100;
        if (px !== bdrag.cur && px > 0) {
          bdrag.cur = px; bdrag.moved = true;
          const grey = '#94a3b8';
          bt.items = [...bt.items.filter(x => x.id !== 'ghost'), { id: 'ghost', p: px, color: grey, line: 'rgba(148,163,184,0.85)', dash: [8, 3, 2, 3], qty: pos?.qty.replace('−', '') ?? '', text: `${bdrag.kind === 'sl' ? 'SL' : 'TP'} ${px.toFixed(2)}`, textColor: grey, fill: pos?.fill ?? '#000', pos: false }];
          drawBrokerTags();
        }
        el.style.cursor = 'grabbing';
        return;
      }
      if (adrag) {
        const p = candleRef.current?.coordinateToPrice(at.y);
        if (p == null || (!adrag.moved && Math.abs(at.y - adrag.y) < 3)) return;   // a click, not a drag
        const px = Math.round(p * 100) / 100;
        if (px !== adrag.cur && px > 0) { adrag.cur = px; adrag.moved = true; adrag.a.l.applyOptions({ price: px }); }
        el.style.cursor = 'ns-resize';
        return;
      }
      if (odrag) {
        const p = candleRef.current?.coordinateToPrice(at.y);
        if (p == null) return;
        /* A dragged stop stays exactly where it is dropped, round prices too (owner, 24 Dec 2026: "the stop wont drag to break even", "it drags
           the other way": MSTX 2.54 dropped on 2.55 went to 2.53). Replaces the 3 Dec rule that pushed drags off nickels and dimes. */
        const px = Math.round(p * 100) / 100;
        if (px !== odrag.cur && px > 0) { odrag.cur = px; odrag.moved = true; odrag.line.l.applyOptions({ price: px });
          const tag = brokerTags.current?.items.find(x => x.id === odrag!.line.o?.id);
          if (tag) { tag.p = px; drawBrokerTags(); }
        }
        el.style.cursor = 'ns-resize';
        return;
      }
      if (P.v && !drag && (e.buttons & 1)) {
        const ps = chartRef.current?.priceScale('right'), moved = Math.abs(at.x - P.v.x) + Math.abs(at.y - P.v.y);
        if (P.v.touch && !P.v.on && Date.now() - P.v.at > 230 && moved < 5) P.v = null;   // a held finger is the crosshair's
        else if (ps && !P.v.on && moved >= 4) {
          const sideways = P.v.touch && Math.abs(at.x - P.v.x) >= Math.abs(at.y - P.v.y);
          if (!ps.options().autoScale && !P.frozen && sideways) { P.lock = ps.getVisibleRange(); P.v.on = true; }
          else if (!ps.options().autoScale && !P.frozen) P.v = null;   // auto already off: the library moves both ways and nothing re-fits
          else {
            // Phone: a mostly sideways finger only slides the chart; its wobble must not move the prices (3 Dec 2026, "quirky on cell").
            if (sideways) P.lock = ps.getVisibleRange();
            freezeY(); P.v.on = true;
          }   // before the library's own start, so it follows the mouse both ways, 1:1
        }
        if (P.v) { P.v.lx = at.x; P.v.ly = at.y; }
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
      if (!at.inPane) { if (layer.hover) { layer.hover = null; layer.update(); } if (tradeHover.current) { tradeHover.current = null; drawBrokerTags(); } el.style.cursor = ''; return; }
      if (t === 'none' && tradeAction) {
        const th = brokerTags.current?.prim.hitTrade(at.x, at.y) ?? null;
        const hid = th && th.id !== 'ghost' ? th.id : null;
        if (hid !== tradeHover.current && e.pointerType === 'mouse') { tradeHover.current = hid; drawBrokerTags(); }
        if (th && th.part !== 'zone') { el.style.cursor = th.part === 'x' ? 'pointer' : th.part === 'tag' ? (th.id === 'pos' ? 'default' : 'ns-resize') : 'grab'; return; }
      }
      if (t === 'none' && ((moveOrder && orderAt(at.y)) || alertAt(at.y))) { el.style.cursor = 'ns-resize'; return; }
      const hit = layer.find(at.x, at.y);
      const hid = hit?.id ?? null;
      if (hid !== layer.hover) { layer.hover = hid; layer.update(); }
      el.style.cursor = hit ? (hit.handle >= 0 ? 'grab' : 'move') : '';
    };

    const onUp = (e?: PointerEvent) => {
      if (otapDown) {   // a short, still touch on an order line arms it for the second touch (phone)
        const td = otapDown; otapDown = null;
        if (e && Date.now() - td.at < 300 && Math.hypot(e.clientX - td.cx, e.clientY - td.cy) < 10) otapArmed = { id: td.id, at: Date.now() };
      }
      if (atap) { const ta = atap; atap = null; if (Date.now() - ta.at < 450) setAlertMenu({ id: ta.a.id, x: ta.x, y: ta.y, price: ta.a.price, w: el.clientWidth }); }
      if (P.axis) { P.axis = false; keepScale(); }
      const locked = !!P.lock;
      P.lock = null;
      // Mostly sideways → fit the price scale again, once, eased. Clearly up or down → it stays where it was put.
      if (P.v?.on) { const dx = Math.abs((P.v.lx ?? P.v.x) - P.v.x), dy = Math.abs((P.v.ly ?? P.v.y) - P.v.y); if (locked || dy <= 40 || dy <= 0.5 * dx) thawY(P.v.touch); else P.frozen = false; }
      P.v = null;
      if (bdrag) {
        const bd = bdrag, bt = brokerTags.current;
        bdrag = null;
        chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
        el.style.cursor = '';
        if (bt) { bt.items = bt.items.filter(x => x.id !== 'ghost'); tradeHover.current = null; drawBrokerTags(); }
        if (bd.moved) tradeAction?.(sym, { kind: bd.kind, price: bd.cur, last: barsRef.current[barsRef.current.length - 1]?.c ?? null });
        return;
      }
      if (adrag) {
        const ad = adrag;
        adrag = null;
        chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
        el.style.cursor = '';
        const now = barsRef.current[barsRef.current.length - 1]?.c;
        if (!ad.moved) { if (canDel) setAlertMenu({ id: ad.a.id, x: ad.x, y: ad.y, price: ad.a.price, w: el.clientWidth }); return; }
        if (ad.cur === ad.a.price) return;
        if (!now) { ad.a.l.applyOptions({ price: ad.a.price }); return; }
        ad.a.price = ad.cur;
        moveAlert?.(ad.a.id, ad.cur, now);
        return;
      }
      if (odrag) {
        const od = odrag;
        odrag = null;
        chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
        el.style.cursor = '';
        const o = od.line.o;
        if (!od.moved || !o || od.cur === od.startPrice) return;
        od.line.price = od.cur;
        const dlt = od.cur - od.startPrice, r2 = (v: number) => Math.round(v * 100) / 100;
        moveOrder?.(o.id, o.type === 'stop' ? { stop: od.cur }
          : o.type === 'stop_limit' ? { stop: o.stop != null ? r2(o.stop + dlt) : undefined, limit: o.limit != null ? r2(o.limit + dlt) : undefined }
          : { limit: od.cur });
        return;
      }
      if (!drag) return;
      const moved = drag.moved, did = drag.id;
      drag = null;
      chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      if (!moved) return;
      const d = layerRef.current?.drawings.find(x => x.id === did);
      if (d) commit(drawingsRef.current.map(x => (x.id === did ? d : x)));
    };

    /* A trackpad swipe is never perfectly straight, and the library scrolled AND zoomed on every event (owner, 3 Dec 2026:
       "moving the chart around is still a little weird"): keep only the swipe's main direction. Pinch (ctrlKey) is left alone. */
    let axis: 'x' | 'y' | null = null, wheelAt = 0;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || !e.isTrusted && (e as WheelEvent & { cttAxis?: boolean }).cttAxis) return;
      const ax = Math.abs(e.deltaX), ay = Math.abs(e.deltaY), now = performance.now();
      const had = axis;
      if (!axis || now - wheelAt > 180 || (axis === 'x' ? ay > 2 * ax + 2 : ax > 2 * ay + 2)) axis = ax > ay ? 'x' : 'y';
      wheelAt = now;
      // A sideways trackpad swipe is a drag too: hold the scale still, fit once it stops.
      if (axis === 'x' && ax > 0 && autoScaleRef.current) {
        if (!P.frozen && chartRef.current?.priceScale('right').options().autoScale) freezeY();
        else if (P.frozen && P.easing) { cancelAnimationFrame(P.easing); P.easing = 0; }
        if (P.frozen) { clearTimeout(P.wheelEnd); P.wheelEnd = setTimeout(() => thawY(false), 160); }
      } else if (had === 'x' && axis === 'y' && P.frozen) { clearTimeout(P.wheelEnd); thawY(false); }
      if (!ax || !ay) { if ((axis === 'x' ? ax : ay) > 0) return; e.preventDefault(); e.stopPropagation(); return; }
      e.preventDefault(); e.stopPropagation();
      const one = new WheelEvent('wheel', { bubbles: true, cancelable: true, composed: true, clientX: e.clientX, clientY: e.clientY, deltaMode: e.deltaMode, shiftKey: e.shiftKey, altKey: e.altKey, metaKey: e.metaKey, deltaX: axis === 'x' ? e.deltaX : 0, deltaY: axis === 'y' ? e.deltaY : 0 });
      (one as WheelEvent & { cttAxis?: boolean }).cttAxis = true;
      e.target?.dispatchEvent(one);
    };
    el.addEventListener('wheel', onWheel, { capture: true, passive: false });
    el.addEventListener('dblclick', onDblAxis);
    window.addEventListener('touchmove', onTouchMove, { passive: true });
    el.addEventListener('pointerdown', onDown, true);
    el.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);   // the system took the touch: a drag left open kept the chart locked
    return () => {
      /* This effect re-runs on live broker updates: a drag still held then lost its release here, and the chart stayed unable
         to scroll or scale for good. Free it on the way out. */
      if ((drag || odrag || bdrag || adrag) && toolRef.current === 'none') chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
      window.removeEventListener('touchmove', onTouchMove); el.removeEventListener('dblclick', onDblAxis); el.removeEventListener('wheel', onWheel, { capture: true }); window.removeEventListener('pointercancel', onUp); el.removeEventListener('pointerdown', onDown, true); el.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
  }, [magnet, sym, selected, commit, addAlert, moveAlert, canDel, placeStop, moveOrder, tradeAction, setTool, drawBrokerTags, phone, drawEdit]);

  const screenshot = useCallback(() => {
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
  }, [sym, tf]);
  const pickRange = useCallback((r: Range) => {
    rangeRef.current = r;
    fitNext.current = true;
    if (r.tf !== tf) onTfChange(id, r.tf); else setRangeTick(x => x + 1);
  }, [tf, id, onTfChange]);

  const selectedRef = useRef<string | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);
  /* The arrow keys move and zoom with a short glide; a held key keeps adding to where it is heading. */
  const keyTarget = useRef<{ from: number; to: number } | null>(null);
  const keyRaf = useRef(0);
  useEffect(() => () => { if (keyRaf.current) cancelAnimationFrame(keyRaf.current); keyRaf.current = 0; keyTarget.current = null; }, [sym, tf, chartGen]);
  const glide = (to: { from: number; to: number }) => {
    keyTarget.current = to;
    scaleCtl.current?.freeze();
    if (keyRaf.current) return;
    let seen = '', stuck = 0;   // at the end of the data the library won't go further: stop asking
    const step = () => {
      const ts = chartRef.current?.timeScale(), t = keyTarget.current, r = ts?.getVisibleLogicalRange();
      if (!ts || !t || !r) { keyRaf.current = 0; keyTarget.current = null; return; }
      const now = `${r.from.toFixed(3)}|${r.to.toFixed(3)}`;
      stuck = now === seen ? stuck + 1 : 0; seen = now;
      const da = t.from - r.from, db = t.to - r.to, near = stuck > 3 || Math.abs(da) + Math.abs(db) < 0.02;
      ts.setVisibleLogicalRange(near ? t : { from: r.from + da * 0.45, to: r.to + db * 0.45 });
      if (near) { keyRaf.current = 0; keyTarget.current = null; scaleCtl.current?.thaw(); } else keyRaf.current = requestAnimationFrame(step);
    };
    keyRaf.current = requestAnimationFrame(step);
  };
  useImperativeHandle(ref, () => ({
    undo, redo, screenshot, pickRange,
    pan: (dir: 1 | -1) => {
      touchedRef.current = true;
      const r = keyTarget.current ?? chartRef.current?.timeScale().getVisibleLogicalRange();
      if (!r) return;
      const step = dir * Math.max(2, (r.to - r.from) / 12);
      glide({ from: r.from + step, to: r.to + step });
    },
    zoom: (dir: 1 | -1) => {
      touchedRef.current = true;
      const ts = chartRef.current?.timeScale();
      const r = keyTarget.current ?? ts?.getVisibleLogicalRange();
      if (!ts || !r) return;
      /* In place (owner, 3 Dec 2026): the newest candle stays where it is; scrolled back in time, the middle of the view does. */
      const last = barsRef.current.length - 1, pivot = last >= r.from && last <= r.to ? last : (r.from + r.to) / 2;
      const px = ts.width() / (r.to - r.from), f = Math.max(0.6, Math.min(60, px * (dir > 0 ? 1.2 : 1 / 1.2)));
      const k = px / f;
      glide({ from: pivot - (pivot - r.from) * k, to: pivot + (r.to - pivot) * k });
    },
    resetView: () => {
      /* ⌥R = the chart's own default view (owner, 1 Dec 2026): the same framing a freshly opened chart gets —
         today + the previous session at ~10 px a candle or more, ~130 px clear on the right — and the price
         scale fitted. Was the library's reset (its 7 px / 22-bar default), which ignored that framing. */
      const c = chartRef.current;
      if (!c) return;
      keepSpacing.current = null; rangeRef.current = null; touchedRef.current = false; fitNext.current = true;
      c.panes().forEach((_, i) => c.priceScale('right', i).applyOptions({ autoScale: true }));
      manualYRef.current = false;
      setRangeTick(x => x + 1);   // re-runs the draw effect, which frames on fitNext
    },
    toggleInvert: () => {
      const c = chartRef.current;
      if (!c) return false;
      const ps = c.priceScale('right'), next = !ps.options().invertScale;
      ps.applyOptions({ invertScale: next });
      return next;
    },
    deleteSelected: () => {
      const s = selectedRef.current;
      if (!s) return;
      commit(drawingsRef.current.filter(d => d.id !== s)); setSelected(null);
    },
  }), [undo, redo, screenshot, pickRange, commit]);

  // ---- report to the workspace (active pane only, and only when something changed) ----
  const commitRef = useRef(commit);
  useEffect(() => { commitRef.current = commit; }, [commit]);
  const actions = useMemo(() => ({
    deleteDrawing: (did: string) => { commitRef.current(drawingsRef.current.filter(x => x.id !== did)); setSelected(s => (s === did ? null : s)); },
    selectDrawing: (did: string | null) => setSelected(did),
    clearDrawings: () => { commitRef.current([]); setSelected(null); },
  }), []);
  const lastReg = calc?.regime[calc.regime.length - 1];
  const lastRmv = calc?.rmv[calc.rmv.length - 1];
  const lastRme = calc?.rme[calc.rme.length - 1];
  const today = calc?.or?.today;
  const lastC = last?.c ?? null;
  /* The latest session's volume for the FLOAT tile (owner, 10 Dec 2026): an intraday chart adds up that day's bars (refreshed with
     them); a daily chart takes its last bar. Before today's first bar it is the last session's. */
  const volToday = useMemo(() => {
    const src = isDaily ? daily : view, day = src.length ? etClock(src[src.length - 1].t).date : '';
    let v = 0, n = 0;
    for (let i = src.length - 1; i >= 0 && etClock(src[i].t).date === day; i--) { v += src[i].v || 0; n++; }
    return n && v > 0 ? v : null;
  }, [view, daily, isDaily]);
  const bdrdBase = useMemo(() => (bdrdOut?.levels ?? []).filter(l => l.active && l.scope === 'base').map(l => ({ price: l.price, broken: l.broken })), [bdrdOut]);
  const bookOn = !flow && toggles.book !== false && intraday(tf) && !CRYPTO.test(sym);   // also keeps the share-count column on the left
  /* Smart stop (owner, 2 Dec 2026): active pane only. Its opening range counts once the 15 minutes are over. */
  const smartPx = lastC == null ? null : lastC >= 1 ? Math.round(lastC * 100) / 100 : lastC;
  const smart = useMemo(() => {
    if (!active || CRYPTO.test(sym) || barsKey !== `${sym}|${tf}` || !view.length || smartPx == null) return null;
    const orDone = today?.orStart != null && view[view.length - 1].t >= today.orStart + 15 * 60_000;
    const t = !today ? null : orDone ? today : { ...today, orh: null, orl: null };
    const bdrd = bdrdOut ? bdrdLevels(bdrdOut.cluster ?? [], bdrdBase, tf) : [];
    // The forming candle as the live ticks have it: the bars themselves are up to 15 s old, and its low decides ⇧P's last step.
    const lt = liveBarRef.current, vb = view[view.length - 1];
    let v = view;
    if (lt && lt.s === sym && lt.tf === tf && Date.now() - lt.at < 20_000 && !isDaily) {
      const at = toChartTime(vb.t, false) as number;
      if (lt.b.t === at) v = [...view.slice(0, -1), { ...vb, h: Math.max(vb.h, lt.b.h), l: Math.min(vb.l, lt.b.l), c: lt.b.c }];
      else if (lt.b.t > at) v = [...view, { t: vb.t + (lt.b.t - at) * 1000, o: lt.b.o, h: lt.b.h, l: lt.b.l, c: lt.b.c, v: 0 }];
    }
    const kind = tf === 'D' || tf === 'W' ? tf : 'intraday';
    const typed = (side: 'long' | 'short', entry: number) => (kind === 'intraday' ? typedFor({ side, view: v, daily, today: t, bdrd, entry, last: smartPx }) : null);
    return { ...smartStops({ view: v, daily, kind, today: t, bdrd, last: smartPx }), typed };
  }, [active, sym, tf, barsKey, view, daily, today, bdrdOut, bdrdBase, smartPx]);
  // No Smart STP line on the chart (owner, 3 Dec 2026: "distracting"); ⇧P still uses `smart` and says where it goes.
  const info = useMemo<PaneInfo>(() => ({
    id, sym, tf, isDaily, last: lastC, chg, meta, ctx, stage, adr, volToday, lastReg, lastRmv, lastRme, today, exact, bLevels, drawings, selected, bdrdCluster: bdrdOut?.cluster ?? null, bdrdBase: bdrdBase, smart, vpci: vpciOut ? shownCells : null, ...actions,
  }), [id, sym, tf, isDaily, lastC, chg, meta, ctx, stage, adr, volToday, lastReg, lastRmv, lastRme, today, exact, bLevels, drawings, selected, bdrdOut, bdrdBase, smart, vpciOut, shownCells, actions]);
  const onInfoRef = useRef(onInfo);
  useEffect(() => { onInfoRef.current = onInfo; }, [onInfo]);
  useEffect(() => { if (report ?? active) onInfoRef.current(info); }, [report, active, info]);

  const selDrawing = active && selected ? drawings.find(d => d.id === selected) ?? null : null;
  const hb = hover.bar ?? (bars.length ? { ...bars[bars.length - 1] } : null);
  const hbChg = hb ? (hb.c / hb.o - 1) * 100 : null;
  const up = chg == null || chg >= 0;

  const vpciStrip = !phone && !flow && !!vpciOut && shownCells.length > 0;
  return (
    <div onPointerDownCapture={() => { if (!active) onActivate(id); }}
      className={`relative flex-1 min-w-0 min-h-0 flex flex-col ${multi ? `border ${active ? 'border-[var(--accent)]' : 'border-[var(--line)]'}` : ''}`}>
      {multi && (
        <div className="h-[26px] shrink-0 flex items-center gap-2 px-2.5 border-b border-[var(--line)] bg-[var(--panel)] text-[11px] tabular-nums select-none">
          <span className="font-semibold text-[var(--text)]">{sym}</span>
          <span className="text-[var(--muted)]">{tf}</span>
          <span className="ml-1 text-[var(--text)]">{fmt(last?.c)}</span>
          {chg != null && <span style={{ color: up ? 'var(--up)' : 'var(--down)' }}>{chg >= 0 ? '+' : ''}{chg.toFixed(2)}%</span>}
        </div>
      )}
      <div className="relative flex-1 min-h-0">
        {/* Support / resistance from the waiting orders, live (owner, 22 Dec 2026). On every minute chart, selected or not; one feed per ticker (lib/chart/bookFeed). */}
        {bookOn && <BookLines series={candleRef} sym={sym} light={light} bg={pal.chart.bg} tag={quietLabel} active={active} sample={fixture ? last?.c ?? null : null} height={pane0H ?? 0} />}
        {/* The 3/10's flip prices (owner, 22 Dec 2026: "yes add the flip price"). Its default source is the close; any other can't be solved this way. */}
        {!flow && paneW != null && paneW > 0 && chartType !== 'ha' && studies.filter(x => x.id === 'ctt-310' && !x.hidden && (x.inputs.src ?? 'close') === 'close').map(x => (
          <Flip310Tag key={x.uid} chart={chartRef} bars={barsRef} series={studyBySeries} uid={x.uid} short={Number(x.inputs.fast ?? 3)} long={Number(x.inputs.slow ?? 10)} width={paneW} phone={!!phone} />
        ))}
        {/* VWAP chop, lower right of the price pane (owner, 21 Dec 2026: "move it to lower right"; Day P&L / buys removed the same day).
            Shown only IN chop: 4+ crosses today; gone once a 3m close is 1.5 candles away from VWAP or 10 in a row stay on one
            side (owner, 22 Dec 2026: "this should go away once we are out of VWAP chop"; 24 Dec: "its away from it"). */}
        {!flow && intraday(tf) && !CRYPTO.test(sym) && paneW != null && paneW > 0 && pane0H != null && pane0H > 40 && (() => {
          const n = vwapX != null && isChop(vwapX) ? vwapX.crosses : 0, hue = 'var(--warn)';
          // As soft as the order tags (owner: "make these lighter").
          const look = { color: `color-mix(in srgb, ${hue} 65%, var(--bg))`, background: `color-mix(in srgb, ${hue} 5%, var(--bg))`, border: `1px solid color-mix(in srgb, ${hue} 18%, var(--bg))` };
          return (
            <div className={`absolute z-10 flex justify-end gap-1 pointer-events-none select-none leading-[1.6] tabular-nums ${phone ? 'pr-2 text-[9px]' : 'pr-3 text-[10px]'}`}
              style={{ left: 0, width: paneW, top: pane0H - (phone ? 22 : 26) }}>
              {/* Who's in control of the stock, left of the chop tag (owner, 23 Dec 2026: "lower right"). */}
              <ControlTag sym={sym} fixture={fixture} m1={m1} view={view} tfMin={TF_MIN[tf]} />
              {n > 0 && <span title={`VWAP chop: today's 3-minute closes crossed VWAP ${n} times. ${VWAP_CHOP_AT}+ are the days your overtrading lost (one week of trades; untested beyond it). Goes away once price is well clear of VWAP, or ${HOLD_BARS} closes in a row (30 min) stay on one side.`}
                className="pointer-events-auto whitespace-nowrap rounded px-1 font-medium" style={look}>
                VWAP X{n}
              </span>}
            </div>
          );
        })()}
        {/* Legend */}
        <div className={`absolute top-2.5 z-10 pointer-events-none select-none leading-[1.6] tabular-nums ${phone ? 'text-[10px]' : 'text-[11px]'}`} style={{ left: (phone ? 8 : 12) + (bookOn ? BOOK_COL : 0) }}>
          <div className={`flex items-center text-[var(--muted)] ${phone ? 'gap-1.5' : 'gap-3'}`}>
            {!phone && <><span className="font-semibold text-[var(--text)]">{sym}</span><span>{tf}</span></>}
            {hb && <>
              <span>O <b className="font-medium text-[var(--text)]">{fmt(hb.o)}</b></span>
              <span>H <b className="font-medium text-[var(--text)]">{fmt(hb.h)}</b></span>
              <span>L <b className="font-medium text-[var(--text)]">{fmt(hb.l)}</b></span>
              <span>C <b className="font-medium" style={{ color: hb.c >= hb.o ? 'var(--up)' : 'var(--down)' }}>{fmt(hb.c)}</b></span>
              {/* Fixed widths so moving the cursor doesn't shuffle the readout sideways (owner, 4 Dec 2026: "chittery"). */}
              {hbChg != null && <span className="inline-block min-w-[7ch]" style={{ color: hbChg >= 0 ? 'var(--up)' : 'var(--down)' }}>{hbChg >= 0 ? '+' : ''}{hbChg.toFixed(2)}%</span>}
              <span>Vol <b className="inline-block min-w-[6ch] font-medium text-[var(--text)]">{fmtVol(hb.v)}</b></span>
            </>}
          </div>
          {compares.length > 0 && (
            <div className="flex items-center gap-3">
              {compares.map((cs, i) => (
                <span key={cs} className="group pointer-events-auto flex items-center gap-1" style={{ color: COMPARE_COLORS[i % COMPARE_COLORS.length] }}>
                  {cs}
                  <button onClick={() => setCompares(c => c.filter(x => x !== cs))} aria-label={`Remove ${cs}`} className="hidden group-hover:grid pointer-coarse:grid w-4 h-4 place-items-center rounded text-[var(--muted)] hover:bg-[var(--raise)]"><IconX /></button>
                </span>
              ))}
            </div>
          )}
          {/* The indicator rows fold away under one toggle (owner, 1 Dec 2026), closed on every load. */}
          {!flow && (toggles.clouds || studyOut.length > 0) && (
            <button onClick={() => setLegendOpen(o => !o)}
              className="pointer-events-auto flex items-center gap-1 h-[18px] text-[var(--faint)] hover:text-[var(--muted)]">
              <span className={`inline-block transition-transform ${legendOpen ? 'rotate-90' : ''}`}>›</span>
              <span>{(toggles.clouds ? 1 : 0) + studyOut.length} indicator{(toggles.clouds ? 1 : 0) + studyOut.length === 1 ? '' : 's'}</span>
            </button>
          )}
          {!flow && legendOpen && toggles.clouds && (
            <div title={onEditClouds ? 'Double-click for settings' : undefined} onDoubleClick={onEditClouds}
              className="group pointer-events-auto flex items-center gap-2 h-[20px] w-fit pr-1 rounded hover:bg-[var(--panel)]/80">
              <span className="text-[var(--muted)]">EMA Clouds 8/9 · 5/12 · 34/50</span>
              {onEditClouds && (
                <span className="hidden group-hover:flex pointer-coarse:flex items-center gap-0.5 ml-1">
                  <LegendBtn label="Settings" onClick={onEditClouds}><IconGear /></LegendBtn>
                  {onRemoveClouds && <LegendBtn label="Remove" onClick={onRemoveClouds}><IconX /></LegendBtn>}
                </span>
              )}
            </div>
          )}
          {!flow && legendOpen && studyOut.map(({ st, out }) => {
            const idx = hover.bar ? view.findIndex(b => toChartTime(b.t, isDaily) === hover.bar!.t) : view.length - 1;
            return (
              <div key={st.uid} title="Double-click for settings" onDoubleClick={() => onEditStudy(st.uid)}
                className="group pointer-events-auto flex items-center gap-2 h-[20px] w-fit pr-1 rounded hover:bg-[var(--panel)]/80">
                <span className={st.hidden ? 'text-[var(--faint)] line-through' : 'text-[var(--muted)]'}>{instLabel(st)}</span>
                {lastValues(st, out, idx).map((v, i) => <span key={i} style={{ color: v.color }}>{fmt(v.v)}</span>)}
                <span className={`${phone ? 'flex' : 'hidden group-hover:flex pointer-coarse:flex'} items-center gap-0.5 ml-1`}>
                  <LegendBtn label={st.hidden ? 'Show' : 'Hide'} onClick={() => setStudies(x => x.map(y => (y.uid === st.uid ? { ...y, hidden: !y.hidden } : y)))}><IconEye /></LegendBtn>
                  <LegendBtn label="Settings" onClick={() => onEditStudy(st.uid)}><IconGear /></LegendBtn>
                  <LegendBtn label="Remove" onClick={() => setStudies(x => x.filter(y => y.uid !== st.uid))}><IconX /></LegendBtn>
                </span>
              </div>
            );
          })}
          {/* The phone's own edits for this ticker: back to the desktop's set. */}
          {legendOpen && onResetStudies && (
            <button onClick={onResetStudies} className="pointer-events-auto h-[20px] text-[var(--accent)]">Reset to the desktop&apos;s indicators</button>
          )}
          {hover.marks.map((m, i) => (
            <div key={i} className="mt-1 max-w-[420px] whitespace-normal rounded-md px-2 py-1 bg-[var(--panel)]/90 border border-[var(--line)] text-[var(--text)]">{m}</div>
          ))}
        </div>

        {/* Tool hint */}
        {tool !== 'none' && (
          <div className="absolute left-1/2 -translate-x-1/2 top-3 z-20 flex items-center gap-3 rounded-full pl-4 pr-1.5 py-1.5 bg-[var(--panel)] border border-[var(--line2)] shadow-lg text-[12px]">
            <span className="w-1.5 h-1.5 rounded-full bg-[var(--warn)]" />
            <span>
              <b className="font-semibold">{tool === 'stop' ? 'Stop order' : TOOL_LABEL[tool]}</b>
              <span className="text-[var(--muted)]"> · {tool === 'stop' ? 'click the stop price' : tool === 'alert' ? 'click the price to be alerted at' : TOOL_POINTS[tool as DrawKind] === 1 ? `${phone ? 'tap' : 'click'} to place` : `${phone ? 'tap' : 'click'} point ${placing + 1} of ${TOOL_POINTS[tool as DrawKind]}`}</span>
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

        <div ref={boxRef} className={`absolute inset-x-0 top-0 ${phone ? 'touch-none' : ''} ${tool !== 'none' ? 'cursor-crosshair' : ''}`} style={{ bottom: vpciStrip ? VPCI_STRIP_H : 0 }} />
        <button ref={plusRef} aria-label="Add alert at this price" style={{ display: 'none' }}
          onPointerEnter={() => { plusHold.current = true; }}
          onPointerLeave={() => { plusHold.current = false; if (!plusMenu && plusRef.current) plusRef.current.style.display = 'none'; }}
          onClick={() => { if (plusAt.current) setPlusMenu(plusAt.current); }}
          className={`absolute z-20 place-items-center rounded border border-[var(--line2)] bg-[var(--panel)] leading-none text-[var(--text)] shadow hover:bg-[var(--raise)] ${phone ? 'h-[26px] w-[26px] text-[17px]' : 'h-[18px] w-[18px] text-[14px]'}`}>+</button>
        {alertMenu && (
          <>
            <div className="fixed inset-0 z-30" onPointerDown={() => setAlertMenu(null)} />
            <div className="absolute z-40 min-w-[170px] rounded-lg border border-[var(--line2)] bg-[var(--panel)] py-1 text-[12px] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
              style={{ left: alertMenu.x, top: Math.max(4, alertMenu.y + 8), transform: alertMenu.x > alertMenu.w - 190 ? 'translateX(-100%)' : undefined }}>
              <button className={`flex w-full items-center gap-2 px-3 text-left hover:bg-[var(--raise)] hover:text-[var(--down)] ${phone ? 'h-11' : 'h-8'}`}
                onClick={() => { delAlert?.(alertMenu.id); setAlertMenu(null); }}>
                <IconTrash />
                <span>Delete alert at <span className="tabular-nums">{alertMenu.price}</span></span>
              </button>
            </div>
          </>
        )}
        {plusMenu && (
          <>
            <div className="fixed inset-0 z-30" onPointerDown={() => { setPlusMenu(null); if (plusRef.current) plusRef.current.style.display = 'none'; }} />
            <div className="absolute z-40 min-w-[200px] rounded-lg border border-[var(--line2)] bg-[var(--panel)] py-1 text-[12px] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]"
              style={{ left: plusMenu.x, top: Math.max(4, plusMenu.y - 14), transform: 'translateX(calc(-100% - 4px))' }}>
              <button className={`flex w-full items-center gap-2 px-3 text-left hover:bg-[var(--raise)] ${phone ? 'h-11' : 'h-8'}`}
                onClick={() => {
                  const now = barsRef.current[barsRef.current.length - 1]?.c;
                  if (now) addAlert(sym, plusMenu.price, now);
                  setPlusMenu(null); plusHold.current = false;
                  if (plusRef.current) plusRef.current.style.display = 'none';
                }}>
                <span style={{ color: 'var(--warn)' }}><IconBell /></span>
                <span>Add alert on <b>{sym}</b> at <span className="tabular-nums">{plusMenu.price}</span></span>
              </button>
            </div>
          </>
        )}
        {vpciStrip && (() => {
          /* VPCI as one row under the chart, like the phone (owner, 11 Dec 2026: "make the desktop display VPCI like this"): label
             over value, every cell its own column, nothing drawn over the candles. MST / TRD / VM / CNF follow the bar under the
             crosshair (perBar); the rest are the last bar's. Double-click for the VPCI settings. */
          const hi = hover.bar ? view.findIndex(b => toChartTime(b.t, isDaily) === hover.bar!.t) : -1;
          const per: Record<string, { text: string; tone: keyof typeof VPCI_TONE_COLOR } | undefined> = hi >= 0
            ? { MST: vpciOut!.perBar.mst[hi], TRD: vpciOut!.perBar.trd[hi], VM: vpciOut!.perBar.vm[hi], CNF: vpciOut!.perBar.cnf[hi] } : {};
          /* Every cell of the chart's own profile (Day Trader; Market on QQQ etc.), not the phone's Mobile set (owner, 11 Dec 2026:
             "it can be day trading profile, not day trading mobile"): the metrics table's cells, then the volume table's, as they
             read left to right on TradingView. */
          const cells = [...shownCells.filter(c => c.table === 'metrics'), ...shownCells.filter(c => c.table !== 'metrics')];
          const tight = paneW != null && paneW / cells.length < 52;   // small charts: smaller values so they aren't cut off
          return (
            <div onDoubleClick={() => setVpciEdit(true)} title="Double-click for VPCI settings"
              /* equal gaps between cells whatever each one's width (owner, 11 Dec 2026: "space it better") */
              className="absolute inset-x-0 bottom-0 z-20 flex select-none items-center justify-evenly gap-1 border-t border-[var(--line)] bg-[var(--raise)] px-1 text-center tabular-nums"
              style={{ height: VPCI_STRIP_H }}>
              {cells.map(c => {
                const c24 = c.key === 'CHG%' && base24 && last ? (last.c / base24 - 1) * 100 : null;
                const cur = c24 != null
                  ? { ...c, text: `${c24 >= 0 ? '' : '−'}${Math.abs(c24).toFixed(2)}%`, tone: (c24 > 0 ? 'brightUp' : 'brightDown') as typeof c.tone }
                  : per[c.key] ?? c;
                return (
                  <InfoDot key={c.key} content={<div className="whitespace-pre-line">{c.tip}</div>}>
                    <div className="min-w-0 shrink">
                      <div className={`truncate uppercase tracking-[0.04em] text-[var(--muted)] ${tight ? 'text-[10px]' : 'text-[12px]'}`}>{c.key}</div>
                      <div className={`truncate font-light ${tight ? 'text-[10px]' : 'text-[12px]'}`} style={{ color: VPCI_TONE_COLOR[cur.tone] }}>{cur.text}</div>
                    </div>
                  </InfoDot>
                );
              })}
            </div>
          );
        })()}
        {!flow && calc?.range && pane0H != null && pane0H > 130 && (
          <div className="absolute left-2 z-10 max-w-[calc(100%-90px)] truncate rounded-md border border-[var(--line2)] bg-[var(--panel)] px-2.5 py-1 text-[12px] tabular-nums text-[var(--text)]" style={{ top: pane0H - (deskPlan ? 106 : 62) - (phone ? 18 : 0) }}
            title="How far today is likely to travel from low to high, set at 10:00 ET. It does not say which way.">
            Day range: likely {calc.range.likely.toFixed(1)}% · so far {calc.range.used.toFixed(1)}%{phone || (paneW ?? 0) < 460 ? '' : ` · usually ${calc.range.from.toFixed(1)}–${calc.range.to.toFixed(1)}%`}
          </div>
        )}
        {/* Plan a Trade, lower left of the price pane (owner, 26 Dec 2026: "lower left I want a Plan A Trade button. call it PLAT"). */}
        {onPlan && !CRYPTO.test(sym) && pane0H != null && pane0H > 90 && (
          <button onClick={() => onPlan(sym)} title={`Plan a Trade: day and swing plans for ${sym}`} aria-label={`Plan a Trade for ${sym}`}
            className={`absolute left-2 z-20 rounded-md border border-[var(--line2)] bg-[var(--panel)] font-semibold text-[var(--text)] hover:bg-[var(--raise)] ${phone ? 'h-8 px-3 text-[12px]' : 'h-6 px-2 text-[11px]'}`} style={{ top: pane0H - (phone ? 36 : 28) }}>PLAT</button>
        )}
        {deskPlan && pane0H != null && pane0H > 90 && (
          <div className="absolute left-2 z-20 flex max-w-[calc(100%-90px)] items-center rounded-md border border-[var(--line2)] bg-[var(--panel)] pl-2.5 text-[12px] text-[var(--text)]" style={{ top: pane0H - (phone ? 80 : 62) }}>
            <span className="truncate tabular-nums">{deskPlan.kind === 'swing' ? 'Swing' : 'Day'} plan: {deskPlan.long ? 'buy' : 'short'} {deskPlan.entry.toFixed(2)}, stop {deskPlan.stop.toFixed(2)}, target {deskPlan.target.toFixed(2)}</span>
            <button onClick={() => setDeskPlan(sym, null)} aria-label="Remove the plan from the chart" title="Remove the plan from the chart"
              className={`grid shrink-0 place-items-center text-[var(--muted)] hover:text-[var(--text)] ${phone ? 'h-10 w-10' : 'h-7 w-7'}`}><IconX /></button>
          </div>
        )}
        {!CRYPTO.test(sym) && pane0H != null && paneW != null && (
          <EarningsMarks sym={sym} tf={tf === 'D' || tf === 'W' ? tf : 'intraday'} bars={view} chart={chartRef.current} height={pane0H} width={paneW} fixture={fixture} />
        )}
        {vpciEdit && <VpciSettings onClose={() => setVpciEdit(false)} />}
        {err && <div className="absolute inset-x-0 top-1/3 z-10 text-center text-[13px] text-[var(--down)]">{err}</div>}
        {!err && !bars.length && <div className="absolute inset-x-0 top-1/3 z-10 text-center text-[13px] text-[var(--muted)]">Loading {sym}…</div>}
      </div>
    </div>
  );
});

const NO_COMPARES: string[] = [];
const NO_LOOK: Looks = {};

export default ChartPane;

function LegendBtn({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return <button onClick={onClick} title={label} aria-label={label} className="w-5 h-5 grid place-items-center rounded text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]">{children}</button>;
}
