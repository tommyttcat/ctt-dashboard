'use client';

/* components/chart/CttChart.tsx — the CTT chart workspace (/admin/chart).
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
 * Multi-chart workspace (1 Dec 2026): up to six charts (ChartPane.tsx owns one chart each) in a
 * grid — 1, 2 side by side, 2 stacked, 3, 2×2, 3×2. The header, tool rail, keyboard and CTT panel
 * act on the ACTIVE pane (click a pane to make it active); "Link symbol" / "Link timeframe" make
 * the ticker search / timeframe act on every pane; "Sync crosshair" shows one moment in all panes.
 * The workspace (layout, panes, active pane, link flags) is kept in localStorage
 * (ctt_chart_workspace_v1); named layouts are saved to /api/admin/chart/layouts. Narrow screens
 * show only the active pane until the phone pass.
 *
 * Design (owner, 30 Nov): "Quiet terminal" — deep ink canvas, one violet accent, soft green/red
 * candles, hairline dividers, tabular numbers; follows the site's dark / light switch. Desktop
 * first: watchlists on the left, tool rail, charts, CTT panel on the right, status bar.
 *
 * Dev only: /tapedeck?fixture=1 on localhost draws sample data and makes no network calls.
 *
 * Chart engine attribution (Apache-2.0 licence of lightweight-charts): the on-chart logo is off
 * (owner, 1 Dec 2026), so the licence's link requirement is met by the "Chart engine by
 * TradingView" link in the status bar. Do not remove that link while the logo is off.
 * NOTICE: TradingView Lightweight Charts™ Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/
 */

import { clearListings } from '@/lib/chart/newListings';
import { peelQty } from '@/lib/broker/peel';
import { subscribeData } from '@/lib/cardsBus';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { bdrdZones, type Zone } from '@/lib/chart/bdrdZones';
import { useDeskFeed } from '@/lib/chart/deskFeed';
import ReadPlan from './ReadPlan';
import { cttRead } from '@/lib/chart/rating';
import { KEYS_OFF_EVENT, setKeysOff } from '@/lib/chart/keyGate';
import type { StreetItem } from '@/lib/news/street';
import { TAG_META } from '@/lib/newsView';
import BreadthPane, { isBreadthSym } from './BreadthPane';
import SquawkControls from './SquawkControls';
import ControlRead from './ControlRead';
import { sampleListings, watchListings } from '@/lib/chart/newListings';
import DashPanel from './DashPanel';
import dynamic from 'next/dynamic';
import { subscribeBroker, type BusOrder, type BusPos } from '@/lib/chart/brokerBus';
import { getSmartPrefs } from '@/lib/chart/smartPrefs';
import { playStopMove } from '@/lib/chart/fillSound';
import { getQty, setQty } from '@/lib/chart/hotQty';
import { watchForKill } from '@/lib/chart/crashReport';
import { matchStops, planSmartStop, sharesFirst, workingStop } from '@/lib/chart/smartStop';
import { getTrails, inHours, runTrailer, startTrail, stopTrail, trailKey, trailerLeads } from '@/lib/chart/trailer';
import type { RmveBar } from '@/lib/chart/indicators';
import { regimeColor, regimeWord } from '@/lib/chart/regime';
import { stageHex } from '@/lib/indicators/stage';
import { poll } from '@/lib/poll';
import type { AlertStore } from '@/lib/chart/drawings';
import { squeeze, fmtShares } from '@/lib/chart/squeeze';
import { useFloat } from '@/components/chart/useFloat';
import { AlertList, AlertToasts, useAlertFiring } from '@/components/chart/AlertToasts';
import { useDeskAlerts } from '@/components/chart/useDeskAlerts';
import VoiceDock from '@/components/chart/VoiceDock';
import { LastTenStrip, TEST_EVENT } from '@/components/chart/CloseBreak';
import { IndicatorDialog, LayerDialog, SettingsDialog, newInst, type StudyInst } from './studiesUi';
import { cleanLooks, LAYER_PARTS, type Looks } from '@/lib/chart/look';
import { studyById } from '@/lib/chart/studies';
import { ChartPickCtx, ActiveChartProvider } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import { MarketDataProvider } from '@/components/MarketDataContext';
import { useTheme } from '@/components/ThemeProvider';
import { FlagIcon, FlagMenu, useFavorites } from './favorites';
import Watchlists, { CardsHarvester } from './Watchlists';
import TodayEvents from './TodayEvents';
import TradePanel from './TradePanel';
import { bq, brokerFetch, getBoth, getBroker, hotTargets, isTabBroker, readAccount, setTabBroker, type BrokerId, type TabBroker } from '@/lib/chart/brokerSel';
import ChartPane, {
  TFS, TF_MIN, tfOf, CHART_TYPES, RANGES, COMPARE_COLORS, DEFAULT_TOGGLES, PALETTE, TOOLS, createPaneBus, fmt, rid, intraday,
  IconGrid, IconSearch, IconPanel, IconSun, IconMoon, IconMagnet, IconUndo, IconRedo, IconEye, IconTrash, IconCandles,
  IconCompare, IconCamera, IconX, IconLayers, IconLayout,
  type Tf, type ChartType, type ScaleMode, type Toggles, type Tool, type PaneInfo, type PaneHandle, type TradeAction,
} from './ChartPane';

const MarketSummary = dynamic(() => import('@/components/MarketSummary'), { ssr: false, loading: () => <p className="p-8 text-[12px] text-[var(--muted)]">Loading the summary cards…</p> });

const LAYERS: [keyof Toggles, string, string][] = [
  ['clouds', 'EMA Clouds', 'V1.7 · 8/9, 5/12, 34/50 on hl2'],
  ['or', 'OR & Period Levels', 'V2.4 · ORH/ORL, PMH/PML, PDH/PDL, ±0.5 ATR, ORB marks · intraday'],
  ['orb', 'ORB & Targets', 'V1.0 · 30-minute opening range and its middle, an arrow on each close outside it, and a target every half range · 1m to 15m charts. SOXL / SOXS 5-minute history: following the first break to the close paid through 2022, thinned out after and lost a little in 2026, before costs'],
  ['range', 'Day range', 'V1.0 · SOXL / SOXS only, 1m to 15m charts · likely high and low for the day, set at 10:00 ET from the first 30 minutes and the last month. 2019-26 test: each line crossed about 1 day in 5, one or the other 4 in 10. No direction; no lines on half days'],
  ['rmve', 'RMVE', 'V1.4 · stretch from the 50 SMA, squeeze shading, regime'],
  ['rmv', 'RMV', 'V1.0 · volatility rank 0–100'],
  ['brief', 'Brief levels', 'Levels the analyst brief names (read from its prose)'],
  ['vol', 'Volume', ''],
  ['bdrd', 'BDRD', 'Full V1.4 · Buy / Red dots and levels from oversold / overbought turns (past 20 / 80), 2-3-5-15-45-65-D-W cluster, weekly green line'],
  ['vpci', 'VPCI', 'V12.3 · coil bar colours and the RVOL · VOL · $VOL · CNF · TRD · VM · MST · RHY / CHG% · VTR · MF tables'],
  ['closeBreak', '1:55 break', 'SOXL / SOXS only · the 3:55 ET minute (1:55 Mountain) moving 0.5%+: "1:55" over the bar when it rose, under it when it fell. 2026: following it to 3:59 was right 73%, +0.55% a trade; flat 2022-25; the next day reversed 11 of 18 moves of 1%+ · untested live'],
  ['gex', 'GEX levels', 'Call Wall, Put Wall and G Flip (gamma flip) from TradeStation\'s live options, next 4 expirations plus the next weekly and monthly. Call Wall = the strike above price with the most call gamma, Put Wall = the most put gamma below. A wall keeps its name until price is about 0.1% past it; a wall that switched today is green if price went up through it, red if down. Under the flip dealers are thought to add to moves, over it to calm them. Assumes dealers are long calls and short puts, which nobody publishes. Open interest is last night\'s. Not tested as a signal · every 5 minutes'],
  ['book', 'Order levels', 'Live · shares waiting to buy (green, support) and to sell (red, resistance) at each price, from TradeStation. Each price step (10 cents at $37) has its own bar on the left: longer and deeper color = more shares, evened out over a few seconds. The bigger ones show their count; two big ones too close for a number each become one bar with their total (stretch the price scale to split them). The line on each side marks the strongest one and holds still until its orders are mostly gone, price trades through, or another is half as big again for 15 seconds. Fainter = seen today, now out of the feed\'s reach, may be gone. The feed covers about 0.7% each way, not the full book · every minute chart, up to 4 tickers · untested'],
];

const TIER: Record<string, { dot: string; word: string }> = {
  green: { dot: 'var(--up)', word: 'Green' }, yellow: { dot: 'var(--warn)', word: 'Yellow' }, red: { dot: 'var(--down)', word: 'Red' },
};
const TONE: Record<RmveBar['tone'], string> = { up: 'var(--up)', down: 'var(--down)', warn: 'var(--warn)', neutral: 'var(--muted)' };

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const fmtCap = (v: number) => (v >= 1e12 ? `$${(v / 1e12).toFixed(2)}T` : v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `$${Math.round(v / 1e6)}M` : `$${Math.round(v / 1e3)}K`);
const rsColor = (rs: number | null) => (rs == null ? 'var(--faint)' : rs >= 90 ? '#e879f9' : rs >= 80 ? 'var(--up)' : rs >= 70 ? '#60a5fa' : 'var(--muted)');
const etTime = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' });

function loadLocal<T>(k: string, d: T): T {
  try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; }
}

/* ---- workspace layouts ---------------------------------------------------------------------- */

type Grid = '1' | '2h' | '2v' | '3c' | '4c' | '2+1' | '2+2' | '2+3' | '2+4' | '1+1' | '1+2' | '1+3' | '1+4';
const GRIDS: Grid[] = ['1', '2h', '2v', '3c', '4c', '2+1', '2+2', '2+3', '2+4', '1+1', '1+2', '1+3', '1+4'];   // 'one big + two' and 3×2 dropped, three side by side added (owner, 1 Dec 2026)
/** The top row's right chart in the 2+n layouts: our ATHI / ATLO breadth (owner, 1 Dec 2026; was SPY). */
const TOP_RIGHT = 'ATHI';
/* "2+n" (owner, 30 Nov 2026): QQQ and SPY side by side on top, n charts side by side below. The old
   2×2 ('4') is the same picture as 2+2, so it became 2+2. */
const TOP_BOTTOM: Partial<Record<Grid, number>> = { '2+1': 1, '2+2': 2, '2+3': 3, '2+4': 4, '1+1': 1, '1+2': 2, '1+3': 3, '1+4': 4 };
/* The locked top row of each top-and-bottom layout: QQQ + ATHI in 2+n; ATHI / ATLO with its breadth pane
   alone across the top in 1+n (owner, 1 Dec 2026: "one over one, two, 3 and 4 … just HI/LO with breadth"). */
const TOP_SYMS: Partial<Record<Grid, string[]>> = {
  '2+1': ['QQQ', TOP_RIGHT], '2+2': ['QQQ', TOP_RIGHT], '2+3': ['QQQ', TOP_RIGHT], '2+4': ['QQQ', TOP_RIGHT],
  '1+1': [TOP_RIGHT], '1+2': [TOP_RIGHT], '1+3': [TOP_RIGHT], '1+4': [TOP_RIGHT],
};
/** How many charts the locked top row holds (0 = no locked row). */
const topN = (g: Grid) => TOP_SYMS[g]?.length ?? 0;
/** A top-row chart's timeframe when it is first put there: QQQ 45m, ATHI 5m (its daily list is new). */
const topTf = (sym: string): Tf => (sym === 'QQQ' ? '45m' : '5m');
/** Stored layouts from before 30 Nov 2026. */
const OLD_GRID: Record<string, Grid> = { '4': '2+2', '3': '3c', '6': '2+4' };   // layouts the chart no longer offers
const gridOf = (g: unknown): Grid | null => OLD_GRID[g as string] ?? (GRIDS.includes(g as Grid) ? (g as Grid) : null);
const GRID_N: Record<Grid, number> = { '1': 1, '2h': 2, '2v': 2, '3c': 3, '4c': 4, '2+1': 3, '2+2': 4, '2+3': 5, '2+4': 6, '1+1': 2, '1+2': 3, '1+3': 4, '1+4': 5 };
const below = (n: number) => (n === 1 ? 'one below' : `${['', '', 'two', 'three', 'four'][n]} side by side below`);
const GRID_LABEL: Record<Grid, string> = {
  '1': 'One chart', '2h': 'Two side by side', '2v': 'Two stacked', '3c': 'Three side by side', '4c': 'Four side by side',
  '2+1': `QQQ and ATHI on top, ${below(1)}`, '2+2': `QQQ and ATHI on top, ${below(2)}`, '2+3': `QQQ and ATHI on top, ${below(3)}`, '2+4': `QQQ and ATHI on top, ${below(4)}`,
  '1+1': `Tabs and ATHI / ATLO on top, ${below(1)}`, '1+2': `Tabs and ATHI / ATLO on top, ${below(2)}`, '1+3': `Tabs and ATHI / ATLO on top, ${below(3)}`, '1+4': `Tabs and ATHI / ATLO on top, ${below(4)}`,
};
const lcm2 = (n: number) => (n % 2 ? n * 2 : n);   // columns that both 2 and n divide
const colsOf = (g: Grid) => (topN(g) === 2 ? lcm2(TOP_BOTTOM[g]!) : TOP_BOTTOM[g]!);
const GRID_CSS: Record<Grid, React.CSSProperties> = {
  '1': { gridTemplateColumns: 'minmax(0,1fr)', gridTemplateRows: 'minmax(0,1fr)' },
  '2h': { gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gridTemplateRows: 'minmax(0,1fr)' },
  '2v': { gridTemplateColumns: 'minmax(0,1fr)', gridTemplateRows: 'repeat(2,minmax(0,1fr))' },
  '3c': { gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gridTemplateRows: 'minmax(0,1fr)' },
  '4c': { gridTemplateColumns: 'repeat(4,minmax(0,1fr))', gridTemplateRows: 'minmax(0,1fr)' },
  ...Object.fromEntries(Object.keys(TOP_BOTTOM).map(g => [g, { gridTemplateColumns: `repeat(${colsOf(g as Grid)},minmax(0,1fr))`, gridTemplateRows: 'repeat(2,minmax(0,1fr))' }])),
} as Record<Grid, React.CSSProperties>;
/** Where pane i sits in a top-and-bottom layout: the top chart(s) share the columns, the bottom n share them too. */
const cellStyle = (grid: Grid, i: number): React.CSSProperties | undefined => {
  const n = TOP_BOTTOM[grid], top = topN(grid);
  if (!n) return undefined;
  const cols = colsOf(grid);
  return { gridColumn: `span ${i < top ? cols / top : cols / n}` };
};
/** Layouts with a top and a bottom row: these get the draggable line between them. */
const TWO_ROWS = new Set<Grid>(['2v', '2+1', '2+2', '2+3', '2+4', '1+1', '1+2', '1+3', '1+4']);
/* The 2+n layouts share one row split (owner, 1 Dec 2026: "whatever the other is locked at") —
   a short top row by default; dragging it in one moves it in all four. */
const splitKey = (g: Grid): string => (topN(g) === 2 ? '2+n' : topN(g) === 1 ? '1+n' : g);
const DEFAULT_SPLIT: Record<string, number> = { '2+n': 0.27, '1+n': 0.3 };
const ROW_SPLIT_KEY = 'ctt_chart_row_split_v1';
/** The little layout pictures: rectangles in a 20×14 box. */
const row = (n: number, y: number): [number, number, number, number][] => {
  const w = (18 - (n - 1)) / n;
  return Array.from({ length: n }, (_, i) => [1 + i * (w + 1), y, w, 5.5] as [number, number, number, number]);
};
const GRID_ICON: Record<Grid, [number, number, number, number][]> = {
  '1': [[1, 1, 18, 12]],
  '2h': [[1, 1, 8.5, 12], [10.5, 1, 8.5, 12]],
  '2v': [[1, 1, 18, 5.5], [1, 7.5, 18, 5.5]],
  '3c': [[1, 1, 5.33, 12], [7.33, 1, 5.33, 12], [13.67, 1, 5.33, 12]],
  '4c': [[1, 1, 3.75, 12], [5.75, 1, 3.75, 12], [10.5, 1, 3.75, 12], [15.25, 1, 3.75, 12]],
  '2+1': [...row(2, 1), ...row(1, 7.5)], '2+2': [...row(2, 1), ...row(2, 7.5)],
  '2+3': [...row(2, 1), ...row(3, 7.5)], '2+4': [...row(2, 1), ...row(4, 7.5)],
  '1+1': [...row(1, 1), ...row(1, 7.5)], '1+2': [...row(1, 1), ...row(2, 7.5)],
  '1+3': [...row(1, 1), ...row(3, 7.5)], '1+4': [...row(1, 1), ...row(4, 7.5)],
};
/** Timeframes new panes take, in order, skipping ones already on screen. */
const GROW_TFS: Tf[] = ['D', '65m', '15m', '5m', '3m', '45m', 'W'];

/* Each chart keeps its own indicators and their colours (owner, 3 Dec 2026: "indicators load by individual charts, not globally").
   A chart saved before that has none of its own and shows the old shared set until it is changed. */
interface Own { studies?: StudyInst[]; toggles?: Toggles; look?: Looks }
interface PaneSpec extends Own { id: string; sym: string; tf: Tf }
/** A chart's indicators for a new chart made from it. */
const ownOf = (p: Own): Own => ({ ...(p.studies ? { studies: p.studies.map(x => ({ ...x })) } : {}), ...(p.toggles ? { toggles: { ...p.toggles } } : {}), ...(p.look ? { look: { ...p.look } } : {}) });
/** The same, checked, from storage or a saved layout. */
function cleanOwn(raw: Own): Own {
  const out: Own = {};
  if (Array.isArray(raw.studies)) out.studies = raw.studies.filter(x => studyById(x?.id) && typeof x.uid === 'string' && x.inputs && typeof x.inputs === 'object').map(x => ({ ...x, look: cleanLooks(x.look) }));
  if (raw.toggles && typeof raw.toggles === 'object') out.toggles = { ...DEFAULT_TOGGLES, ...raw.toggles };
  const look = cleanLooks(raw.look);
  if (look) out.look = look;
  return out;
}
const NO_LOOK: Looks = {};
/** An iPad running the big chart (iPadOS Safari says "Macintosh", so also by touch points). Client only. */
const isIpad = () => typeof navigator !== 'undefined' && (/iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1));
type DeskSet = { sym: string; tf: string } & Own;
/* iPad charts whose indicators were changed ON the iPad (owner, 21 Dec 2026: "iPad indicator changes should stick, not reset on
   open"): kept in this browser by chart window id; the desktop sync leaves these alone. */
const IPAD_OWN = 'ctt_ipad_own_v1';
const ipadOwn = (): Set<string> => { try { const v = JSON.parse(localStorage.getItem(IPAD_OWN) || '[]'); return new Set(Array.isArray(v) ? v.filter(x => typeof x === 'string') : []); } catch { return new Set(); } };
const markIpadOwn = (id: string) => { try { const s = ipadOwn(); if (s.has(id)) return; s.add(id); localStorage.setItem(IPAD_OWN, JSON.stringify([...s].slice(-200))); } catch { /* storage off */ } };
/** The desktop set for a chart: same ticker + timeframe, then same ticker, then same timeframe, then an intraday one, then the first. */
const deskSetFor = (sets: DeskSet[], sym: string, tf: string) => {
  const s = sym.toUpperCase();
  return sets.find(x => x.sym === s && x.tf === tf) ?? sets.find(x => x.sym === s) ?? sets.find(x => x.tf === tf) ?? sets.find(x => x.tf !== 'D' && x.tf !== 'W') ?? sets[0];
};
interface Workspace { grid: Grid; panes: PaneSpec[]; active: string; linkSym: boolean; linkTf: boolean; syncCross: boolean }
const WS_KEY = 'ctt_chart_workspace_v1';

interface SavedLayout {
  name: string; grid: Grid; panes: ({ sym: string; tf: Tf } & Own)[]; linkSymbol: boolean; linkTf: boolean;
  toggles: Toggles; studies: StudyInst[]; chartType: ChartType;
}

/** A stored workspace, checked; null when missing or malformed. */
function readWorkspace(): Workspace | null {
  try { return checkWorkspace(JSON.parse(localStorage.getItem(WS_KEY) || 'null')); } catch { return null; }
}

/* Chart tabs (owner, 1 Dec 2026): each tab is its own workspace — layout, panes, links — like
   browser tabs. Kept in this browser only (localStorage), no KV. The active tab's workspace is the
   live `ws`; the others sit here until switched to. */
/** `broker`: which account this tab trades (owner, 10 Dec 2026: one tab TradeStation, another Webull); unset = TradeStation. */
interface ChartTab { id: string; name: string; ws: Workspace; broker?: TabBroker }
/** One hotkey order at one broker → its answer, "TS: …" / "WB: …" when it went to both (Both mode). */
type HotRes = { b: BrokerId; ok: boolean; message: string };
const BR = { ts: 'TS', wb: 'WB' } as const;
async function postHot(b: BrokerId, body: Record<string, unknown>): Promise<HotRes> {
  try {
    const j = await brokerFetch(bq('/api/admin/broker/hotkey', b), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => r.json());
    return { b, ok: !!j.ok, message: String(j.message || 'Not sent') };
  } catch { return { b, ok: false, message: 'Not sent — network error' }; }
}
const joinHot = (rs: HotRes[]) => (rs.length === 1 ? rs[0].message : rs.map(r => `${BR[r.b]}: ${r.message.replace(/^WEBULL · /, '')}`).join('  ·  '));
const TABS_KEY = 'ctt_chart_tabs_v1';
/* Each chart tab's account as last picked (Ctrl-1/2/3 or the chips), written ONLY when picked (owner, 14 Dec 2026: "if it's on CTRL 3 it
   needs to stay. it seems to be changing"). TABS_KEY is rewritten by every open TapeDeck window on each chart change, so after a
   reload an older window's copy could undo a pick. */
const PICKS_KEY = 'ctt_chart_tab_broker_v1';
const brokerPicks = (): Record<string, unknown> => {
  try { const v = JSON.parse(localStorage.getItem(PICKS_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
};

function checkWorkspace(raw: unknown): Workspace | null {
  try {
    const w = raw as Partial<Workspace> | null;
    const grid = gridOf(w?.grid);
    if (!w || !grid || !Array.isArray(w.panes)) return null;
    const panes = w.panes.filter(p => p && typeof p.id === 'string' && TICKER.test(String(p.sym)) && tfOf(p.tf)).map(p => ({ id: p.id, sym: p.sym, tf: tfOf(p.tf)!, ...cleanOwn(p) })).slice(0, GRID_N[grid]);
    if (panes.length !== GRID_N[grid]) return null;
    const active = panes.some(p => p.id === w.active) ? String(w.active) : panes[0].id;
    return { grid, panes, active, linkSym: w.linkSym === true, linkTf: w.linkTf === true, syncCross: w.syncCross === true };
  } catch { return null; }
}

/** Grow or shrink the pane list to a layout. New panes copy the active ticker, unused timeframes. */
function fitPanes(panes: PaneSpec[], active: string, grid: Grid): { panes: PaneSpec[]; active: string } {
  const n = GRID_N[grid];
  const act = panes.find(p => p.id === active) ?? panes[0];
  const out = panes.slice(0, n);
  while (out.length < n) {
    const used = new Set(out.map(p => p.tf));
    out.push({ id: rid(), sym: act.sym, tf: GROW_TFS.find(t => !used.has(t)) ?? act.tf, ...ownOf(act) });
  }
  return { panes: out, active: out.some(p => p.id === active) ? active : out[0].id };
}

/** A workspace in another layout: the charts below keep their tickers. */
function toGrid(w: Workspace, g: Grid): Workspace {
  const syms = TOP_SYMS[g];
  if (!syms) {   // leaving a locked top row: the charts below carry on, the top ones go
    const rest = topN(w.grid) ? [...w.panes.slice(topN(w.grid)), ...w.panes.slice(0, topN(w.grid))] : w.panes;
    return { ...w, grid: g, ...fitPanes(rest, w.active, g) };
  }
  /* The locked row on top (QQQ + ATHI, or ATHI alone); the charts below keep the tickers in play
     (owner, 30 Nov 2026). Linked symbols would turn them all into one ticker, so linking goes off. */
  const oldTop = w.panes.slice(0, topN(w.grid)), oldBelow = w.panes.slice(topN(w.grid));
  const top = syms.map(x => oldTop.find(p => p.sym === x) ?? { id: rid(), sym: x, tf: topTf(x) });
  const n = TOP_BOTTOM[g]!, act = oldBelow.find(p => p.id === w.active) ?? oldBelow[0] ?? w.panes[0];
  const below = oldBelow.slice(0, n);
  while (below.length < n) { const used = new Set(below.map(p => p.tf)); below.push({ id: rid(), sym: act.sym, tf: GROW_TFS.find(t => !used.has(t)) ?? act.tf, ...ownOf(act) }); }
  return { ...w, grid: g, panes: [...top, ...below], active: below.some(p => p.id === w.active) ? w.active : below[0].id, linkSym: topN(w.grid) ? w.linkSym : false };
}
/* The tabs + ATHI row is always there (owner, 2 Dec 2026: "locked and never go away"): every layout is ATHI on top with 1-4
   charts below. A layout kept from before (saved, or in another chart tab) becomes the one with as many charts. */
const LOCKED: Partial<Record<Grid, Grid>> = { '1': '1+1', '2h': '1+2', '2v': '1+2', '3c': '1+3', '4c': '1+4', '2+1': '1+1', '2+2': '1+2', '2+3': '1+3', '2+4': '1+4' };

/* ---- component ------------------------------------------------------------------------------ */

export default function CttChart() {
  const { theme, toggle: toggleTheme } = useTheme();
  const pal = PALETTE[theme === 'light' ? 'light' : 'dark'];

  const [ws, setWs] = useState<Workspace>(() => {
    const id = 'p1';
    return { grid: '1', panes: [{ id, sym: 'SPY', tf: '5m' }], active: id, linkSym: false, linkTf: false, syncCross: false };
  });
  /* Locked (owner, 1 Dec 2026): in the 2+n layouts the top row is ALWAYS QQQ left, ATHI right —
     whatever set the workspace (a saved layout, a chart tab, a link toggle, a typed ticker). The
     timeframes stay the owner's to change. */
  useEffect(() => {
    const syms = TOP_SYMS[ws.grid];
    if (!syms || ws.panes.length < syms.length || syms.every((x, i) => ws.panes[i].sym === x)) return;
    setWs(w => {
      const top = TOP_SYMS[w.grid];
      if (!top || w.panes.length < top.length) return w;
      return { ...w, panes: w.panes.map((p, i) => (i < top.length && p.sym !== top[i] ? { ...p, sym: top[i], tf: topTf(top[i]) } : p)) };
    });
  }, [ws.grid, ws.panes]);
  // Any workspace without that row, however it was set, gets it (LOCKED).
  useEffect(() => { if (LOCKED[ws.grid]) setWs(w => (LOCKED[w.grid] ? toGrid(w, LOCKED[w.grid]!) : w)); }, [ws.grid]);
  const [info, setInfo] = useState<PaneInfo | null>(null);
  const [readOpen, setReadOpen] = useState(false);   // the CTT read's reasons, collapsed by default
  /* Shares / market cap for the MCAP tile (api/admin/chart/name — browser-cached a week, so no extra calls). */
  const [coInfo, setCoInfo] = useState<{ s: string; shares: number | null; mcap: number | null; sector?: string | null; industry?: string | null } | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selRaw, setSel] = useState(-1);   // the row ↑ / ↓ picked; -1 = the typed text (owner, 15 Dec 2026)
  const [recent, setRecent] = useState<string[]>([]);
  const [toggles, setToggles] = useState<Toggles>(DEFAULT_TOGGLES);
  const [layersOpen, setLayersOpen] = useState(false);
  const [studies, setStudies] = useState<StudyInst[]>([]);
  const [editing, setEditing] = useState<{ pane: string; uid: string } | null>(null);
  const [editLayer, setEditLayer] = useState<keyof Toggles | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  /* The side columns auto-hide like the macOS Dock (owner, 1 Dec 2026) unless pinned; remembered in this browser. */
  /* Auto-hide is a per-device switch (owner, 1 Dec 2026: hide on the iPad, "desktop not so much"): with nothing
     saved, a touch screen starts auto-hiding and a mouse screen starts docked. v2 key so the first visit after
     this change gets that default (v1 was written before it was read, so every browser saved "auto-hide"). */
  const [dockPin, setDockPin] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const dockLoaded = useRef(false);
  useEffect(() => {
    try {
      const raw = localStorage.getItem('ctt_chart_dock_v2');
      if (raw) { const v = JSON.parse(raw); setDockPin({ left: v.left === true, right: v.right === true }); }
      else { const docked = !window.matchMedia('(pointer: coarse)').matches; setDockPin({ left: docked, right: docked }); }
    } catch { /* none */ }
    dockLoaded.current = true;
  }, []);
  useEffect(() => { if (!dockLoaded.current) return; try { localStorage.setItem('ctt_chart_dock_v2', JSON.stringify(dockPin)); } catch { /* storage off */ } }, [dockPin]);
  const autoHide = !dockPin.left && !dockPin.right;
  const toggleSidesRef = useRef<() => void>(() => {});
  toggleSidesRef.current = () => setDockPin(autoHide ? { left: true, right: true } : { left: false, right: false });   // ⇧[ — same as the header button
  const [watchOpen, setWatchOpen] = useState(true);
  const [brief, setBrief] = useState<unknown>(null);
  const [alerts, setAlerts] = useState<AlertStore>({ alerts: [], fired: [] });
  const [tool, setTool] = useState<Tool>('none');
  const [magnet, setMagnet] = useState(true);
  const [drawHidden, setDrawHidden] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);   // a one-line note for a hotkey that did something you can't see
  useEffect(() => { if (!flash) return; const id = setTimeout(() => setFlash(null), 2600); return () => clearTimeout(id); }, [flash]);
  const [tfType, setTfType] = useState('');   // TradingView-style interval typing: 65 ⏎ → 65m
  const tfTypeRef = useRef('');
  tfTypeRef.current = tfType;
  useEffect(() => { if (!tfType) return; const id = setTimeout(() => setTfType(''), 4000); return () => clearTimeout(id); }, [tfType]);
  /* ⇧Q: type the hotkey share count on the chart (owner, 2 Dec 2026) — digits, ⏎ saves it for this chart window (lib/chart/hotQty;
     the Trade panel's "Hotkey shares" shows the active window's), Esc cancels. null = not typing. */
  const [qtyType, setQtyType] = useState<string | null>(null);
  const qtyTypeRef = useRef<string | null>(null);
  qtyTypeRef.current = qtyType;
  /* Which broker's shares ⇧Q is typing: the tab's, or in Both mode TradeStation's first, then Webull's (⏎ moves on). */
  const [qtyFor, setQtyFor] = useState<BrokerId>('ts');
  const qtyForRef = useRef<BrokerId>('ts');
  useEffect(() => { qtyForRef.current = qtyFor; }, [qtyFor]);
  useEffect(() => { if (qtyType == null) return; const id = setTimeout(() => setQtyType(null), 8000); return () => clearTimeout(id); }, [qtyType]);
  const [drawer, setDrawer] = useState(false);
  const [ready, setReady] = useState(false);
  const [fixture, setFixture] = useState(false);
  const fixtureRef = useRef(false);
  fixtureRef.current = fixture;
  const alertHits = useAlertFiring(alerts, setAlerts, fixture, ready, 20);   // pop-up + bell the moment a price alert trades (lib/chart/alertWatch)
  const [wasDocked, setWasDocked] = useState(false), [popFrom, setPopFrom] = useState(0);
  const deskHits = useDeskAlerts(ready && !fixture, 20);   // the Trading Desk's names: broke out, failed, new, news (owner, 29 Dec 2026)
  /* Favorites watchlist (owner, 30 Nov 2026): ⌥W or the star adds / removes the charted ticker; the flag beside it puts it
     on a coloured list (2 Dec). Loaded once the page knows whether it is in sample mode. */
  const { favorites, flags, toggleFav, setFlag, sections: favSections, order: favOrder, looseAfter: favLoose, saveSections, reload: readFavs } = useFavorites(ready, fixture, setFlash);
  const favRef = useRef<string[]>([]);
  favRef.current = favorites;
  const [flagOpen, setFlagOpen] = useState(false);
  const [chartType, setChartType] = useState<ChartType>('candles');
  const [scaleMode, setScaleMode] = useState<ScaleMode>('normal');
  const [autoScale, setAutoScale] = useState(true);
  const [ext, setExt] = useState(true);
  const [flow, setFlow] = useState(false);   // Flow mode on every chart (lib/chart/flow; owner, 2 Jan 2027)
  const [compares, setCompares] = useState<string[]>([]);
  const [menu, setMenu] = useState<'type' | 'compare' | 'layout' | 'alerts' | 'help' | null>(null);
  const [compareInput, setCompareInput] = useState('');
  const [narrow, setNarrow] = useState(false);
  const [saved, setSaved] = useState<SavedLayout[] | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [bus] = useState(createPaneBus);
  const handles = useRef(new Map<string, PaneHandle>());

  const activePane = ws.panes.find(p => p.id === ws.active) ?? ws.panes[0];
  /* Hotkey shares follow the ticker (lib/chart/hotQty, 21 Dec 2026), read at the press too. */
  const symRef = useRef(activePane.sym);
  symRef.current = activePane.sym;
  useEffect(() => { setQtyType(null); }, [activePane.id]);   // another window clicked mid-typing: nothing is saved

  // ---- chart tabs ----
  /* "News" (was "Dash", news only since 3 Dec 2026) sits before the chart tabs. */
  /* 'desk' = the Trading Desk beside it (owner, 26 Dec 2026). */
  const [dash, setDash] = useState<false | 'news' | 'desk'>(false);
  const [planFor, setPlanFor] = useState<{ s: string; n: number } | null>(null);   // PLAT on a chart: the Desk opens planning that ticker (owner, 26 Dec 2026)
  useDeskFeed(ready && !fixture);   // the Desk's list stays current all day, so its tab opens with data (owner, 26 Dec 2026)
  const planSym = useCallback((s: string) => { setPlanFor({ s, n: Date.now() }); setDash('desk'); }, []);
  if (!dash && planFor) setPlanFor(null);   // opening the Desk by its tab starts fresh
  const [tabs, setTabs] = useState<ChartTab[]>([]);
  const [tabId, setTabId] = useState('');
  useEffect(() => {
    if (!ready || tabId) return;
    try {
      const raw = JSON.parse(localStorage.getItem(TABS_KEY) || 'null') as { tabs?: ChartTab[]; active?: string } | null;
      const list = (raw?.tabs ?? []).flatMap(t => { const w = checkWorkspace(t?.ws); return w && typeof t.id === 'string' ? [{ id: t.id, name: String(t.name || 'Chart').slice(0, 24), ws: w, ...(isTabBroker(t.broker) ? { broker: t.broker } : {}) }] : []; });
      // Each tab's Ctrl-1/2/3 choice from its own key (see pickBroker): it wins over the list, which any open TapeDeck window rewrites.
      const picked = brokerPicks();
      for (const t of list) { const v = picked[t.id]; if (isTabBroker(v)) t.broker = v; }
      // ...but every tab opens on TS+WB (owner, 21 Dec 2026: "I want to always go back to both TS/WB" — desktop and iPad too).
      for (const t of list) t.broker = 'both';
      if (list.length && raw?.active && list.some(t => t.id === raw.active)) { setTabs(list); setTabId(raw.active); return; }
    } catch { /* start fresh */ }
    const id = rid();
    setTabs([{ id, name: 'Chart 1', ws }]); setTabId(id);
  }, [ready, tabId, ws]);
  useEffect(() => {
    if (!ready || !tabId) return;
    localStorage.setItem(TABS_KEY, JSON.stringify({ tabs: tabs.map(t => (t.id === tabId ? { ...t, ws } : t)), active: tabId }));
  }, [tabs, tabId, ws, ready]);
  /* The tab on screen picks the broker every order goes to (lib/chart/brokerSel). News keeps the last chart tab's. */
  const tabBroker: TabBroker = tabs.find(t => t.id === tabId)?.broker ?? 'both';
  useEffect(() => { if (tabId) setTabBroker(tabBroker); }, [tabId, tabBroker]);
  const [flipN, setFlipN] = useState(0);   // each pick restarts the minute below, even the same account again
  const pickBroker = useCallback((b: TabBroker) => {
    setFlipN(n => n + 1);
    setTabs(ts => ts.map(t => (t.id === tabId ? { ...t, broker: b } : t))); setTabBroker(b);
    try { localStorage.setItem(PICKS_KEY, JSON.stringify({ ...brokerPicks(), [tabId]: b })); } catch { /* storage off */ }
    // An open ⇧Q entry follows the flip (owner, 14 Dec 2026: "everything account related needs to change immediately including shift Q").
    if (qtyTypeRef.current != null) setQtyFor(b === 'both' ? 'ts' : b);
  }, [tabId]);
  const pickRef = useRef(pickBroker);   // the Ctrl-1 / Ctrl-2 listener sees the latest
  useEffect(() => { pickRef.current = pickBroker; }, [pickBroker]);
  /* TS+WB is home (owner, 14 Dec 2026: "if a minute goes by and it's on ctrl 1 or 2, change it to CTRL 3"): a tab on one account goes
     back to both after 3 s IDLE (owner, 21 Dec 2026: "if its idle it needs to go back to both"; 22 Dec: "3 seconds vs 5"): each Ctrl-1 /
     Ctrl-2, click, tap or key starts the 3 s again, so a buy and its stop stay on the account picked. */
  const IDLE_BACK_MS = 3_000;
  useEffect(() => {
    if (!tabId || tabBroker === 'both') return;
    const back = () => {
      pickRef.current('both');
      const q = (x: BrokerId) => Number(getQty(symRef.current, x) || 0).toLocaleString();
      setFlash(`TS+WB - ${q('ts')} / ${q('wb')}`);
    };
    let t = setTimeout(back, IDLE_BACK_MS);
    const touch = () => { clearTimeout(t); t = setTimeout(back, IDLE_BACK_MS); };
    window.addEventListener('pointerdown', touch, true);
    window.addEventListener('keydown', touch, true);
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', touch, true); window.removeEventListener('keydown', touch, true); };
  }, [tabId, tabBroker, flipN]);
  /* Ctrl-1 TradeStation, Ctrl-2 Webull for this chart tab (owner, 10 Dec 2026; was ⇧1 / ⇧2 the same day). Its own listener in the
     capture phase, ahead of every other key handler on the page, from any box; by key position (e.code). Also Ctrl + numpad 1/2. */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      const b: TabBroker | null = e.code === 'Digit1' || e.code === 'Numpad1' ? 'ts' : e.code === 'Digit2' || e.code === 'Numpad2' ? 'wb' : e.code === 'Digit3' || e.code === 'Numpad3' ? 'both' : null;
      if (!b) return;
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      pickRef.current(b);
      // Brief, with this window's ⇧Q hotkey shares for the account (owner, 14 Dec 2026: "show TS - (and the number of shares)").
      const q = (x: BrokerId) => Number(getQty(symRef.current, x) || 0).toLocaleString();
      setFlash(b === 'both' ? `TS+WB - ${q('ts')} / ${q('wb')}` : `${b === 'ts' ? 'TS' : 'WB'} - ${q(b)}`);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const switchTab = (id: string) => {
    setDash(false);
    if (id === tabId) return;
    const target = tabs.find(t => t.id === id);
    if (!target) return;
    setTabs(ts => ts.map(t => (t.id === tabId ? { ...t, ws } : t)));
    setTabId(id); setWs(target.ws);
  };
  // News and the Trading Desk hide the chart, so its hotkeys, orders included, are off there (lib/chart/keyGate).
  useLayoutEffect(() => { setKeysOff(!!dash); return () => setKeysOff(false); }, [dash]);
  useEffect(() => {
    const f = () => setFlash('Trading hotkeys are off here. Open a chart first.');
    window.addEventListener(KEYS_OFF_EVENT, f);
    return () => window.removeEventListener(KEYS_OFF_EVENT, f);
  }, []);
  // ⇧↑ next chart tab (1 → 2 → 3), ⇧↓ previous (owner, 1 Dec 2026); refs so the key handler sees the latest.
  const tabNav = useRef<(dir: 1 | -1) => void>(() => {});
  tabNav.current = (dir: 1 | -1) => {
    // Chart 1, 2, 3 …, then News and the Desk: the order on screen.
    const seq = [...tabs.map(t => t.id), 'news', 'desk'];
    const i = seq.indexOf(dash || tabId);
    const next = seq[(i + dir + seq.length) % seq.length];
    if (next === 'news' || next === 'desk') setDash(next); else switchTab(next);
  };
  /* Short of room the chart tabs scroll: bring the picked one into view. */
  const tabsRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = tabsRow.current, el = row?.querySelector<HTMLElement>(`[data-tab="${tabId}"]`);
    if (!row || !el) return;
    const l = el.offsetLeft, r = l + el.offsetWidth;
    if (l < row.scrollLeft) row.scrollLeft = l; else if (r > row.scrollLeft + row.clientWidth) row.scrollLeft = r - row.clientWidth;
  }, [tabId, tabs.length]);
  const addTab = () => {
    const id = rid(), pid = rid();
    const fresh: Workspace = { grid: '1', panes: [{ id: pid, sym: activePane.sym, tf: activePane.tf, ...ownOf(activePane) }], active: pid, linkSym: false, linkTf: false, syncCross: false };
    const n = tabs.reduce((m, t) => Math.max(m, Number(/^Chart (\d+)$/.exec(t.name)?.[1] ?? 0)), 0) + 1;
    setTabs(ts => [...ts.map(t => (t.id === tabId ? { ...t, ws } : t)), { id, name: `Chart ${n}`, ws: fresh }]);
    setTabId(id); setWs(fresh);
  };
  const closeTab = (id: string) => {
    if (tabs.length < 2) return;
    const i = tabs.findIndex(t => t.id === id);
    const rest = tabs.filter(t => t.id !== id);
    if (id === tabId) { const next = rest[Math.max(0, i - 1)]; setTabs(rest); setTabId(next.id); setWs(next.ws); }
    else setTabs(rest);
  };
  const renameTab = (id: string) => {
    const t = tabs.find(x => x.id === id);
    const name = window.prompt('Tab name', t?.name ?? '');
    if (name && name.trim()) setTabs(ts => ts.map(x => (x.id === id ? { ...x, name: name.trim().slice(0, 24) } : x)));
  };
  const sym = activePane.sym, tf = activePane.tf;
  /* The chart the right column and the Indicators window follow: the active one, or while an ATHI window is active the last
     stock chart selected (owner, 4 Dec 2026: "leave the right panel for the last chart selected"). Hotkeys still act on the
     active window only, so on ATHI they send nothing. */
  const lastStock = useRef<string | null>(null);
  if (!isBreadthSym(activePane.sym)) lastStock.current = activePane.id;
  const rPane = isBreadthSym(activePane.sym)
    ? ws.panes.find(p => p.id === lastStock.current && !isBreadthSym(p.sym)) ?? ws.panes.find(p => !isBreadthSym(p.sym)) ?? activePane
    : activePane;
  const rSym = rPane.sym;
  const indPane = rPane;
  const indStudies = indPane.studies ?? studies, indToggles = { ...DEFAULT_TOGGLES, ...(indPane.toggles ?? toggles) },   // charts saved before a layer existed (gaps, 4 Dec 2026) have no setting for it
    indLook = indPane.look ?? NO_LOOK;
  const setOwn = (id: string, f: (p: PaneSpec) => Own) => { if (isIpad()) markIpadOwn(id); setWs(w => ({ ...w, panes: w.panes.map(p => (p.id === id ? { ...p, ...f(p) } : p)) })); };
  /* Phone sync (owner, 4 Dec 2026: "Yes, sync them"; 15 Dec 2026: "make the indicators match on the phone that TD has"): every
     chart in every tab sends its indicators, colours and CTT layers with its ticker and timeframe to api/admin/chart/phone-setup,
     and the phone uses the set of the chart showing the same ticker. Sent 20 s after the last change, and only when the sets
     differ from the last send (kept in this browser, so a reload or a second window sends nothing new). */
  const phoneTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (fixture || !ready || !tabId || isIpad()) return;   // the iPad reads the desktop's sets (below), it never overwrites them
    const seen = new Set<string>(), sets: { sym: string; tf: string; studies: StudyInst[]; toggles: Toggles; look: Looks }[] = [];
    const all = [ws, ...tabs.filter(t => t.id !== tabId).map(t => t.ws)];   // the tab on screen first: its chart wins a tie
    for (const w of all) for (const p of w.panes) {
      if (isBreadthSym(p.sym) || seen.has(`${p.sym}|${p.tf}`) || sets.length >= 12) continue;
      seen.add(`${p.sym}|${p.tf}`);
      sets.push({ sym: p.sym, tf: p.tf, studies: p.studies ?? studies, toggles: { ...DEFAULT_TOGGLES, ...(p.toggles ?? toggles) }, look: p.look ?? NO_LOOK });
    }
    if (!sets.length) return;
    const body = JSON.stringify({ sets });
    let last = '';
    try { last = localStorage.getItem('ctt_phone_sent_v2') || ''; } catch { /* storage off */ }
    if (phoneTimer.current) clearTimeout(phoneTimer.current);
    if (body === last) return;
    phoneTimer.current = setTimeout(() => {
      fetch('/api/admin/chart/phone-setup', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body })
        .then(r => { if (r.ok) { try { localStorage.setItem('ctt_phone_sent_v2', body); } catch { /* storage off */ } } else console.warn('[phone-setup] not saved', r.status); }).catch(() => {});
    }, 20_000);
  }, [ws, tabs, tabId, studies, toggles, fixture, ready]);
  /* iPad = the desktop (owner, 21 Dec 2026: "all three desktop, ipad and phone should have the same indicators as the desktop by
     default", "Ipad experince needs to be just like the desktop"): each time the iPad opens or comes back to the front, every chart
     in every tab takes the desktop's indicators, colours and layers for its ticker (the same sets the phone reads), except a chart
     whose indicators were changed on the iPad: that one keeps them (IPAD_OWN). Cost: 1 KV read per open / return (admin-only, flat in users); the iPad no longer writes. */
  useEffect(() => {
    if (fixture || !ready || !tabId || !isIpad()) return;
    const load = () => fetch('/api/admin/chart/phone-setup', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => {
      const raw: unknown[] = Array.isArray(j?.sets) ? j.sets : [];
      const sets: DeskSet[] = raw.flatMap(x => {
        const o = x as Record<string, unknown>;
        if (!o || typeof o.sym !== 'string' || typeof o.tf !== 'string' || !Array.isArray(o.studies)) return [];
        return [{ sym: o.sym.toUpperCase(), tf: o.tf, ...cleanOwn(o as Own) }];
      });
      if (!sets.length) return;
      const own = ipadOwn();
      const apply = (w: Workspace): Workspace => ({ ...w, panes: w.panes.map(p => {
        if (isBreadthSym(p.sym) || own.has(p.id)) return p;   // changed on the iPad: it keeps its own
        const s = deskSetFor(sets, p.sym, p.tf);
        return s ? { ...p, studies: (s.studies ?? []).map(x => ({ ...x })), toggles: { ...DEFAULT_TOGGLES, ...s.toggles }, look: s.look ?? NO_LOOK } : p;
      }) });
      setWs(apply);
      setTabs(ts => ts.map(t => ({ ...t, ws: apply(t.ws) })));
    }).catch(() => {});
    load();
    const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [fixture, ready, tabId]);
  /* iPad: a pinch zooms the chart, never the page (owner, 21 Dec 2026: "when I zoom on the chart, it sometimes makes the browser
     window bigger … it needs to be locked"). Safari ignores the viewport's no-zoom for pages, so its gesture events are stopped and
     the page allows only panning. */
  useEffect(() => {
    if (!isIpad()) return;
    const stop = (e: Event) => e.preventDefault();
    const html = document.documentElement, was = html.style.touchAction;
    html.style.touchAction = 'pan-x pan-y';
    document.addEventListener('gesturestart', stop, { passive: false });
    document.addEventListener('gesturechange', stop, { passive: false });
    return () => { html.style.touchAction = was; document.removeEventListener('gesturestart', stop); document.removeEventListener('gesturechange', stop); };
  }, []);
  const setPaneStudies = (id: string, v: React.SetStateAction<StudyInst[]>) => setOwn(id, p => { const cur = p.studies ?? studies; return { studies: typeof v === 'function' ? v(cur) : v }; });
  const pi = info && info.id === activePane.id ? info : null;   // the active pane's report
  const rpi = info && info.id === rPane.id ? info : null;   // the right column's chart's report
  useEffect(() => {
    if (fixture) { setCoInfo({ s: rSym, shares: 2.44e10, mcap: null, sector: 'Technology', industry: 'Software - Infrastructure' }); return; }
    if (isBreadthSym(rSym)) { setCoInfo(null); return; }
    let stale = false;
    // v=3: the week-long browser cache holds answers from before sector existed (3 Dec 2026; v=2 was for `shares`).
    fetch(`/api/admin/chart/name?s=${encodeURIComponent(rSym)}&v=3`).then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stale) setCoInfo(j ? { s: rSym, shares: typeof j.shares === 'number' ? j.shares : null, mcap: typeof j.mcap === 'number' ? j.mcap : null, sector: j.sector ?? null, industry: j.industry ?? null } : null); }).catch(() => {});
    return () => { stale = true; };
  }, [rSym, fixture]);
  /* FLOAT tile (owner, 10 Dec 2026): float + short interest (api/admin/chart/float, browser-cached a day), coloured by squeeze odds. */
  const fl = useFloat(rSym, fixture, isBreadthSym(rSym));
  const sq = squeeze(fl, rpi?.volToday ?? null);
  const mcapNow = coInfo && coInfo.s === rSym ? (coInfo.shares && rpi?.last ? coInfo.shares * rpi.last : coInfo.mcap) : null;
  /* The charted ticker's news (owner, 1 Dec 2026): headlines, press releases and analyst moves from FMP
     (api/admin/chart/news) — fetched when the ticker changes, browser-cached 5 minutes. */
  const [tkNews, setTkNews] = useState<{ s: string; items: StreetItem[] } | null>(null);
  /* Re-checked every 5 minutes while the tab is visible (lib/poll), so fresh headlines show without changing
     ticker (owner, 1 Dec 2026). The route's browser cache is 5 minutes, so this is one FMP round per ticker per 5 min. */
  useEffect(() => {
    if (fixture || isBreadthSym(rSym) || /^(BTC|ETH)USD$/.test(rSym)) { setTkNews(null); return; }
    let stale = false;
    const load = () => fetch(`/api/admin/chart/news?s=${encodeURIComponent(rSym)}`).then(r => (r.ok ? r.json() : null))
      .then(j => { if (!stale && j && Array.isArray(j.items)) setTkNews({ s: rSym, items: j.items }); }).catch(() => {});
    load();
    const stop = poll(load, 5 * 60_000);
    return () => { stale = true; stop(); };
  }, [rSym, fixture]);
  /* The News section folds away by default; its header counts headlines newer than the last time it was opened
     for that ticker, only within the last 24 h (owner, 1 Dec 2026: "collapsible and show if there's new news").
     Seen times live in this browser (ctt_chart_news_seen: ticker -> newest publishedUtc seen, ms). */
  const [newsOpen, setNewsOpen] = useState(false);
  const [newsSeen, setNewsSeen] = useState<Record<string, number>>({});
  useEffect(() => { try { setNewsSeen(JSON.parse(localStorage.getItem('ctt_chart_news_seen') || '{}')); } catch { /* none */ } }, []);
  const newsTimes = tkNews && tkNews.s === rSym ? tkNews.items.map(it => Date.parse(it.publishedUtc)).filter(Number.isFinite) : [];
  const newsFresh = newsTimes.filter(t => t > (newsSeen[rSym] ?? 0) && Date.now() - t < 86_400_000).length;
  useEffect(() => {
    if (!newsOpen || !newsTimes.length) return;
    const top = Math.max(...newsTimes);
    if ((newsSeen[rSym] ?? 0) >= top) return;
    setNewsSeen(prev => {
      const next = { ...prev, [rSym]: top };
      const keep = Object.fromEntries(Object.entries(next).sort((a, b) => b[1] - a[1]).slice(0, 300));
      try { localStorage.setItem('ctt_chart_news_seen', JSON.stringify(keep)); } catch { /* storage off */ }
      return keep;
    });
  });
  const wsRef = useRef(ws);
  useEffect(() => { wsRef.current = ws; }, [ws]);
  const activeHandle = useCallback(() => handles.current.get(wsRef.current.active) ?? null, []);

  // ---- URL + saved settings ----
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const s = (q.get('s') || localStorage.getItem('ctt_chart_sym') || 'SPY').toUpperCase();
    const t0 = (q.get('tf') || localStorage.getItem('ctt_chart_tf') || '5m') as Tf;
    const t = tfOf(t0) ?? '5m';
    setFixture(process.env.NODE_ENV === 'development' && q.get('fixture') === '1');
    const stored = readWorkspace();
    if (stored) {
      // The URL still picks the active pane's ticker / timeframe (linked panes follow).
      const urlS = q.get('s')?.toUpperCase(), urlTf = q.get('tf') as Tf | null;
      setWs({
        ...stored,
        panes: stored.panes.map((p, i) => ({
          ...p,
          // 2+n: the top row is the market — always QQQ / ATHI, never the URL's ticker.
          sym: i < topN(stored.grid) ? TOP_SYMS[stored.grid]![i]
            : urlS && (stored.linkSym || p.id === stored.active) ? urlS : p.sym,
          // A chart newly locked into the top row (SPY → ATHI, 1 Dec 2026) opens on its own timeframe.
          tf: i < topN(stored.grid) && p.sym !== TOP_SYMS[stored.grid]![i] ? topTf(TOP_SYMS[stored.grid]![i])
            : urlTf && tfOf(urlTf) && (stored.linkTf || p.id === stored.active) ? tfOf(urlTf)! : p.tf,
        })),
      });
    } else {
      /* Nothing saved yet: the owner's default (30 Nov 2026) — QQQ 45m and SPY daily across a short
         top row, then the ticker on 65m / 15m / 5m side by side below. */
      const b = q.get('s') ? s : 'QQQ';
      const panes: PaneSpec[] = [
        { id: rid(), sym: 'QQQ', tf: '45m' }, { id: rid(), sym: TOP_RIGHT, tf: '5m' },
        { id: rid(), sym: b, tf: '65m' }, { id: rid(), sym: b, tf: '15m' }, { id: rid(), sym: b, tf: '5m' },
      ];
      if (q.get('tf') && tfOf(q.get('tf'))) panes[2].tf = t;
      setWs(w => ({ ...w, grid: '2+3', panes, active: panes[2].id, linkSym: false, linkTf: false, syncCross: false }));
    }
    setToggles(loadLocal('ctt_chart_toggles', DEFAULT_TOGGLES));
    try { setRecent(JSON.parse(localStorage.getItem('ctt_chart_recent') || '[]')); } catch { /* none */ }
    setPanelOpen(localStorage.getItem('ctt_chart_panel') !== '0');
    setWatchOpen(localStorage.getItem('ctt_chart_watchlist') !== '0');
    const ct = localStorage.getItem('ctt_chart_type') as ChartType | null;
    if (ct && CHART_TYPES.some(x => x[0] === ct)) setChartType(ct);
    setExt(localStorage.getItem('ctt_chart_ext') !== '0');
    setFlow(localStorage.getItem('ctt_chart_flow') === '1');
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
  useEffect(() => { if (ready) localStorage.setItem(WS_KEY, JSON.stringify(ws)); }, [ws, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_toggles', JSON.stringify(toggles)); }, [toggles, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_studies', JSON.stringify(studies)); }, [studies, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_panel', panelOpen ? '1' : '0'); }, [panelOpen, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_watchlist', watchOpen ? '1' : '0'); }, [watchOpen, ready]);
  useEffect(() => { if (ready) localStorage.setItem('ctt_chart_flow', flow ? '1' : '0'); }, [flow, ready]);
  useEffect(() => { if (ready) { localStorage.setItem('ctt_chart_type', chartType); localStorage.setItem('ctt_chart_ext', ext ? '1' : '0'); } }, [chartType, ext, ready]);

  // Narrow screens: only the active pane (the phone pass comes later).
  useEffect(() => {
    const m = window.matchMedia('(max-width: 767px)');
    const f = () => setNarrow(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);

  // ---- data the whole workspace shares ----
  useEffect(() => {
    if (!ready || fixture) return;
    const load = () => fetch('/api/analyst/brief').then(r => (r.ok ? r.json() : null)).then(j => { if (j && !j.pending) setBrief(j); }).catch(() => {});
    load();
    return poll(load, 300_000);
  }, [ready, fixture]);

  const readAlerts = useCallback(() => { fetch('/api/admin/chart/alerts', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => { if (j) setAlerts(j); }).catch(() => {}); }, []);
  useEffect(() => {
    if (ready && !fixture) readAlerts();
  }, [ready, fixture, readAlerts]);
  /* ⇧X then a click: a paper STOP order at that price (api/admin/broker/hotkey intent 'stop'). Holding the name it
     protects the whole position; flat, it's an entry stop for the hotkey shares, buy above the last price, sell below. */
  const placeStop = useCallback((s: string, price: number, last: number | null) => {
    const px = Math.round(price * 100) / 100;
    if (fixture) { setFlash(`Sample mode · stop ${s} @ ${px.toFixed(2)} (not sent)`); return; }
    const qty = Number(getQty(symRef.current)) || 0;
    setFlash(`Stop ${s} @ ${px.toFixed(2)}…`);
    brokerFetch(bq('/api/admin/broker/hotkey'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: s, intent: 'stop', stop: px, price: last, qty }) })
      .then(r => r.json()).then(j => setFlash(j.message || 'Stop not sent')).catch(() => setFlash('Stop not sent — network error'))
      .finally(() => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); });
  }, [fixture]);
  /* A dragged order line dropped at a new price: replace the paper order there (api/admin/broker PATCH). On a refusal
     the next read puts the line back where the order really is. */
  const moveOrder = useCallback((id: string, prices: { limit?: number; stop?: number }) => {
    const at = [prices.stop != null ? `stop ${prices.stop.toFixed(2)}` : '', prices.limit != null ? `limit ${prices.limit.toFixed(2)}` : ''].filter(Boolean).join(' · ');
    const patch = (b: BrokerId, oid: string, body: { limit?: number; stop?: number }) => brokerFetch(bq(`/api/admin/broker?id=${encodeURIComponent(oid)}`, b), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json().then(j => (r.ok ? `moved to ${at}` : `not moved: ${j.error || 'the broker refused it'}`)), () => 'not moved — network error');
    const mine = ordRef.current.find(x => x.id === id);
    /* Both mode (owner, 11 Dec 2026: "make dragging the stop line move both stops"): the chart's lines are TradeStation's, so
       a dragged TradeStation stop also moves Webull's stop on the same ticker and side to the same price. */
    const alsoWb = getBoth() && prices.stop != null && !!mine && (mine.type === 'stop' || mine.type === 'stop_limit');
    setFlash(`Moving ${alsoWb ? 'both stops' : 'order'} to ${at}…`);
    const ts = patch(getBroker(), id, prices);
    const wb: Promise<string | null> = !alsoWb ? Promise.resolve(null) : readAccount<{ orders?: BusOrder[] }>('wb').then(j => {
      const stops = ((j?.orders ?? []) as BusOrder[]).filter(o => o.symbol === mine!.symbol && o.side === mine!.side && (o.type === 'stop' || o.type === 'stop_limit') && o.status !== 'pending_cancel');
      if (!j) return 'could not read the account';
      if (!stops.length) return 'no stop to move';
      return Promise.all(stops.map(o => patch('wb', o.id, o.type === 'stop_limit' && o.limit != null && o.stop != null
        ? { stop: prices.stop, limit: Math.round((o.limit + prices.stop! - o.stop) * 100) / 100 } : { stop: prices.stop }))).then(rs => rs.join(', '));
    });
    Promise.all([ts, wb]).then(([t, w]) => {
      if (mine && prices.stop != null && t.startsWith('moved')) playStopMove(mine.symbol, true);
      const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
      setFlash(w == null ? (t.startsWith('moved') ? `Order ${t}` : cap(t)) : `TS: ${t}  ·  WB: ${w}`);
    }).finally(() => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); });
  }, []);

  /* The trade tags' hover buttons (owner, 2 Dec 2026, TradingView's): ⊖ on an order cancels it, ⊖ on the position
     flattens it (⇧F), SL / TP dragged off the position set a stop loss / take profit for all of it (OCO when both). */
  const tradeAction = useCallback((s: string, a: TradeAction) => {
    if (fixture) { setFlash(`Sample mode · ${a.kind} (not sent)`); return; }
    const done = () => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); };
    if (a.kind === 'cancel') {
      setFlash('Cancelling order…');
      brokerFetch(bq(`/api/admin/broker?id=${encodeURIComponent(a.id)}`), { method: 'DELETE' })
        .then(r => r.json().then(j => ({ ok: r.ok, j })))
        .then(({ ok, j }) => setFlash(ok ? 'Order cancelled' : `Not cancelled: ${j.error || 'the broker refused it'}`))
        .catch(() => setFlash('Not cancelled — network error')).finally(done);
      return;
    }
    const body = a.kind === 'flatten' ? { symbol: s, intent: 'flatten', price: a.last } : { symbol: s, intent: a.kind, at: Math.round(a.price * 100) / 100, price: a.last };
    setFlash(a.kind === 'flatten' ? `Flattening ${s}…` : `${a.kind === 'sl' ? 'Stop loss' : 'Take profit'} ${s} @ ${a.price.toFixed(2)}…`);
    brokerFetch(bq('/api/admin/broker/hotkey'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json()).then(j => setFlash(j.message || 'Not sent')).catch(() => setFlash('Not sent — network error')).finally(done);
  }, [fixture]);

  const addAlert = useCallback((s: string, pr: number, now: number) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: [...a.alerts, { id: rid(), s, price: pr, dir: pr >= now ? 'above' : 'below', email: '', createdAt: new Date().toISOString() }] })); return; }
    fetch('/api/admin/chart/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s, price: pr, now }) })
      .then(r => r.json()).then(j => { if (j.alerts) setAlerts(j); else window.alert(j.error ?? 'Could not save the alert'); }).catch(() => {});
  }, [fixture]);
  /* A dragged alert line dropped at a new price (owner, 10 Dec 2026: alerts like TradingView's). */
  const moveAlert = useCallback((id: string, pr: number, now: number) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: a.alerts.map(x => (x.id === id ? { ...x, price: pr, dir: pr >= now ? 'above' : 'below' } : x)) })); return; }
    fetch('/api/admin/chart/alerts', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, price: pr, now }) })
      .then(r => r.json()).then(j => { if (j.alerts) setAlerts({ alerts: j.alerts, fired: j.fired ?? [] }); setFlash(j.error ? `Alert not moved: ${j.error}` : `Alert moved to ${pr.toFixed(2)}`); })
      .catch(() => setFlash('Alert not moved — network error'));
  }, [fixture]);
  const delAlert = (id: string) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: a.alerts.filter(x => x.id !== id) })); return; }
    fetch(`/api/admin/chart/alerts?id=${id}`, { method: 'DELETE' }).then(r => r.json()).then(j => j.alerts && setAlerts(j)).catch(() => {});
  };

  // ---- panes ----
  const onActivate = useCallback((id: string) => setWs(w => (w.active === id ? w : { ...w, active: id })), []);
  const onInfo = useCallback((i: PaneInfo) => setInfo(i), []);
  const onOpenIndicators = useCallback(() => setLayersOpen(true), []);
  const setTimeframe = useCallback((t: Tf, paneId?: string) => {
    setWs(w => {
      const target = paneId ?? w.active;
      return { ...w, panes: w.panes.map(p => (w.linkTf || p.id === target ? { ...p, tf: t } : p)) };
    });
  }, []);
  const onTfChange = useCallback((id: string, t: Tf) => setTimeframe(t, id), [setTimeframe]);

  /* In the 2+n layouts the top row is the market (QQQ / SPY; owner, 1 Dec 2026): a picked or typed
     ticker never lands there. It goes to the active chart when that is in the bottom row, else to
     the bottom chart used last; linked symbols link the bottom row only. */
  const lastBottom = useRef<string | null>(null);
  useEffect(() => {
    const i = ws.panes.findIndex(p => p.id === ws.active);
    if (topN(ws.grid) && i >= topN(ws.grid)) lastBottom.current = ws.active;
  }, [ws.active, ws.grid, ws.panes]);
  /** Chart a ticker: the active pane, or every pane when symbols are linked. */
  // New names on the summary cards, watched here so it works with the left column closed (lib/chart/newListings).
  useEffect(() => { if (!ready) return; if (fixture) { sampleListings(Date.now()); return; } return watchListings(); }, [ready, fixture]);
  const go = useCallback((s: string) => {
    const v = s.trim().toUpperCase();
    if (!TICKER.test(v)) return;
    setWs(w => {
      const top = topN(w.grid);
      if (!top) return { ...w, panes: w.panes.map(p => (w.linkSym || p.id === w.active ? { ...p, sym: v } : p)) };
      const bottom = w.panes.slice(top);
      const target = bottom.some(p => p.id === w.active) ? w.active : bottom.find(p => p.id === lastBottom.current)?.id ?? bottom[0]?.id;
      if (!target) return w;
      return { ...w, active: target, panes: w.panes.map((p, i) => (i >= top && (w.linkSym || p.id === target) ? { ...p, sym: v } : p)) };
    });
    setQuery(''); setSearchOpen(false); setDrawer(false); setTool('none');
  }, []);
  /* With the Trading Desk open a list click plans that ticker too, the chart behind following it (owner, 26 Dec 2026). */
  const pickFromList = useCallback((s: string) => { go(s); if (dash === 'desk') planSym(s); }, [go, dash, planSym]);

  const setGrid = (g: Grid) => setWs(w => toGrid(w, g));
  const setLink = (k: 'linkSym' | 'linkTf' | 'syncCross') => setWs(w => {
    const on = !w[k];
    const act = w.panes.find(p => p.id === w.active) ?? w.panes[0];
    // Linking makes every pane follow the active one at once.
    const market = topN(w.grid);   // linking never rewrites the locked top row
    const src = market && w.panes.findIndex(p => p.id === act.id) < market ? w.panes[market] ?? act : act;
    const panes = !on ? w.panes : k === 'linkSym' ? w.panes.map((p, i) => (i < market ? p : { ...p, sym: src.sym })) : k === 'linkTf' ? w.panes.map(p => ({ ...p, tf: act.tf })) : w.panes;
    return { ...w, [k]: on, panes };
  });

  // ---- saved layouts (/api/admin/chart/layouts; in memory only in fixture mode) ----
  useEffect(() => {
    if (menu !== 'layout' || saved !== null) return;
    if (fixture) { setSaved([]); return; }
    fetch('/api/admin/chart/layouts', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
      .then(j => setSaved(Array.isArray(j?.layouts) ? j.layouts : [])).catch(() => setSaved([]));
  }, [menu, saved, fixture]);
  const saveLayout = () => {
    const name = window.prompt('Save this layout as', '')?.trim().slice(0, 40);
    if (!name) return;
    const layout: SavedLayout = { name, grid: ws.grid, panes: ws.panes.map(p => ({ sym: p.sym, tf: p.tf, studies: p.studies ?? studies, toggles: p.toggles ?? toggles, ...(p.look ? { look: p.look } : {}) })), linkSymbol: ws.linkSym, linkTf: ws.linkTf, toggles, studies, chartType };
    if (fixture) { setSaved(l => [...(l ?? []).filter(x => x.name !== name), layout].slice(-30)); return; }
    fetch('/api/admin/chart/layouts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, layout }) })
      .then(r => r.json()).then(j => { if (Array.isArray(j?.layouts)) setSaved(j.layouts); else window.alert(j?.error ?? 'Could not save the layout'); })
      .catch(() => window.alert('Could not save the layout'));
  };
  const deleteLayout = (name: string) => {
    if (!window.confirm(`Delete the saved layout “${name}”?`)) return;
    if (fixture) { setSaved(l => (l ?? []).filter(x => x.name !== name)); return; }
    fetch(`/api/admin/chart/layouts?name=${encodeURIComponent(name)}`, { method: 'DELETE' })
      .then(r => r.json()).then(j => { if (Array.isArray(j?.layouts)) setSaved(j.layouts); }).catch(() => {});
  };
  const loadLayout = (l: SavedLayout) => {
    const grid = gridOf(l.grid) ?? '1';
    const specs = (l.panes ?? []).filter(p => TICKER.test(p.sym) && tfOf(p.tf)).map(p => ({ id: rid(), sym: p.sym, tf: tfOf(p.tf)!, ...cleanOwn({ studies: p.studies ?? l.studies, toggles: p.toggles ?? l.toggles, look: p.look }) }));
    if (!specs.length) return;
    const fit = fitPanes(specs, specs[0].id, grid);
    setWs(w => ({ ...w, grid, panes: fit.panes, active: fit.panes[0].id, linkSym: !!l.linkSymbol, linkTf: !!l.linkTf }));
    if (CHART_TYPES.some(x => x[0] === l.chartType)) setChartType(l.chartType);
    setTool('none'); setMenu(null);
  };

  // Keyboard: type a ticker anywhere; 1-6 timeframes; Esc cancels. Acts on the active pane.
  const piRef = useRef(pi);
  const hotLock = useRef(0);   // time of the last hotkey order (one per second)
  useEffect(() => { piRef.current = pi; }, [pi]);
  /* ⇧P / Protect: a stop on the whole position at the smart stop (owner, 2 Dec 2026). The server never
     swaps a tighter stop for it; nothing held → it only says where it would go. */
  const posRef = useRef<BusPos[]>([]);
  const ordRef = useRef<BusOrder[]>([]);
  useEffect(() => subscribeBroker(s => { posRef.current = s.positions; ordRef.current = s.orders; }), []);
  const protectRef = useRef<() => void>(() => {});
  protectRef.current = async () => {
    const p = piRef.current;
    if (isBreadthSym(sym)) { setFlash('ATHI is a breadth chart — nothing to protect'); return; }
    if (!p || p.sym !== sym || p.last == null || !p.smart) { setFlash(`${sym} chart still loading — not sent`); return; }
    /* Both mode: a Smart STP at each broker for what that account holds, each planned from its own average and its own working stop
       (owner, 10 Dec 2026: "the stops should be sent when shift P is pressed"). The panel's broker reads from the panel's copy. */
    const targets = hotTargets(), both = targets.length > 1, shown = getBroker();
    type Leg = { b: BrokerId; held: BusPos | undefined; orders: BusOrder[] };
    const legs: Leg[] = [], unread: BrokerId[] = [];
    // Both brokers are read at once (each retries a busy answer), so Webull's leg doesn't wait behind TradeStation's.
    const reads = await Promise.all(targets.map(b => {
      const mineHeld = b === shown ? posRef.current.find(x => x.symbol === sym) : undefined;
      return (mineHeld && b === shown) || fixture ? Promise.resolve(undefined) : readAccount<{ positions?: BusPos[]; orders?: BusOrder[] }>(b);
    }));
    for (const [i, b] of targets.entries()) {
      let held = b === shown ? posRef.current.find(x => x.symbol === sym) : undefined, orders = b === shown ? ordRef.current : [];
      const fresh = reads[i];
      if (fresh === null) { unread.push(b); continue; }   // couldn't read it (Webull busy): say so, never "no position"
      if (fresh) {   // just bought (the panel's copy is up to 15 s old), or the other broker
        held = (fresh.positions ?? []).find(x => x.symbol === sym);
        if (Array.isArray(fresh?.orders)) { orders = fresh.orders as BusOrder[]; if (b === shown) ordRef.current = orders; }
        if (piRef.current?.sym !== sym) { setFlash('Ticker changed — not sent'); return; }
      }
      legs.push({ b, held, orders });
    }
    const plans = legs.map(({ b, held, orders }) => {
      const qty = held?.qty ?? 0;
      const side = qty < 0 || (!qty && getSmartPrefs().side === 'short') ? 'short' as const : 'long' as const;
      /* A stop is already working: ⇧P moves it by candles — under the last 2, then the last 1, then the one forming — and never back (owner, 3 Dec 2026).
         The first stop of a trade goes by the kind of trade (owner, 5 Dec 2026, SMB video). Both in lib/chart/smartStop planSmartStop. */
      const { at: had, qty: stopQty } = workingStop(qty ? orders.filter(o => o.symbol === sym && o.side === (side === 'long' ? 'sell' : 'buy') && o.status !== 'pending_cancel') : [], side === 'long');
      return { b, name: BR[b], qty, had, stopQty, avg: held?.avg ?? null, plan: planSmartStop({ smart: p.smart!, side, last: p.last!, avg: held?.avg, had }) };
    });
    plans.splice(0, plans.length, ...sharesFirst(plans, p.last));   // shares off → this press only puts them right
    if (both) plans.splice(0, plans.length, ...matchStops(plans, p.last));   // one account without a stop takes the other's
    const tag = (b: BrokerId) => (both ? `${BR[b]}: ` : '');
    const go = plans.filter(x => x.qty && x.plan.ok);
    const notes = [...unread.map(b => `${BR[b]}: couldn't read the account (busy) — NOT sent, press ⇧P again`), ...plans.filter(x => !x.qty || !x.plan.ok).map(x => (!x.plan.ok
      ? `${tag(x.b)}${x.plan.already ? `${sym} ${x.plan.why}` : `No Smart STP for ${sym}: ${x.plan.why}`}`
      : `${tag(x.b)}No ${sym} position. A Smart STP would go at ${x.plan.where}`))];
    if (!go.length) { setFlash(notes.join('  ·  ')); return; }
    if (fixture) { setFlash(`Sample mode · stop ${sym} at ${go.map(x => `${tag(x.b)}${x.plan.ok ? x.plan.where : ''}`).join(' · ')} (not sent)`); return; }
    if (Date.now() - hotLock.current < 1000) { setFlash('Wait a second between hotkey orders'); return; }
    hotLock.current = Date.now();
    setFlash(`Smart STP ${sym}${both ? ' at both' : ''}…`);
    Promise.all(go.map(x => {
      if (!x.plan.ok) return Promise.resolve({ b: x.b, ok: false, message: '' } as HotRes);
      const { r, kind } = x.plan;
      return postHot(x.b, { symbol: sym, intent: 'sl', at: r.stop, price: p.last, smart: { side: r.side, names: kind ? [`${kind}: ${r.names.join(' + ')}`] : r.names, atrs: r.atrs, pct: r.pct, tf: p.tf, avg: x.avg, qty: x.qty } })
        .then(res => { if (res.ok && x.had != null && !/shares only/.test(res.message)) playStopMove(sym, true); return res; });
    }))
      .then(rs => setFlash([joinHot(rs), ...notes].filter(Boolean).join('  ·  ')))
      .finally(() => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); });
  };
  /* ⇧1 / ⇧2 / ⇧3 and the panel's P25 / P50 / P75: peel 25 / 50 / 75 % of the active ticker's position, then the stop again for the
     rest (owner, 19 Dec 2026: "we need to have the peels on the desktop with hot keys"). The server cancels the exits, sells the peel
     (rounded to 5 shares, whole shares under 20; lib/broker/peel) and puts the stop back at the same price; with no stop working it
     places the Smart STP worked out here. Both mode: each account peels what it holds. No confirm, like ⇧S. */
  const peelRef = useRef<(pct: number) => void>(() => {});
  useEffect(() => {
    peelRef.current = async (pct: number) => {
      const p = piRef.current;
      if (isBreadthSym(sym)) { setFlash('ATHI is a breadth chart — nothing to peel'); return; }
      if (!p || p.sym !== sym || p.last == null || !p.smart) { setFlash(`${sym} chart still loading — not sent`); return; }
      if (Date.now() - hotLock.current < 1000) { setFlash('Wait a second between hotkey orders'); return; }
      const targets = hotTargets(), both = targets.length > 1, shown = getBroker(), tag = (b: BrokerId) => (both ? `${BR[b]}: ` : '');
      const reads = await Promise.all(targets.map(b => (fixture || (b === shown && posRef.current.find(x => x.symbol === sym)) ? Promise.resolve(undefined) : readAccount<{ positions?: BusPos[]; orders?: BusOrder[] }>(b))));
      const legs: { b: BrokerId; qty: number; smartAt: number | null }[] = [], notes: string[] = [];
      for (const [i, b] of targets.entries()) {
        const fresh = reads[i];
        if (fresh === null) { notes.push(`${BR[b]}: couldn't read the account (busy) — NOT sent, press again`); continue; }
        const held = fresh ? (fresh.positions ?? []).find(x => x.symbol === sym) : b === shown ? posRef.current.find(x => x.symbol === sym) : undefined;
        const orders = fresh && Array.isArray(fresh.orders) ? fresh.orders as BusOrder[] : b === shown ? ordRef.current : [];
        const qty = fixture ? 150 : held?.qty ?? 0;
        if (!qty) { notes.push(`${tag(b)}No ${sym} position`); continue; }
        const side = qty < 0 ? 'short' as const : 'long' as const;
        const had = orders.find(o => o.symbol === sym && o.side === (side === 'long' ? 'sell' : 'buy') && (o.type === 'stop' || o.type === 'stop_limit') && o.status !== 'pending_cancel')?.stop ?? null;
        const plan = had == null ? planSmartStop({ smart: p.smart, side, last: p.last, avg: held?.avg, had: null }) : null;
        legs.push({ b, qty, smartAt: plan && plan.ok ? plan.r.stop : null });
      }
      if (piRef.current?.sym !== sym) { setFlash('Ticker changed — not sent'); return; }
      if (!legs.length) { setFlash(notes.join('  ·  ')); return; }
      if (fixture) { setFlash(`Sample mode · P${pct} ${legs.map(x => `${tag(x.b)}${peelQty(x.qty, pct)} of ${Math.abs(x.qty)}`).join(' · ')} ${sym} (not sent)`); return; }
      hotLock.current = Date.now();
      setFlash(`P${pct} ${sym}${both ? ' at both' : ''}…`);
      Promise.all(legs.map(x => postHot(x.b, { symbol: sym, intent: 'peel', pct, price: piRef.current?.last ?? p.last, smartAt: x.smartAt })))
        .then(rs => setFlash([joinHot(rs), ...notes].filter(Boolean).join('  ·  ')))
        .finally(() => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); });
    };
  });
  useEffect(() => { const on = (e: Event) => { const v = Number((e as CustomEvent).detail); if ([25, 50, 75].includes(v)) peelRef.current(v); }; window.addEventListener('ctt-peel', on); return () => window.removeEventListener('ctt-peel', on); }, []);
  useEffect(() => (fixture ? undefined : watchForKill()), [fixture]);
  /* ⇧T: the stop trails under the last two candles of this chart, candle by candle (lib/chart/trail, trailer); ⇧T again is off. */
  useEffect(() => { if (!fixture) runTrailer(setFlash); }, [fixture]);
  const trailRef = useRef<() => void>(() => {});
  trailRef.current = async () => {
    const min = TF_MIN[tf], targets = hotTargets(), both = targets.length > 1, who = (b: BrokerId) => (both ? ` (${BR[b]})` : '');
    // ⇧T again is off — at every broker this tab trades (Both mode: both).
    const on = targets.filter(b => getTrails()[trailKey(sym, b)]);
    if (on.length) { on.forEach(b => stopTrail(trailKey(sym, b))); setFlash(`Trailing ${sym}${on.length < 2 ? who(on[0]) : ''} is off — the stop stays where it is`); return; }
    if (isBreadthSym(sym) || !min) { setFlash(min ? 'Nothing to trail here' : 'Trailing needs a minute chart (1m to 65m)'); return; }
    if (fixture) { setFlash(`Sample mode · trailing ${sym} (not sent)`); return; }
    if (!trailerLeads()) { setFlash('Another TapeDeck tab runs the trailing stops — press ⇧T there'); return; }
    const notes: string[] = [];
    for (const b of targets) {
      const fresh = await readAccount<{ account?: unknown; env?: string; positions?: BusPos[] }>(b);
      const held = (fresh?.positions ?? []).find(x => x.symbol === sym);
      if (!fresh?.account) { notes.push(`Could not read the broker${who(b)} — trailing is not on`); continue; }
      if (!held?.qty) { notes.push(`No ${sym} position${who(b)} to trail`); continue; }
      startTrail({ s: sym, tf, min, side: held.qty < 0 ? 'short' : 'long', env: fresh.env ?? '', since: Date.now(), b });
      notes.push(`Trailing ${sym}${who(b)}: under the last 2 candles of the ${tf} chart${inHours() ? '' : ' · starts at 9:30'}`);
    }
    setFlash(notes.join('  ·  '));
  };
  useEffect(() => { const f = () => protectRef.current(); window.addEventListener('ctt-smart-stop', f); return () => window.removeEventListener('ctt-smart-stop', f); }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      /* The Trade panel's number boxes and dropdowns (data-hotkeys="pass") let the trading hotkeys through — focus
         stayed in "Hotkey shares" after typing, so ⇧L / ⇧B did nothing (owner, 1 Dec 2026). Those boxes take digits only. */
      const pass = (e.target as HTMLElement)?.dataset?.hotkeys === 'pass' && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (/^[bsflxqptBSFLXQPT]$/.test(e.key) || /^Digit[123]$/.test(e.code) || e.code === 'BracketLeft' || e.code === 'BracketRight');
      // ⌘ + arrows reach the chart from the Trade panel's boxes too.
      const chartKey = (e.metaKey || e.ctrlKey) && e.key.startsWith('Arrow') && (e.target as HTMLElement)?.dataset?.hotkeys === 'pass';
      // Ctrl-1 / Ctrl-2 (broker) work from any box: Ctrl + a digit types nothing, and focus often stays in a box after a click.
      const brokerKey = e.ctrlKey && !e.shiftKey && !e.metaKey && !e.altKey && (e.code === 'Digit1' || e.code === 'Digit2' || e.code === 'Digit3');
      if ((tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') && !pass && !chartKey && !brokerKey) return;
      /* ⇧Q share entry: digits, ⌫, ⏎ and Esc type into it. A trading hotkey (⇧B ⇧S ⇧F ⇧L ⇧X ⇧P ⇧T ⇧[ ⇧]) is never swallowed
         (owner, 16 Dec 2026: the open entry blocked buying and stops — "that cant happen"): it saves what was typed, closes the
         entry and goes through at once. */
      if (qtyTypeRef.current != null && !brokerKey && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (/^[bsflxptBSFLXPT]$/.test(e.key) || /^Digit[123]$/.test(e.code) || e.code === 'BracketLeft' || e.code === 'BracketRight')) {
        const v = qtyTypeRef.current, b = qtyForRef.current;
        if (v) { setQty(symRef.current, v, b); window.dispatchEvent(new CustomEvent('ctt-broker-refresh', { detail: 'prefs' })); }
        qtyTypeRef.current = null; setQtyType(null);
      }
      if (qtyTypeRef.current != null && !brokerKey) {
        e.preventDefault();
        if (/^[0-9]$/.test(e.key)) setQtyType(v => ((v ?? '') + e.key).replace(/^0+/, '').slice(0, 6));
        else if (e.key === 'Backspace') setQtyType(v => (v ?? '').slice(0, -1));
        else if (e.key === 'Escape') setQtyType(null);
        else if (e.key === 'Enter') {
          const v = qtyTypeRef.current, b = qtyForRef.current, next = getBoth() && b === 'ts';
          setQtyType(next ? '' : null);
          if (next) setQtyFor('wb');
          if (v) {
            setQty(symRef.current, v, b);
            window.dispatchEvent(new CustomEvent('ctt-broker-refresh', { detail: 'prefs' }));   // not an order: TradePanel skips its quick looks
            setFlash(`This window’s ${b === 'wb' ? 'Webull' : 'TradeStation'} hotkey shares: ${Number(v).toLocaleString()}`);
          }
        }
        return;
      }
      if (brokerKey) return;   // handled first, in the capture listener below
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && /^[qQ]$/.test(e.key) && !tfTypeRef.current) {
        e.preventDefault();
        setQtyFor(getBoth() ? 'ts' : getBroker());
        (document.activeElement as HTMLElement | null)?.blur?.();
        setQtyType('');
        return;
      }
      const h = activeHandle();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) h?.redo(); else h?.undo(); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); h?.redo(); return; }
      // TradingView's zoom: ⌘↑ in, ⌘↓ out (Ctrl elsewhere).
      if ((e.metaKey || e.ctrlKey) && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); h?.zoom(e.key === 'ArrowUp' ? 1 : -1); return; }
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); tabNav.current(e.key === 'ArrowUp' ? 1 : -1); return; }
      // ⌘← / ⌘→ move the chart (owner, 1 Dec 2026: flipped — ⌘← moves it left, toward the latest bars).
      // Plain ← / → move it too (owner, 3 Dec 2026); plain ↑ / ↓ stay the next ticker.
      if (!e.altKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); h?.pan(e.key === 'ArrowLeft' ? 1 : -1); return; }
      /* TradingView's chart hotkeys (owner, 30 Nov 2026). ⌥ = Option on a Mac / Alt elsewhere; read
         from e.code because Option turns e.key into symbols (⌥T → †). */
      if (e.altKey && !e.metaKey && !e.ctrlKey) {
        const k = e.code.replace(/^Key/, '');
        const draw: Record<string, [Tool, string]> = { T: ['trend', 'Trend line'], H: ['h', 'Horizontal line'], V: ['v', 'Vertical line'], F: ['fib', 'Fib retracement'] };
        if (draw[k]) { e.preventDefault(); setTool(draw[k][0]); setFlash(`${draw[k][1]} — click the chart`); return; }
        if (k === 'A') { e.preventDefault(); setTool('alert'); setFlash('Alert — click a price'); return; }
        if (k === 'W') {
          e.preventDefault();
          const t = wsRef.current.panes.find(p => p.id === wsRef.current.active)?.sym;
          if (t) { setFlash(favRef.current.includes(t) ? `${t} removed from Favorites` : `${t} added to Favorites`); toggleFav(t); }
          return;
        }
        // ⌥R resets EVERY pane to the default view, so side-by-side panes match again (owner, 1 Dec 2026).
        if (k === 'R') { e.preventDefault(); handles.current.forEach(x => x.resetView()); setAutoScale(true); setFlash('Charts reset'); return; }
        if (k === 'L') { e.preventDefault(); setScaleMode(m => (m === 'log' ? 'normal' : 'log')); return; }
        if (k === 'P') { e.preventDefault(); setScaleMode(m => (m === 'pct' ? 'normal' : 'pct')); return; }
        if (k === 'I') { e.preventDefault(); const on = h?.toggleInvert(); setFlash(on ? 'Scale inverted' : 'Scale normal'); return; }
        if (k === 'S') { e.preventDefault(); h?.screenshot(); setFlash('Screenshot saved'); return; }
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // ⇧B buy at the ask · ⇧S sell at the bid · ⇧F flatten (owner, 1 Dec 2026), the active chart's ticker. Since
      // 1 Dec 2026 they go to the Alpaca PAPER account (api/admin/broker/hotkey; TradeStation was never set up), for
      // the "hotkey shares" set in the Trade panel. Checked before the type-a-ticker shortcut, so Shift + those
      // letters never opens search.
      // ⇧X: stop order — the next click on the chart sets the stop price (owner, 1 Dec 2026; placeStop below).
      if (e.shiftKey && /^[xX]$/.test(e.key) && !tfTypeRef.current) {
        e.preventDefault();
        if (isBreadthSym(sym)) { setFlash('ATHI is a breadth chart — nothing to trade'); return; }
        setTool('stop'); setFlash('Stop order — click the stop price');
        return;
      }
      // ⇧L: limit mode on / off — ⇧B / ⇧S then send limits at the last price instead of market (owner, 1 Dec 2026).
      if (e.shiftKey && /^[lL]$/.test(e.key) && !tfTypeRef.current) {
        e.preventDefault();
        const on = localStorage.getItem('ctt_trade_limit') !== '1';
        localStorage.setItem('ctt_trade_limit', on ? '1' : '0');
        window.dispatchEvent(new CustomEvent('ctt-broker-refresh', { detail: 'prefs' }));
        setFlash(on ? 'Limit mode ON — ⇧B buys up to last + 0.2%, ⇧S sells down to last − 0.05%' : 'Limit mode OFF — ⇧B / ⇧S send market orders');
        return;
      }
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && /^[pP]$/.test(e.key) && !tfTypeRef.current) { e.preventDefault(); if (!e.repeat) protectRef.current(); return; }
      // ⇧1 / ⇧2 / ⇧3: peel 25 / 50 / 75 % (read from e.code: Shift turns the digits into ! @ #).
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && /^(Digit|Numpad)[123]$/.test(e.code) && !tfTypeRef.current) { e.preventDefault(); if (!e.repeat) peelRef.current([25, 50, 75][Number(e.code.slice(-1)) - 1]); return; }
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && /^[tT]$/.test(e.key) && !tfTypeRef.current) { e.preventDefault(); if (!e.repeat) trailRef.current(); return; }
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && /^[vV]$/.test(e.key) && !tfTypeRef.current) { e.preventDefault(); if (!e.repeat) window.dispatchEvent(new Event('ctt-vp-toggle')); return; }
      // ⇧] folds the top row, ⇧[ both side columns (owner, 4 Dec 2026).
      if (e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && e.code === 'BracketLeft' && !tfTypeRef.current) { e.preventDefault(); if (!e.repeat) toggleSidesRef.current(); return; }
      if (e.shiftKey && /^[bsfBSF]$/.test(e.key) && !tfTypeRef.current) {
        e.preventDefault();
        const c = e.key.toUpperCase();
        if (isBreadthSym(sym)) { setFlash('ATHI is a breadth chart — nothing to trade'); return; }
        const intent = c === 'B' ? 'buy' : c === 'S' ? 'sell' : 'flatten';
        if (fixture) { setFlash(`Sample mode · ${intent} ${sym} (not sent)`); return; }
        /* Guards (2 Dec 2026: a SOXL buy went in far above the chart's price, and a BE order alongside): a held key's
           auto-repeat never sends, one order per second at most, and the price must be the active pane's own for this
           ticker. The server also holds it against Alpaca's last trade. */
        if (e.repeat) return;
        if (Date.now() - hotLock.current < 1000) { setFlash('Wait a second between hotkey orders'); return; }
        const pinfo = piRef.current;
        const okPrice = !!pinfo && pinfo.sym === sym && pinfo.last != null;
        if (!okPrice && intent !== 'flatten') { setFlash(`${sym} chart still loading — not sent`); return; }   // flatten never waits on the chart
        hotLock.current = Date.now();
        const limit = localStorage.getItem('ctt_trade_limit') === '1';
        /* Both mode: each broker with its own ⇧Q shares, at the same moment; a broker with no shares set is skipped (owner, 10 Dec
           2026: "excute orders at the same time for both account if the QTY is set"). Flatten closes whatever each one holds. */
        const both = getBoth(), legs = hotTargets().map(b => ({ b, qty: Number(getQty(symRef.current, b)) || 0 })).filter(x => !both || intent === 'flatten' || x.qty > 0);
        if (!legs.length) { setFlash('Set the shares first (⇧Q on each broker)'); return; }
        const skipped = both && legs.length < 2 ? `  ·  ${BR[legs[0].b === 'ts' ? 'wb' : 'ts']}: skipped, no shares set` : '';
        setFlash(`${intent === 'flatten' ? 'Flattening' : intent === 'buy' ? 'Buying' : 'Selling'} ${sym}${both ? ' at both' : ''}…`);
        Promise.all(legs.map(x => postHot(x.b, { symbol: sym, intent, qty: x.qty, limit, price: okPrice ? pinfo!.last : null })))
          .then(rs => setFlash(joinHot(rs) + skipped))
          .finally(() => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); });
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && piRef.current?.selected) { e.preventDefault(); h?.deleteSelected(); return; }
      if (e.key === 'Escape') { setTfType(''); setTool('none'); piRef.current?.selectDrawing(null); setMenu(null); setLayersOpen(false); setSearchOpen(false); setDrawer(false); return; }
      if (drawer) return;
      if (e.key === '/') { e.preventDefault(); setLayersOpen(true); return; }
      /* Typing a number starts an interval, like TradingView: 65 ⏎ → 65m, 1D ⏎ / D after a number → daily. */
      if (/^[0-9]$/.test(e.key) || (tfTypeRef.current && /^[dDwWmM]$/.test(e.key))) { e.preventDefault(); setTfType(v => (v + e.key).toUpperCase().slice(0, 4)); return; }
      if (tfTypeRef.current && e.key === 'Backspace') { e.preventDefault(); setTfType(v => v.slice(0, -1)); return; }
      if (tfTypeRef.current && e.key === 'Enter') {
        e.preventDefault();
        const v = tfTypeRef.current, n = parseInt(v, 10);
        const pick: Tf | null = /D$/.test(v) ? (n === 1 || !n ? 'D' : null) : /W$/.test(v) ? (n === 1 || !n ? 'W' : null) : (TFS.includes(`${n}m` as Tf) ? (`${n}m` as Tf) : null);
        if (pick) setTimeframe(pick); else setFlash(`No ${v} chart — 1m 3m 5m 15m 45m 65m D W`);
        setTfType('');
        return;
      }
      if (/^[a-zA-Z]$/.test(e.key)) { setQuery(e.key.toUpperCase()); setSel(-1); setSearchOpen(true); setTimeout(() => searchRef.current?.focus(), 0); e.preventDefault(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer, activeHandle, setTimeframe, toggleFav, sym]);

  const ctx = rpi?.ctx ?? null, stage = rpi?.stage ?? null, lastReg = rpi?.lastReg, lastRmv = rpi?.lastRmv, lastRme = rpi?.lastRme, today = rpi?.today;   // the right column's chart
  const [ticketHost, setTicketHost] = useState<HTMLDivElement | null>(null);   // the pinned bottom of the right column: the Trade panel
  /* The pinned Trade panel's height: drag the strip above it (owner, 2 Dec 2026: "make this slidable"). null = as tall as it
     needs. It never gets shorter than the ticket; the account part above the ticket scrolls instead. */
  const [tradeH, setTradeH] = useState<number | null>(() => { if (typeof window === 'undefined') return null; try { return Number(localStorage.getItem('ctt_trade_h')) || null; } catch { return null; } });
  const keepTradeH = (h: number | null) => { setTradeH(h); try { if (h == null) localStorage.removeItem('ctt_trade_h'); else localStorage.setItem('ctt_trade_h', String(Math.round(h))); } catch { /* storage off */ } };
  const dragTrade = (e: React.PointerEvent<HTMLDivElement>) => {
    const host = ticketHost, col = host?.parentElement;
    if (!host || !col) return;
    e.preventDefault();
    const el = e.currentTarget, bottom = host.getBoundingClientRect().bottom, max = col.getBoundingClientRect().height * 0.85;
    const min = Math.min(max, (host.querySelector<HTMLElement>('[data-ticket]')?.offsetHeight ?? 320) - Math.max(0, (host.querySelector<HTMLElement>('[data-orders]')?.offsetHeight ?? 40) - 40) + 60);   // the orders box may have grown
    el.setPointerCapture(e.pointerId);
    const at = (ev: PointerEvent) => Math.max(min, Math.min(max, bottom - ev.clientY + 8));
    const move = (ev: PointerEvent) => setTradeH(at(ev));
    const up = (ev: PointerEvent) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); keepTradeH(at(ev)); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  /* Not dragged to a height (tradeH null): the panel never gets shorter in this session (owner, 14 Dec 2026: "this window slides when
     flipping, should stay the same"). A Ctrl-1/2/3 flip changes what it holds for a moment (Loading, the TS+WB note, fewer rows) and
     the column above jumped with it; it keeps the tallest height it has had, up to 85% of the column. */
  const [tradeMin, setTradeMin] = useState(0);
  useEffect(() => {
    const host = ticketHost;
    if (!host || tradeH != null || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const cap = (host.parentElement?.getBoundingClientRect().height ?? window.innerHeight) * 0.85, h = Math.round(Math.min(cap, host.scrollHeight));
      setTradeMin(m => (h > m + 1 ? h : m));
    });
    ro.observe(host);
    for (const c of Array.from(host.children)) ro.observe(c);
    return () => ro.disconnect();
  }, [ticketHost, tradeH]);
  const drawings = pi?.drawings ?? [];
  const bz = rpi?.bdrdCluster?.some(r => r.role !== 'off') ? bdrdZones(rpi.bdrdCluster, rpi.bdrdBase ?? [], rpi.tf, rpi.last, rpi.today?.atr ?? null) : null;
  const bLevels = pi?.bLevels ?? [];
  const meta = pi?.meta ?? null;
  const chg = pi?.chg ?? null;
  const up = chg == null || chg >= 0;
  /* Tickers and company names as you type (owner, 15 Dec 2026), from api/admin/chart/search after a 150 ms pause; the typed text
     stays first so Enter goes where it always did. Names seen are kept, so recent tickers show theirs too. */
  const [found, setFound] = useState<{ q: string; list: string[] }>({ q: '', list: [] });
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const q = query.trim();
    if (!searchOpen || !q || fixture) return;
    let on = true;
    const t = setTimeout(() => {
      fetch(`/api/admin/chart/search?q=${encodeURIComponent(q)}`).then(r => (r.ok ? r.json() : null)).then((j: { results?: { s: string; name: string | null }[] } | null) => {
        if (!on || !j?.results) return;
        setFound({ q, list: j.results.map(x => x.s) });
        setNames(prev => { const next = { ...prev }; for (const x of j.results!) if (x.name) next[x.s] = x.name; return next; });
      }).catch(() => {});
    }, 150);
    return () => { on = false; clearTimeout(t); };
  }, [query, searchOpen, fixture]);
  const hits = query && found.q === query.trim() ? found.list : [];
  // A company name typed (no ticker starts with it): the list is the companies, and Enter takes the first.
  const nameOnly = hits.length > 0 && !hits.some(h => h.startsWith(query.trim()));
  const matches = (nameOnly ? hits : query ? [query, ...recent.filter(r => r.startsWith(query) && r !== query), ...hits].filter((x, i, a) => a.indexOf(x) === i) : recent).slice(0, 10);
  const sel = selRaw < matches.length ? selRaw : -1;
  const shown = narrow ? [activePane] : ws.panes;
  const multi = shown.length > 1;
  const grid: Grid = narrow ? '1' : ws.grid;
  /* Row split for the two-row layouts, per layout, remembered in this browser (owner, 30 Nov 2026). */
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [splits, setSplits] = useState<Record<string, number>>({});
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem(ROW_SPLIT_KEY) || '{}'); if (v && typeof v === 'object') setSplits(v); } catch { /* none saved */ } }, []);
  const rowSplit = typeof splits[splitKey(grid)] === 'number' ? splits[splitKey(grid)] : typeof splits['2+3'] === 'number' && topN(grid) === 2 ? splits['2+3'] : DEFAULT_SPLIT[splitKey(grid)] ?? 0.5;
  const rowSplitRef = useRef(rowSplit);
  rowSplitRef.current = rowSplit;
  const setRowSplitFor = useCallback((g: Grid, f: number, save = true) => {
    rowSplitRef.current = f;
    setSplits(prev => {
      const next = { ...prev, [splitKey(g)]: f };
      if (save) { try { localStorage.setItem(ROW_SPLIT_KEY, JSON.stringify(next)); } catch { /* storage off */ } }
      return next;
    });
  }, []);

  const [barH, setBarH] = useState(42);
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('[data-chart-bar]');
    if (!el) return;
    const ro = new ResizeObserver(() => setBarH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [narrow, dash, grid, ready]);

  /* The chart toolbar (ticker, price, timeframes, chart type, indicators, tabs) sits between the ATHI row and the charts
     (owner, 2 Dec 2026). On phones it stays in the header. */
  const barUp = narrow;
  const barBetween = !barUp && topN(grid) > 0;
  /* No longer folds (owner, 14 Dec 2026: "it needs to stay at all times"): the ▴ button and ⇧] are gone, and a fold saved in this
     browser is ignored. */
  const folded = false;
  /* Favorite drawing tools (owner, 4 Dec 2026: "make a favorites bar here", like TradingView's): ☆ on a rail tool stars it, and the
     starred ones sit on the toolbar by ▴ as one-click buttons. Remembered in this browser; Trend, Horizontal and Rectangle to start. */
  const [favTools, setFavTools] = useState<Tool[]>(['trend', 'h', 'rect']);
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem('ctt_chart_fav_tools') || 'null'); if (Array.isArray(v)) setFavTools(v.filter((x: Tool) => TOOLS.flat().some(t => t.id === x))); } catch { /* none */ } }, []);
  const toggleFavTool = (id: Tool) => setFavTools(f => { const next = f.includes(id) ? f.filter(x => x !== id) : [...f, id]; try { localStorage.setItem('ctt_chart_fav_tools', JSON.stringify(next)); } catch { /* storage off */ } return next; });
  const favToolList = TOOLS.flat().filter(t => favTools.includes(t.id));
  /* ⇧V: Volume Profile on / off on the active chart (owner, 13 Dec 2026). Off hides it, so its settings are kept. The key
     handler sends 'ctt-vp-toggle' so this always sees the current chart. */
  useEffect(() => {
    const f = () => {
      if (isBreadthSym(indPane.sym)) return;
      const have = indStudies.find(x => x.id === 'vp'), def = studyById('vp');
      if (have) {
        setPaneStudies(indPane.id, st => st.map(x => (x.uid === have.uid ? { ...x, hidden: !x.hidden } : x)));
        setFlash(have.hidden ? 'Volume Profile on' : 'Volume Profile off');
      } else if (def) { setPaneStudies(indPane.id, st => [...st, newInst(def, st)]); setFlash('Volume Profile on'); }
    };
    window.addEventListener('ctt-vp-toggle', f);
    return () => window.removeEventListener('ctt-vp-toggle', f);
  });
  const tickerBox = (
    <>
        {/* Ticker, search, star and price sit tight together in one box of fixed width (owner, 2 Dec 2026: "tightened up"),
            so a longer ticker or price still never shifts the timeframes, tools or market strip (1 Dec: "static"). */}
        <div className="w-[288px] shrink-0 flex items-center gap-1.5">
        <div className="relative flex items-center shrink-0">
          <button onClick={() => { setSearchOpen(true); setQuery(''); setSel(-1); setTimeout(() => searchRef.current?.focus(), 0); }}
            className="group flex items-baseline gap-1.5 rounded-lg px-1 py-1 hover:bg-[var(--raise)] transition-colors">
            <span className="text-[19px] font-semibold tracking-[-0.01em] whitespace-nowrap">{sym}</span>
            <span className="text-[var(--faint)] group-hover:text-[var(--muted)]"><IconSearch /></span>
          </button>
          <button onClick={() => toggleFav(sym)} title={favorites.includes(sym) ? `Remove ${sym} from Favorites  ·  ⌥W` : `Add ${sym} to Favorites  ·  ⌥W`}
            aria-pressed={favorites.includes(sym)}
            className={`px-1 text-[15px] leading-none ${favorites.includes(sym) ? 'text-[var(--warn)]' : 'text-[var(--faint)] hover:text-[var(--muted)]'}`}>
            {favorites.includes(sym) ? '★' : '☆'}
          </button>
          <button onClick={() => setFlagOpen(v => !v)} aria-expanded={flagOpen} title="Coloured lists" aria-label={`Coloured lists for ${sym}`} className="grid h-6 w-5 shrink-0 place-items-center text-[var(--faint)] hover:text-[var(--muted)]">
            {flags[sym] ? <FlagIcon f={flags[sym]} size={11} /> : <svg width="11" height="11" viewBox="-0.5 -0.5 11 11" fill="none" stroke="currentColor" aria-hidden="true"><path d="M0 0h10L7 5l3 5H0z" /></svg>}
          </button>
          {flagOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setFlagOpen(false)} />
              <div className="absolute left-0 top-[calc(100%+6px)] z-50"><FlagMenu sym={sym} favorites={favorites} flags={flags} toggleFav={toggleFav} setFlag={setFlag} onClose={() => setFlagOpen(false)} /></div>
            </>
          )}
          {searchOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setSearchOpen(false)} />
              <div className="absolute left-0 top-[calc(100%+6px)] z-50 w-[340px] rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] overflow-hidden">
                <form onSubmit={e => { e.preventDefault(); go(sel >= 0 ? matches[sel] : nameOnly ? hits[0] : query || matches[0] || ''); }} className="flex items-center gap-2 px-3 border-b border-[var(--line)]">
                  <span className="text-[var(--faint)]"><IconSearch /></span>
                  <input ref={searchRef} value={query} onChange={e => { setQuery(e.target.value.toUpperCase()); setSel(-1); }} placeholder="Ticker or company"
                    onKeyDown={e => {
                      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSearchOpen(false); }
                      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                        e.preventDefault(); e.stopPropagation();
                        setSel(Math.max(-1, Math.min(matches.length - 1, sel + (e.key === 'ArrowDown' ? 1 : -1))));
                      }
                    }}
                    autoCapitalize="characters" autoCorrect="off" spellCheck={false}
                    className="flex-1 bg-transparent py-3 text-[14px] font-semibold tracking-wide outline-none placeholder:text-[var(--faint)] placeholder:font-normal" />
                  <kbd className="text-[10px] text-[var(--faint)]">↵</kbd>
                </form>
                <div className="py-1.5">
                  <div className="px-3 pt-1 pb-1 text-[10px] uppercase tracking-[0.14em] text-[var(--faint)]">{query ? 'Go to' : 'Recent'}</div>
                  {matches.length === 0 && <div className="px-3 py-2 text-[12px] text-[var(--muted)]">Type a ticker and press Enter.</div>}
                  {matches.map((m, i) => (
                    <button key={m} onClick={() => go(m)} onMouseEnter={() => setSel(i)} className={`w-full text-left px-3 py-1.5 text-[13px] font-medium flex items-center gap-2.5 ${i === sel ? 'bg-[var(--raise)]' : ''}`}>
                      <span className="w-[54px] shrink-0">{m}</span>
                      <span className="min-w-0 flex-1 truncate text-[11px] font-normal text-[var(--muted)]">{names[m] ?? ''}</span>
                      {m === sym && <span className="shrink-0 text-[10px] text-[var(--faint)]">showing</span>}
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
        <div className="min-w-0 flex items-baseline gap-1.5 tabular-nums overflow-hidden whitespace-nowrap">
          <span className="text-[17px] font-medium">{fmt(pi?.last)}</span>
          {chg != null && (
            <span className="text-[12px] font-semibold px-1.5 py-0.5 rounded-md" style={{ color: up ? 'var(--up)' : 'var(--down)', background: up ? 'color-mix(in srgb, var(--up) 12%, transparent)' : 'color-mix(in srgb, var(--down) 12%, transparent)' }}>
              {chg >= 0 ? '+' : ''}{chg.toFixed(2)}%
            </span>
          )}
        </div>

        </div>
    </>
  );
  const toolbarRest = (
    <>
        {/* Timeframes */}
        <div className="shrink-0 flex items-center rounded-lg bg-[var(--raise)] p-0.5">
          {TFS.map((t, i) => (
            <button key={t} onClick={() => setTimeframe(t)} title={`${t}  ·  key ${i + 1}`}
              className={`px-2.5 h-7 rounded-md text-[12px] font-medium tabular-nums transition-colors ${tf === t ? 'bg-[var(--panel)] text-[var(--text)] shadow-[0_1px_2px_rgba(0,0,0,0.25)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>{t}</button>
          ))}
        </div>

        {/* Chart type, compare, layout, indicators */}
        <div className="relative shrink-0 flex items-center gap-0.5">
          <HeadBtn active={menu === 'type'} onClick={() => setMenu(m => (m === 'type' ? null : 'type'))} label={`Chart type: ${CHART_TYPES.find(x => x[0] === chartType)?.[1]}`}><IconCandles /></HeadBtn>
          <HeadBtn active={menu === 'compare' || compares.length > 0} onClick={() => setMenu(m => (m === 'compare' ? null : 'compare'))} label="Compare tickers"><IconCompare /></HeadBtn>
          <HeadBtn active={menu === 'layout' || ws.grid !== '1'} onClick={() => setMenu(m => (m === 'layout' ? null : 'layout'))} label="Chart layout"><IconLayout /></HeadBtn>
          {menu && menu !== 'alerts' && menu !== 'help' && <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />}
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
              <form onSubmit={e => { e.preventDefault(); const v = compareInput.trim().toUpperCase(); if (TICKER.test(v) && v !== sym && !compares.includes(v) && compares.length < 4) setCompares(c => [...c, v]); setCompareInput(''); }}>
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
          {menu === 'layout' && (
            <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[272px] rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)] p-3 text-[12px]">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Layout</div>
              {/* Two rows (owner, 1 Dec 2026): charts side by side 1-4 (and two stacked), then the
                  market-on-top layouts 2+1 … 2+4. */}
              {([['Charts under the ATHI row', ['1+1', '1+2', '1+3', '1+4']]] as [string, Grid[]][]).map(([head, gs]) => (
                <div key={head} className="mb-2 last:mb-0">
                  <div className="mb-1 text-[10px] text-[var(--faint)]">{head}</div>
                  <div className="grid grid-cols-5 gap-1">
                    {gs.map(g => (
                      <button key={g} onClick={() => setGrid(g)} title={GRID_LABEL[g]} aria-label={GRID_LABEL[g]} aria-pressed={ws.grid === g}
                        className={`h-8 grid place-items-center rounded-lg ${ws.grid === g ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
                        <svg viewBox="0 0 20 14" className="w-5 h-[14px]" fill="none" stroke="currentColor" strokeWidth={1.1}>
                          {GRID_ICON[g].map(([x, y, w, h], i) => <rect key={i} x={x} y={y} width={w} height={h} rx={1} />)}
                        </svg>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <div className="mt-3 space-y-0.5">
                {([['linkSym', 'Link symbol'], ['linkTf', 'Link timeframe'], ['syncCross', 'Sync crosshair']] as const).map(([k, label]) => (
                  <button key={k} onClick={() => setLink(k)} className="w-full flex items-center justify-between px-1 py-1.5 rounded-lg hover:bg-[var(--raise)]">
                    <span>{label}</span><Switch on={ws[k]} />
                  </button>
                ))}
              </div>
              <div className="mt-3 pt-3 border-t border-[var(--line)]">
                <div className="mb-1.5 flex items-center">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Saved layouts</span>
                  <button onClick={saveLayout} className="ml-auto text-[var(--accent)] hover:brightness-110">Save layout as…</button>
                </div>
                {saved === null ? <p className="text-[var(--muted)]">Loading…</p>
                  : saved.length === 0 ? <p className="text-[var(--muted)]">None saved yet.</p>
                  : saved.map(l => (
                    <div key={l.name} className="group flex items-center gap-2 rounded-lg hover:bg-[var(--raise)]">
                      <button onClick={() => loadLayout(l)} className="flex-1 min-w-0 flex items-center gap-2 px-1 py-1.5 text-left">
                        <svg viewBox="0 0 20 14" className="w-4 h-3 shrink-0 text-[var(--faint)]" fill="none" stroke="currentColor" strokeWidth={1.2}>
                          {GRID_ICON[gridOf(l.grid) ?? '1'].map(([x, y, w, h], i) => <rect key={i} x={x} y={y} width={w} height={h} rx={1} />)}
                        </svg>
                        <span className="truncate">{l.name}</span>
                        <span className="ml-auto shrink-0 text-[11px] text-[var(--faint)]">{l.panes.map(p => p.tf).join(' · ')}</span>
                      </button>
                      <button onClick={() => deleteLayout(l.name)} aria-label={`Delete ${l.name}`} title="Delete"
                        className="w-6 h-6 shrink-0 grid place-items-center rounded-md text-[var(--faint)] opacity-60 group-hover:opacity-100 hover:text-[var(--down)]"><IconX /></button>
                    </div>
                  ))}
              </div>
            </div>
          )}
          <span className="w-px h-5 bg-[var(--line)] mx-1" />
          <button onClick={() => setLayersOpen(true)} title="Indicators" className={`flex items-center gap-1.5 h-8 px-2.5 rounded-lg text-[12px] font-medium transition-colors ${layersOpen ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}><IconLayers /> Indicators</button>
        </div>

        {/* Chart tabs */}
        {/* In the bar between the charts the whole row sits centred (owner, 9 Dec 2026), so the tabs take only their own width there. */}
        <div className={`${barUp ? 'flex-1 basis-[230px]' : 'shrink basis-auto'} flex items-center gap-1 min-w-0 overflow-hidden ml-1 pl-2 border-l border-[var(--line)]`}>
          {/* Charts first, News and the Trading Desk at the right (owner, 26 Dec 2026). Short of room, the charts scroll and those two stay. */}
          <div ref={tabsRow} className="relative flex min-w-[108px] items-center gap-1 overflow-x-auto [scrollbar-width:none]">
          {tabs.map(t => (
            <div key={t.id} data-tab={t.id} onDoubleClick={() => renameTab(t.id)} title="Double-click to rename"
              className={`group min-w-[108px] max-w-[220px] shrink-0 flex items-center h-8 rounded-lg text-[12px] font-medium transition-colors ${t.id === tabId && !dash ? 'bg-[var(--raise)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
              {/* At least 108 px, wider to fit the name beside its account badge (owner, 15 Dec 2026: "T." next to TS+WB), at most 220;
                  the dot's space and the close button's are always kept, so a tab doesn't change size when picked. */}
              <button onClick={() => switchTab(t.id)} className="flex-1 min-w-0 outline-none flex items-center gap-1.5 pl-3 pr-1 h-full">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${t.id === tabId && !dash ? 'bg-[var(--accent)]' : 'bg-transparent'}`} />
                <span className="truncate">{t.name}</span>
                {t.broker === 'wb' && <span title="This tab trades Webull" className="shrink-0 rounded bg-[var(--warn)] px-1 text-[8px] font-bold leading-[13px] text-black">WB</span>}
                {t.broker === 'both' && <span title="This tab's hotkeys trade TradeStation AND Webull" className="shrink-0 rounded bg-[var(--down)] px-1 text-[8px] font-bold leading-[13px] text-white">TS+WB</span>}
              </button>
              <button onClick={() => tabs.length > 1 && closeTab(t.id)} aria-label={`Close ${t.name}`} disabled={tabs.length < 2}
                className="w-5 h-5 mr-1 shrink-0 grid place-items-center rounded-md text-[var(--faint)] opacity-0 enabled:group-hover:opacity-100 hover:text-[var(--down)] hover:bg-[var(--panel)]">×</button>
            </div>
          ))}
          </div>
          <button onClick={addTab} title="New chart tab" aria-label="New chart tab" className="w-8 h-8 shrink-0 grid place-items-center rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)] text-[16px] leading-none">+</button>
          {([['news', 'News', 'Today’s news', 'w-[84px]'], ['desk', 'Trading Desk', 'Top names today, with the case for and against each', 'w-[122px]']] as const).map(([k, name, tip, w]) => (
            <button key={k} onClick={() => setDash(k)} title={tip}
              className={`${w} shrink-0 outline-none flex items-center gap-1.5 pl-3 h-8 rounded-lg text-[12px] font-medium transition-colors ${dash === k ? 'bg-[var(--raise)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dash === k ? 'bg-[var(--accent)]' : 'bg-transparent'}`} />{name}
            </button>
          ))}
        </div>
    </>
  );
  /* Favourite drawing tools and the top-row toggle at the far right (owner, 9 Dec 2026: "move drawing tools to the right"). */
  const toolbarRight = (
    <>
        {favToolList.length > 0 && (
          <div className="flex items-center gap-0.5 shrink-0 pl-2 border-l border-[var(--line)]" aria-label="Favorite drawing tools">
            {favToolList.map(t => <RailBtn key={t.id} active={tool === t.id} label={`${t.label}  ·  favorite (☆ in the left rail to change)`} onClick={() => setTool(tool === t.id ? 'none' : t.id)}>{t.icon}</RailBtn>)}
          </div>
        )}
    </>
  );
  const toolbar = <>{tickerBox}{toolbarRest}{toolbarRight}</>;
  // Alerts: a list in the left column while that column stays on screen, pop-ups otherwise (owner, 29 Dec 2026: "move alerts here").
  const allHits = [...alertHits.hits, ...deskHits.hits].sort((a, b) => b.when - a.when);
  const dismissHit = (id: string) => { alertHits.dismiss(id); deskHits.dismiss(id); };
  const alertsDocked = panelOpen && dockPin.right;
  if (wasDocked !== alertsDocked) { setWasDocked(alertsDocked); if (!alertsDocked) setPopFrom(allHits[0]?.when ?? 0); }   // hiding the column does not pop old ones back up
  const barRow = (
    /* The ticker search at the far left, the rest centred in the bar (owner, 9 Dec 2026: "move the ticker search to the left").
       A short bar keeps the ticker's room and lets the middle slide right rather than overlap it. */
    <div data-chart-bar className="relative z-40 grid grid-cols-[minmax(max-content,1fr)_auto_minmax(max-content,1fr)] items-center gap-x-2 border border-[var(--line)] bg-[var(--panel)] px-2 py-1" style={{ gridColumn: '1 / -1' }}>
      <div className="justify-self-start flex items-center">{tickerBox}</div>
      <div className="min-w-0 flex items-center gap-x-2">{toolbarRest}</div>
      <div className="justify-self-end flex items-center gap-x-2">{toolbarRight}</div>
    </div>
  );

  return (
    <div className="ctt-chart fixed inset-0 flex flex-col bg-[var(--bg)] text-[var(--text)] font-sans antialiased" style={pal.vars as React.CSSProperties}>
      {!fixture && <CardsHarvester />}
      {/* The left column lists the alerts; pop-ups only for what arrives while it is hidden (or on a narrow window). */}
      <AlertToasts hits={allHits.filter(h => alertsDocked || h.when > popFrom).slice(0, 6)} dismiss={dismissHit} onPick={go} className={alertsDocked ? 'md:hidden' : ''} />
      {/* ---------------- header ---------------- */}
      <header className={`relative z-30 ${barUp ? 'h-14' : 'h-11'} shrink-0 flex items-center gap-2 px-3 border-b border-[var(--line)] bg-[var(--panel)]`}>
        <div className={`flex items-center gap-2 ${barUp ? 'shrink-0' : 'flex-1 basis-0 min-w-max'}`}>
        <a href="/dashboard" title="Back to the dashboard" className="shrink-0 opacity-90 hover:opacity-100"><span className="flex items-center gap-2"><img src="/logo.svg" alt="" className="ctt-logo h-6 w-auto" /><span className="hidden md:inline text-[14px] font-semibold tracking-[-0.01em]">TapeDeck</span></span></a>
        <span className="w-px h-6 bg-[var(--line)]" />
        <span className="hidden md:block"><HeadBtn active={watchOpen} onClick={() => setWatchOpen(o => !o)} label="Watchlists"><IconList /></HeadBtn></span>
        </div>

        {barUp && toolbar}

        {/* Pinned to the right-hand buttons, so nothing to its left (ticker, price, trade strip, tabs)
            can shift it when a chart loads (owner, 1 Dec 2026). */}
        {/* Shrinks (cut off on its right) only when the window is too narrow, so the buttons after it stay on screen. */}
        <div className={`min-w-0 flex ${barUp ? '' : 'justify-center'}`}><MarketStrip fixture={fixture} onPick={go} /></div>

        <div className={`flex items-center justify-end gap-1 ${barUp ? 'shrink-0' : 'flex-1 basis-0 min-w-max'}`}>
          {(menu === 'alerts' || menu === 'help') && <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />}
          <HeadBtn onClick={() => activeHandle()?.screenshot()} label="Download a picture of the chart"><IconCamera /></HeadBtn>
          {/* The price alerts (owner, 2 Dec 2026: moved here from the right panel). */}
          <span className="relative">
            <HeadBtn active={menu === 'alerts'} onClick={() => setMenu(m => (m === 'alerts' ? null : 'alerts'))} label={`Alerts${alerts.alerts.length ? ` (${alerts.alerts.length} on)` : ''}`}><IconBolt /></HeadBtn>
            {alerts.alerts.length > 0 && <span className="pointer-events-none absolute -right-0.5 -top-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-[var(--accent)] px-0.5 text-[9px] font-semibold leading-none text-white tabular-nums">{alerts.alerts.length}</span>}
            {menu === 'alerts' && (
              <div className="absolute right-0 top-full z-50 mt-1.5 max-h-[60vh] w-[260px] max-w-[92vw] overflow-y-auto rounded-xl border border-[var(--line2)] bg-[var(--panel)] p-3 text-[12px] leading-[1.55] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]">
                <div className="mb-1.5 flex items-center">
                  <span className="font-semibold">Alerts</span>
                  <button onClick={() => { setMenu(null); setTool('alert'); setFlash('Alert — click a price on the chart'); }} className="ml-auto text-[var(--accent)] hover:underline">Add alert</button>
                </div>
                {alerts.alerts.length === 0 ? <p className="text-[var(--muted)]">No alerts yet.</p> : alerts.alerts.map(a => (
                  <Row key={a.id} onDelete={() => delAlert(a.id)}>
                    <button onClick={() => { setMenu(null); go(a.s); }} className="font-semibold w-14 text-left hover:text-[var(--accent)]">{a.s}</button>
                    <span className="tabular-nums" style={{ color: 'var(--warn)' }}>{a.dir === 'above' ? '↑' : '↓'} {fmt(a.price)}</span>
                  </Row>
                ))}
                <button onClick={() => { setMenu(null); window.dispatchEvent(new Event(TEST_EVENT)); }} className="mt-2 text-[var(--accent)] hover:underline">Test the 1:50 pop-up</button>
                {alerts.fired.length > 0 && <p className="mt-1.5 text-[var(--faint)]">Last fired: {alerts.fired.slice(0, 3).map(f => `${f.s} ${f.price}`).join(' · ')}</p>}
              </div>
            )}
          </span>
          <HeadBtn active={panelOpen} onClick={() => setPanelOpen(o => !o)} label="CTT panel"><IconPanel /></HeadBtn>
          <span className="hidden md:block"><HeadBtn active={autoHide} onClick={() => setDockPin(autoHide ? { left: true, right: true } : { left: false, right: false })}
            label={autoHide ? 'Auto-hide side columns: ON — click to keep them docked  ·  ⇧[' : 'Auto-hide side columns: OFF — click to hide them until the pointer reaches the edge  ·  ⇧['}><IconAutoHide /></HeadBtn></span>
          <HeadBtn onClick={toggleTheme} label={theme === 'light' ? 'Dark mode' : 'Light mode'}>{theme === 'light' ? <IconMoon /> : <IconSun />}</HeadBtn>
          {/* Keyboard shortcuts (owner, 2 Dec 2026: moved here from the bottom bar). */}
          <span className="relative">
            <HeadBtn active={menu === 'help'} onClick={() => setMenu(m => (m === 'help' ? null : 'help'))} label="Help: keyboard shortcuts"><span className="text-[15px] font-semibold leading-none">?</span></HeadBtn>
            {menu === 'help' && (
              <div className="absolute right-0 top-full z-50 mt-1.5 max-h-[80vh] w-[300px] max-w-[92vw] overflow-y-auto rounded-xl border border-[var(--line2)] bg-[var(--panel)] p-3 text-[12px] leading-[1.6] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]">
                {HELP.map(([group, keys]) => (
                  <div key={group} className="mb-2">
                    <div className="mb-0.5 font-semibold">{group}</div>
                    {keys.map(([k, what]) => (
                      <div key={k} className="flex gap-3"><span className="w-[92px] shrink-0 tabular-nums text-[var(--accent)]">{k}</span><span className="text-[var(--muted)]">{what}</span></div>
                    ))}
                  </div>
                ))}
                <a href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer" className="text-[11px] text-[var(--faint)] hover:text-[var(--muted)]">Chart engine by TradingView</a>
              </div>
            )}
          </span>
        </div>

      </header>
      <LastTenStrip fixture={fixture} ready={ready} onPick={go} />

      {/* ---------------- workspace ---------------- */}
      <div className="relative flex-1 min-h-0 flex flex-col md:flex-row">
        {/* Watchlists — auto-hide like the macOS Dock unless pinned (owner, 1 Dec 2026). On the RIGHT since 9 Dec 2026 (owner: "flip
            these"), the CTT panel and trade ticket on the left; md:order puts them there, phones keep the old order. The pin
            keeps its saved key (dockPin.left = watchlists). */}
        {watchOpen && (
          <DockAside side="right" pinned={dockPin.left} onPin={() => setDockPin(p => ({ ...p, left: !p.left }))} widthCls="w-[380px]"
            className="hidden md:block md:order-3 border-l border-[var(--line)]">
            <Watchlists current={sym} onPick={pickFromList} fixture={fixture} favorites={favorites} onRemoveFav={toggleFav} flags={flags} onUnflag={setFlag} sections={favSections} order={favOrder} looseAfter={favLoose} onSections={saveSections} />
          </DockAside>
        )}

        <main className="relative flex-1 min-w-0 min-h-[60vh] md:min-h-0 flex md:order-2">
          {dash && !barBetween && <DashPanel page={dash} current={rSym} fixture={fixture} planFor={planFor} onPlan={planSym} onPick={t => { setDash(false); go(t); }} />}
          {(tfType || flash || qtyType != null) && (
            <div className="pointer-events-none absolute left-1/2 top-[28%] -translate-x-1/2 z-40 rounded-xl border border-[var(--line2)] bg-[var(--panel)] px-4 py-2.5 text-[13px] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]">
              {qtyType != null ? <span className="block whitespace-nowrap tabular-nums">{activePane.sym} {activePane.tf} · {qtyFor === 'wb' ? 'Webull' : 'TradeStation'} hotkey shares <b className="text-[var(--accent)]">{qtyType ? Number(qtyType).toLocaleString() : <span className="text-[var(--faint)] font-normal">{Number(getQty(activePane.sym, qtyFor)) || 0}</span>}</b>
                {' '}<span className="text-[var(--faint)]">⏎ · Esc</span>
                {/* Row 2: what that many would cost at the live price (owner, 22 Dec 2026: "add what the total price would be", "add a row 2"). */}
                {(() => { const n = Number(qtyType || getQty(activePane.sym, qtyFor)) || 0; return n > 0 && pi?.sym === activePane.sym && pi.last ? <span data-qty-cost className="mt-0.5 block text-center"><span className="text-[var(--muted)]">Total ≈</span> <b>${Math.round(n * pi.last).toLocaleString('en-US')}</b></span> : null; })()}</span>
                : tfType ? <span className="tabular-nums">Timeframe <b className="text-[var(--accent)]">{tfType}</b> <span className="text-[var(--faint)]">⏎</span></span> : flash}
            </div>
          )}
          {/* Tool rail */}
          <nav className="shrink-0 w-11 flex flex-col items-center gap-0.5 py-2 border-r border-[var(--line)] bg-[var(--panel)] overflow-y-auto">
            {TOOLS.map((group, gi) => (
              <React.Fragment key={gi}>
                {gi > 0 && <span className="w-5 h-px bg-[var(--line)] my-1.5" />}
                {group.map(t => (t.id === 'none'
                  ? <RailBtn key={t.id} active={tool === t.id} label={t.label} onClick={() => setTool('none')}>{t.icon}</RailBtn>
                  : (
                  <div key={t.id} className="group relative">
                    <RailBtn active={tool === t.id} label={t.label} onClick={() => setTool(tool === t.id ? 'none' : t.id)}>{t.icon}</RailBtn>
                    <button onClick={() => toggleFavTool(t.id)} title={favTools.includes(t.id) ? `Remove ${t.label} from the favorites bar` : `Add ${t.label} to the favorites bar`}
                      aria-label={favTools.includes(t.id) ? `Unstar ${t.label}` : `Star ${t.label}`}
                      className={`absolute -right-1 -top-1 w-3.5 h-3.5 grid place-items-center text-[10px] leading-none opacity-0 group-hover:opacity-100 ${favTools.includes(t.id) ? 'text-[var(--warn)]' : 'text-[var(--faint)] hover:text-[var(--warn)]'}`}>
                      {favTools.includes(t.id) ? '★' : '☆'}
                    </button>
                  </div>
                )))}
              </React.Fragment>
            ))}
            <span className="w-5 h-px bg-[var(--line)] my-1.5" />
            <RailBtn active={magnet} label={`Magnet: snap to open / high / low / close (${magnet ? 'on' : 'off'})`} onClick={() => setMagnet(m => !m)}><IconMagnet /></RailBtn>
            <RailBtn label="Undo  ·  ⌘Z" onClick={() => activeHandle()?.undo()}><IconUndo /></RailBtn>
            <RailBtn label="Redo  ·  ⇧⌘Z" onClick={() => activeHandle()?.redo()}><IconRedo /></RailBtn>
            <RailBtn active={drawHidden} label={drawHidden ? 'Show drawings' : 'Hide drawings'} onClick={() => setDrawHidden(h => !h)}><IconEye /></RailBtn>
            <RailBtn label="Delete every drawing on this ticker" onClick={() => { if (pi && drawings.length && window.confirm(`Delete all ${drawings.length} drawings on ${sym}?`)) pi.clearDrawings(); }}><IconTrash /></RailBtn>
          </nav>

          {ready && (
            <div className="flex-1 min-w-0 min-h-0 flex flex-col">
            {!barUp && !barBetween && barRow}
            <div ref={gridRef} className={`relative flex-1 min-w-0 min-h-0 grid ${multi ? 'gap-1 p-1' : ''}`}
              style={TWO_ROWS.has(grid) ? { ...GRID_CSS[grid], gridTemplateRows: folded ? '0px auto minmax(0,1fr)' : `minmax(0,${rowSplit}fr) ${barBetween ? 'auto ' : ''}minmax(0,${1 - rowSplit}fr)` } : GRID_CSS[grid]}>
              {TWO_ROWS.has(grid) && !folded && (
                /* The one line between the top and bottom rows: drag to resize, double-click resets. */
                <div role="separator" aria-orientation="horizontal" title="Drag to resize · double-click to reset"
                  className={`absolute left-0 right-0 h-[7px] cursor-row-resize group ${barBetween ? 'z-[41]' : 'z-20'}`}
                  style={{ top: `calc(4px + ${rowSplit} * (100% - ${12 + (barBetween ? barH + 4 : 0)}px) - 1.5px)` }}
                  onDoubleClick={() => setRowSplitFor(grid, DEFAULT_SPLIT[splitKey(grid)] ?? 0.5)}
                  onPointerDown={e => {
                    e.preventDefault();
                    const el = e.currentTarget; el.setPointerCapture(e.pointerId);
                    const box = gridRef.current!.getBoundingClientRect(), fixed = 12 + (barBetween ? barH + 4 : 0);
                    const move = (ev: PointerEvent) => setRowSplitFor(grid, Math.min(0.85, Math.max(0.15, (ev.clientY - box.top - 4) / (box.height - fixed))), false);
                    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); setRowSplitFor(grid, rowSplitRef.current); };
                    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
                  }}>
                  <div className="mx-auto mt-[3px] h-px w-full bg-transparent group-hover:bg-[var(--accent)] group-active:bg-[var(--accent)]" />
                </div>
              )}
              {dash && barBetween && <div className="absolute inset-0" style={{ gridColumn: '1 / -1', gridRow: '3 / 4' }}><DashPanel page={dash} current={rSym} fixture={fixture} planFor={planFor} onPlan={planSym} onPick={t => { setDash(false); go(t); }} /></div>}
              {shown.map((p, i) => (
                <React.Fragment key={p.id}>
                {barBetween && i === topN(grid) && barRow}
                <div className="min-w-0 min-h-0 flex flex-col" style={folded && i < topN(grid) ? { ...cellStyle(grid, i), visibility: 'hidden', overflow: 'hidden' } : cellStyle(grid, i)}>
                  {isBreadthSym(p.sym) ? (
                  <BreadthPane
                    ref={h => { if (h) handles.current.set(p.id, h); else handles.current.delete(p.id); }}
                    id={p.id} sym={p.sym} tf={p.tf} active={p.id === activePane.id} multi={multi}
                    onActivate={onActivate} pal={pal} fixture={fixture}
                  />
                  ) : (
                  <ChartPane
                    ref={h => { if (h) handles.current.set(p.id, h); else handles.current.delete(p.id); }}
                    id={p.id} sym={p.sym} tf={p.tf} active={p.id === activePane.id} multi={multi}
                    onActivate={onActivate} onTfChange={onTfChange} onInfo={onInfo} report={p.id === rPane.id}
                    toggles={p.toggles ?? toggles} studies={p.studies ?? studies} look={p.look ?? NO_LOOK}
                    setStudies={v => setPaneStudies(p.id, v)} onEditStudy={uid => setEditing({ pane: p.id, uid })} onOpenIndicators={onOpenIndicators}
                    onEditClouds={() => setEditLayer('clouds')} onRemoveClouds={() => setOwn(p.id, () => ({ toggles: { ...(p.toggles ?? toggles), clouds: false } }))}
                    chartType={chartType} scaleMode={scaleMode} autoScale={autoScale} ext={ext} flow={flow}
                    magnet={magnet} drawHidden={drawHidden} tool={p.id === activePane.id ? tool : 'none'} setTool={setTool}
                    pal={pal} light={theme === 'light'} fixture={fixture}
                    alerts={alerts} addAlert={addAlert} moveAlert={moveAlert} delAlert={delAlert} placeStop={placeStop} onPlan={planSym} moveOrder={fixture ? undefined : moveOrder} tradeAction={fixture ? undefined : tradeAction} brief={brief}
                    compares={compares} setCompares={setCompares}
                    bus={bus} syncCross={ws.syncCross}
                  />
                  )}
                </div>
                </React.Fragment>
              ))}
            </div>
            </div>
          )}
        </main>

        {/* ---------------- CTT panel ---------------- */}
        {panelOpen && (
          <DockAside side="left" pinned={dockPin.right} onPin={() => setDockPin(p => ({ ...p, right: !p.right }))} widthCls="md:w-[340px]"
            className="md:order-1 border-t md:border-t-0 md:border-r border-[var(--line)]"
            footer={<div ref={setTicketHost} style={tradeH != null ? { height: tradeH } : tradeMin ? { minHeight: tradeMin } : undefined} className="flex shrink-0 flex-col bg-[var(--panel)] text-[12px] leading-[1.55] empty:hidden md:max-h-[85%]" />}>
            {/* Not in the ATHI-on-top layouts (owner, 2 Dec 2026): the Trading Desk's Market feed has it. */}
            {topN(grid) !== 1 && <TodayEvents current={rSym} onPick={go} fixture={fixture} />}
            <Section title={<><span className={`text-[15px] tracking-normal ${theme === 'light' ? 'text-[var(--text)]' : 'text-white'}`}>{rSym}</span> today</>} clear>
              <div className="grid grid-cols-[repeat(5,minmax(min-content,1fr))] gap-1.5 mb-3">   {/* five across since FLOAT (10 Dec 2026): each at least its content */}   {/* RS / Stage are short. ADR took RMVE's place (owner, 4 Dec 2026: RMVE is shown further down) */}
                <Stat label="RS" tight tip={`12-month relative strength percentile${ctx?.rsAsOf ? `, as of ${ctx.rsAsOf}` : ''}.${ctx?.rsReason ? ' ' + ctx.rsReason : ''}`}>
                  <span style={{ color: rsColor(ctx?.rs ?? null) }}>{ctx?.rs ?? '—'}</span>
                </Stat>
                <Stat label="Stage" tight tip={stage ? `${stage.label}: ${stage.description}` : 'Needs 170 daily bars.'}>
                  <span style={{ color: stage ? stageHex(stage.label) : 'var(--faint)' }}>{stage?.short || '—'}</span>
                </Stat>
                {/* ADR (owner, 4 Dec 2026): the average daily range, last 20 completed days. */}
                <Stat label="ADR" tight tip={rpi?.adr != null ? `Average daily range ${rpi.adr.toFixed(1)}%: the mean of high ÷ low over the last 20 completed days (today's bar left out until it's done).` : 'Needs 20 daily bars.'}>
                  <span className="text-[var(--text)]">{rpi?.adr != null ? `${rpi.adr.toFixed(1)}%` : '—'}</span>
                </Stat>
                {/* MCAP (owner, 1 Dec 2026): shares outstanding × the live price, else Polygon's market cap. */}
                <Stat label="MCAP" tight tip={mcapNow != null ? `Market cap ${fmtCap(mcapNow)}${coInfo?.shares && rpi?.last ? ` — ${(coInfo.shares / 1e6).toFixed(1)}M shares × ${rpi.last.toFixed(2)}` : ' (Polygon reference)'}` : 'No market cap for this symbol.'}>
                  <span className="text-[var(--text)]">{mcapNow != null ? fmtCap(mcapNow) : '—'}</span>
                </Stat>
                {/* FLOAT (owner, 10 Dec 2026): green = good squeeze odds, yellow = some (lib/chart/squeeze — rules of thumb, untested). */}
                <Stat label="Float" tight tip={!fl?.float ? 'No float for this symbol.' : [
                  `${fl.floatIsOutstanding ? '* Shares outstanding: no float on file' : 'Float'} ${fmtShares(fl.float)}`,
                  sq.shortPct != null ? `Short ${sq.shortPct.toFixed(1)}% of float${fl.daysToCover != null ? `, ${fl.daysToCover.toFixed(1)} days to cover` : ''}${fl.shortDate ? ` (as of ${fl.shortDate})` : ''}` : 'No short interest on file',
                  sq.rotation != null ? `${sq.rotation >= 0.1 ? sq.rotation.toFixed(1) : sq.rotation.toFixed(2)}× the float traded this session` : '',
                  sq.tone === 'high' ? `Squeeze odds HIGH: ${sq.why.join(', ')}` : sq.tone === 'some' ? `Squeeze odds SOME: ${sq.why.join(', ')}` : 'Squeeze odds low: float 20M+ and little short interest',
                  'Green: float under 20M with short 20%+ or 5+ days to cover, or the whole float traded this session. Yellow: one of float under 20M, short 15%+, 3+ days to cover. Rules of thumb, not tested.',
                ].filter(Boolean).join('\n')}>
                  <span style={{ color: sq.tone === 'high' ? 'var(--up)' : sq.tone === 'some' ? 'var(--warn)' : 'var(--text)' }}>{fl?.float ? fmtShares(fl.float) : '—'}{fl?.floatIsOutstanding && <span className="text-[var(--faint)]">*</span>}</span>
                </Stat>
              </div>
              {/* Sector and industry (owner, 3 Dec 2026), with the tiles' own labels. */}
              {coInfo?.s === rSym && coInfo.sector && (
                <div className="mb-3 flex items-baseline gap-2 rounded-lg bg-[var(--raise)] px-3 py-2" title={[coInfo.sector, coInfo.industry].filter(Boolean).join(' · ')}>
                  <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Sector</span>
                  <span className="min-w-0 truncate text-[13px] text-[var(--text)]">{coInfo.sector}{coInfo.industry && <span className="text-[var(--muted)]"> · {coInfo.industry.replace(/ - /g, ', ')}</span>}</span>
                </div>
              )}
              {ctx && (() => {
                /* The CTT read (owner, 1 Dec 2026): a rating from the scans' checklists and the tiles above —
                   a transparent sum, weaknesses first (lib/chart/rating). */
                const rd = cttRead({ hits: ctx.hits, rs: ctx.rs ?? null, stage: stage?.short && stage.short !== '—' ? stage.short : null, regime: lastReg?.regime || null, rme: lastRme ?? null });
                const col = { Strong: 'var(--up)', Constructive: '#5b8dff', Mixed: 'var(--warn)', Weak: 'var(--down)' }[rd.grade];
                return (
                  <div className="mb-3 rounded-lg bg-[var(--raise)] px-3 py-2.5" style={{ boxShadow: `inset 3px 0 0 ${col}` }}>
                    {/* The grade and verdict show; the reasons fold away below, collapsed by default (owner, 1 Dec 2026). */}
                    <button onClick={() => setReadOpen(o => !o)} aria-expanded={readOpen} className="w-full text-left outline-none"
                      title={'Scans: green +2, yellow +1, red −1, two+ greens +1 · RS 80+ +1, 70-79 +½, under 50 −1 · Stage 2 +1, 3 −1, 4 −2 · RMVE trend/breakout ↑ +1, coil ↑ +½, stretched −½, any ↓ −1 · RME 70+ −½ · standouts: volume pace 3x+ +½, holding 90%+ of the range +½. Strong 4+, Constructive 2+, Mixed ½+.'}>
                      <div className="flex items-baseline gap-2">
                        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--faint)]">CTT read</span>
                        <span className="text-[15px] font-semibold" style={{ color: col }}>{rd.grade}</span>
                        <span className="ml-auto text-[11px] tabular-nums text-[var(--muted)]">{rd.score > 0 ? '+' : ''}{rd.score}</span>
                        <span className={`text-[10px] text-[var(--faint)] transition-transform ${readOpen ? 'rotate-90' : ''}`}>›</span>
                      </div>
                      <p className="mt-1 text-[12px] leading-[1.5]">{rd.line}</p>
                    </button>
                    {/* The scans it is on, one line each, nothing to open (owner, 2 Dec 2026). */}
                    <div className="mt-1.5 grid gap-0.5 text-[11px] text-[var(--muted)]">
                      {ctx.hits.length === 0 ? 'Not on any scan list today.' : ctx.hits.map(h => {
                        const decided = h.checks.filter(([l, ok]) => ok != null && !/\(info/.test(l));
                        return (
                          <div key={h.src} className="flex items-center gap-2">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: h.tier ? TIER[h.tier].dot : 'var(--faint)' }} />
                            <span className="font-semibold text-[var(--text)]">{h.label}</span>
                            <span>{h.tier ? TIER[h.tier].word : 'No colour'}</span>
                            {decided.length > 0 && <span className="tabular-nums">{decided.filter(([, ok]) => ok).length}/{decided.length}</span>}
                          </div>
                        );
                      })}
                    </div>
                    <ReadPlan key={rSym} sym={rSym} fixture={fixture} onFull={planSym} onShow={() => setDash(false)} />
                    {readOpen && <>
                    {(rd.cons.length > 0 || rd.pros.length > 0) && (
                      <div className="mt-1.5 grid gap-0.5 text-[11px] text-[var(--muted)]">
                        {rd.cons.map((c, i) => <div key={'c' + i} className="flex gap-2"><span className="w-3 text-center text-[var(--down)]">✕</span><span>{c}</span></div>)}
                        {rd.pros.map((p, i) => <div key={'p' + i} className="flex gap-2"><span className="w-3 text-center text-[var(--up)]">✓</span><span>{p}</span></div>)}
                      </div>
                    )}
                    <p className="mt-1.5 text-[10px] text-[var(--faint)]">A sum of this panel — untested, not a backtested signal.</p>
                    </>}
                  </div>
                );
              })()}
              {/* Who is buying or selling, always open (owner, 2 Jan 2027: "I just wanted control"). */}
              <div data-control className="mb-2.5 rounded-lg bg-[var(--raise)] px-1 pt-2 text-[11px]">
                <div className="px-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--faint)]">Control</div>
                <ControlRead sym={rSym} fixture={fixture} />
              </div>
              {ctx?.catalyst && (
                /* The catalyst itself, not just a ✓ (owner, 1 Dec 2026). */
                <div className="mb-2.5 rounded-lg bg-[var(--raise)] px-3 py-2.5">
                  <div className="flex items-center gap-2 mb-1">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--faint)]">Catalyst</span>
                    {ctx.catalyst.grade && <span className="px-1.5 rounded text-[10px] font-semibold bg-[var(--accent-soft)] text-[var(--accent)]">{ctx.catalyst.grade}</span>}
                    <span className="ml-auto text-[10px] text-[var(--faint)]">{ctx.catalyst.from}</span>
                  </div>
                  {ctx.catalyst.url
                    ? <a href={ctx.catalyst.url} target="_blank" rel="noopener noreferrer" className="text-[12px] leading-[1.5] hover:text-[var(--accent)]">{ctx.catalyst.text} <span className="text-[var(--faint)]">↗</span></a>
                    : <p className="text-[12px] leading-[1.5]">{ctx.catalyst.text}</p>}
                  {ctx.catalyst.summary && <p className="mt-1.5 text-[11px] leading-[1.55] text-[var(--muted)]">{ctx.catalyst.summary}</p>}
                </div>
              )}
              {!ctx && <p className="text-[var(--muted)]">Loading scan data…</p>}
            </Section>

            {tkNews && tkNews.s === rSym && (() => {
              const newsRow = (it: StreetItem) => {
                  const mins = Math.max(0, Math.round((Date.now() - Date.parse(it.publishedUtc)) / 60000));
                  const age = mins < 60 ? `${mins}m` : mins < 1440 ? `${Math.round(mins / 60)}h` : `${Math.round(mins / 1440)}d`;
                  return (
                    <div key={it.id} className="min-w-0">
                      <div className="flex items-center gap-1.5 text-[10px] text-[var(--faint)]">
                        <span className={`px-1 rounded border ${TAG_META[it.tag].cls}`}>{TAG_META[it.tag].label}</span>
                        <span className="truncate">{it.publisher}</span>
                        <span className="ml-auto tabular-nums shrink-0">{age}</span>
                      </div>
                      {it.url
                        ? <a href={it.url} target="_blank" rel="noopener noreferrer" className="mt-0.5 block text-[12px] leading-[1.45] line-clamp-2 hover:text-[var(--accent)]">{it.title}</a>
                        : <p className="mt-0.5 text-[12px] leading-[1.45] line-clamp-2">{it.title}</p>}
                      {it.detail && <p className="text-[11px] text-[var(--muted)] tabular-nums">{it.detail}</p>}
                    </div>
                  );
              };
              return (
              <section className="px-4 py-4 border-b border-[var(--line)] text-[12px] leading-[1.55]">
                <button onClick={() => setNewsOpen(o => !o)} aria-expanded={newsOpen} className="w-full flex items-center gap-2 text-left outline-none">
                  <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">{`News · ${rSym}`}</h3>
                  {newsFresh > 0 && (
                    <span title={`${newsFresh} new since you last opened this`} className="px-1.5 rounded-full text-[10px] font-semibold bg-[var(--accent-soft)] text-[var(--accent)] tabular-nums">{newsFresh} new</span>
                  )}
                  <span className="ml-auto text-[10px] text-[var(--faint)] tabular-nums">{tkNews.items.length || ''}</span>
                  <span className={`text-[10px] text-[var(--faint)] transition-transform ${newsOpen ? 'rotate-90' : ''}`}>›</span>
                </button>
                {newsOpen && <div className="mt-2.5">
                {tkNews.items.length === 0 ? <p className="text-[var(--muted)]">No recent headlines, press releases or analyst moves.</p> : (
                  <div className="space-y-2">
                    {tkNews.items.slice(0, 8).map(newsRow)}
                  </div>
                )}
                </div>}
                {/* Folded: the newest headline (owner, 2 Dec 2026). */}
                {!newsOpen && tkNews.items[0] && <div className="mt-1.5">{newsRow([...tkNews.items].sort((a, b) => Date.parse(b.publishedUtc) - Date.parse(a.publishedUtc))[0])}</div>}
              </section>
              );
            })()}

            {/* Volatility and BDRD, two sections again, each folding to its own one-line summary (owner, 2 Dec 2026: "how RMVE and
                BDRD summaries looked the first time when they were separate"). Open: everything. */}
            <FoldSection id="ctt_fold_vol" title="Volatility & stretch" short="Volatility" summary={<>
              {lastReg && <span className="font-semibold" style={{ color: regimeColor(lastReg.regime, TONE[lastReg.tone]) }}>{regimeWord(lastReg.regime)}</span>}
              <span title="RMV: how busy price is (0–100)">RMV <b className="font-semibold text-[var(--text)]">{lastRmv == null ? '—' : lastRmv.toFixed(0)}</b></span>
              <span title="RME: stretch from the 50 SMA (−100 to +100)">RME <b className="font-semibold text-[var(--text)]">{lastRme == null ? '—' : lastRme.toFixed(0)}</b></span>
            </>}>
              <Meter label="RMV" value={lastRmv ?? null} min={0} max={100}
                zones={[{ to: 20, color: 'rgba(168,85,247,0.55)' }, { to: 70, color: 'rgba(148,163,184,0.25)' }, { to: 100, color: 'rgba(249,115,22,0.55)' }]}
                word={lastRmv == null ? '—' : lastReg?.squeeze ? `Squeeze · ${lastReg.sqzBars} bars` : lastRmv >= 70 ? 'Expanding' : 'Normal'}
                tip="RMV — how busy price is versus its last 15 bars (0 quietest, 100 busiest). Under 20 is a squeeze, 70+ is expansion." />
              <Meter label="RME" value={lastRme ?? null} min={-100} max={100}
                zones={[{ to: -70, color: 'rgba(34,197,94,0.5)' }, { to: 70, color: 'rgba(148,163,184,0.25)' }, { to: 100, color: 'rgba(239,68,68,0.5)' }]}
                word={lastRme == null ? '—' : lastRme >= 70 ? 'Overbought' : lastRme <= -70 ? 'Oversold' : lastRme >= 0 ? 'Above the 50 SMA' : 'Below the 50 SMA'}
                tip="RME — stretch from the 50 SMA, scaled to the biggest stretch of the last 250 bars (−100 to +100). Beyond ±70 is stretched." />
              {lastReg?.live && <p className="mt-1 text-[10px] leading-[1.45] text-[var(--muted)]"><span className="font-semibold" style={{ color: regimeColor(lastReg.regime, TONE[lastReg.tone]) }}>{regimeWord(lastReg.regime)}</span> · {lastReg.live}.</p>}
            </FoldSection>

            {bz && rpi?.bdrdCluster && (() => {
              const z = bz;
              /* One row per zone, like the RMV / RME meters (owner, 1 Dec 2026: "way smaller like RMVE"):
                 RES / SUP · price range · distance · "timeframes · strength" (cut short; the full line on hover). */
              const zone = (kind: 'S' | 'R', x: Zone | null) => {
                const note = x ? `${x.tfs.join(' · ')} ${x.tfs.length > 1 ? 'agree' : 'only'}${x.strength >= 6 ? ' · strong' : x.strength >= 3 ? ' · moderate' : ' · light'}` : '';
                return (
                  <div className="flex items-baseline gap-2" title={x ? `${kind === 'S' ? 'Support' : 'Resistance'} ${x.lo === x.hi ? fmt(x.lo) : `${fmt(x.lo)}–${fmt(x.hi)}`} · ${note}` : undefined}>
                    <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)] w-8 shrink-0">{kind === 'S' ? 'Sup' : 'Res'}</span>
                    {x ? <>
                      <span className="text-[11px] font-semibold tabular-nums whitespace-nowrap" style={{ color: kind === 'S' ? '#5b8dff' : 'var(--down)' }}>{x.lo === x.hi ? fmt(x.lo) : `${fmt(x.lo)}–${fmt(x.hi)}`}</span>
                      <span className="text-[10px] text-[var(--muted)] tabular-nums whitespace-nowrap">{x.dist >= 0 ? '+' : '−'}{Math.abs(x.dist).toFixed(1)}%</span>
                      <span className="ml-auto min-w-0 truncate text-right text-[10px] text-[var(--muted)]">{note}</span>
                    </> : <span className="text-[11px] text-[var(--muted)]">none unbroken {kind === 'S' ? 'below' : 'above'}</span>}
                  </div>
                );
              };
              return (
                <FoldSection id="ctt_fold_bdrd" title="BDRD support & resistance" short="BDRD" summary={<>
                  {([['Res', z.resistance, 'var(--down)'], ['Sup', z.support, '#5b8dff']] as const).map(([k, x, c]) => (
                    <span key={k}>{k} {x ? <><b className="font-semibold" style={{ color: c }}>{fmt(k === 'Res' ? x.lo : x.hi)}</b> {x.dist >= 0 ? '+' : '−'}{Math.abs(x.dist).toFixed(1)}%</> : '—'}</span>
                  ))}
                </>}>
                  <div className="space-y-0.5">
                    {zone('R', z.resistance)}
                    {zone('S', z.support)}
                  </div>
                    <div className="mt-1.5 space-y-0.5 text-[10px]">
                      {rpi.bdrdCluster.filter(r => r.role !== 'off').map(r => (
                        <div key={r.slot} title={r.tip} className="grid grid-cols-[38px_44px_1fr] items-center gap-2 tabular-nums">
                          <span className="text-[var(--muted)]">{r.tf}</span>
                          <span className="font-semibold" style={{ color: r.state === 'BD' ? '#5b8dff' : r.state === 'RD' ? 'var(--down)' : 'var(--faint)' }}>{r.state === 'base' ? 'chart' : r.state === 'none' ? '—' : r.state}</span>
                          <span className="text-[var(--muted)] truncate">{r.level != null ? fmt(r.level) : ''}{(r.state === 'BD' && r.bdBroken) || (r.state === 'RD' && r.rdBroken) ? ' ✕' : ''}</span>
                        </div>
                      ))}
                    </div>
                </FoldSection>
              );
            })()}

            <AlertList hits={allHits} dismiss={dismissHit} onPick={go} />

            {/* Account, positions, ticket and orders (Alpaca paper), pinned to the bottom of the column as one block, with a clear
                break above it (owner, 2 Dec 2026: "always in the same spot", "this should stay with it"). */}
            {/* Hidden, not closed, on a breadth chart: closing it wiped the position and order lines off every chart (owner,
                4 Dec 2026: "should always stay") and stopped the fill sounds. */}
            {ticketHost && createPortal(
              <div className={isBreadthSym(rSym) ? 'hidden' : 'contents'}>
                <div role="separator" aria-orientation="horizontal" title="Drag to resize · double-click to reset" onPointerDown={dragTrade} onDoubleClick={() => keepTradeH(null)}
                  className="group grid h-4 shrink-0 cursor-row-resize touch-none place-items-center border-y border-[var(--line)] bg-[var(--bg)]">
                  <span className="h-[3px] w-10 rounded-full bg-[var(--line2)] group-hover:bg-[var(--accent)] group-active:bg-[var(--accent)]" />
                </div>
                <div className="flex min-h-0 flex-1 flex-col px-4 pt-2 pb-1">
                  <TradePanel sym={rSym} last={rpi?.last ?? null} fixture={fixture} onPick={go} slid={tradeH != null} onBroker={pickBroker} bothOk />
                </div>
              </div>, ticketHost)}
          </DockAside>
        )}
      </div>

      {/* ---------------- status bar ---------------- */}
      <footer className="h-7 shrink-0 flex items-center gap-4 px-4 border-t border-[var(--line)] bg-[var(--panel)] text-[11px] text-[var(--muted)] tabular-nums">
        {meta && (
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: meta.delayed ? 'var(--warn)' : 'var(--up)' }} />
            {/* Two feeds: the live price ticks from FMP, the candles behind it from lib/chart/feed (Webull, else Polygon). */}
            {meta.delayed ? `Delayed 15 min · ${meta.source}` : meta.source === 'webull' ? 'Live · prices FMP · candles Webull' : `Live · ${meta.source}`}
          </span>
        )}
        {meta && <span>Updated {etTime(meta.at)} ET</span>}
        {ctx?.rsAsOf && <span className="hidden lg:inline">RS as of {ctx.rsAsOf}</span>}
        <span className="flex items-center gap-0.5 ml-2">
          {RANGES.map(r => (
            <button key={r.label} onClick={() => activeHandle()?.pickRange(r)} className="px-1.5 h-5 rounded text-[11px] text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]">{r.label}</button>
          ))}
        </span>
        <SquawkControls onNote={setFlash} />
        <VoiceDock symbol={activePane.sym} timeframe={activePane.tf} page={dash || 'chart'} flow={flow} hits={allHits} fixture={fixture} light={theme === 'light'}
          onChart={(s, t) => { setDash(false); if (s) go(s); if (t) setTimeframe(t); }} onPage={p => setDash(p === 'chart' ? false : p)} onPlan={planSym} onFlow={on => { setDash(false); setFlow(on); }} onAlerts={readAlerts} onFavorites={readFavs} onClearAlerts={() => { allHits.forEach(h => dismissHit(h.id)); clearListings(); }} />
        <span className="flex items-center gap-0.5 ml-auto">
          <FootBtn on={flow} onClick={() => setFlow(f => !f)} label="Flow: hides your other indicators and shows the trend line, supply and demand zones, shifts and breaks. Your stops and alerts don’t change">Flow</FootBtn>
          {intraday(tf) && <FootBtn on={ext} onClick={() => setExt(e => !e)} label="Pre- and post-market bars">Ext hours</FootBtn>}
          <FootBtn on={autoScale} onClick={() => setAutoScale(a => !a)} label="Fit the price scale to the bars in view">Auto</FootBtn>
          <FootBtn on={scaleMode === 'log'} onClick={() => setScaleMode(m => (m === 'log' ? 'normal' : 'log'))} label="Logarithmic price scale">Log</FootBtn>
          <FootBtn on={scaleMode === 'pct' || compares.length > 0} onClick={() => setScaleMode(m => (m === 'pct' ? 'normal' : 'pct'))} label="Percent scale (always on while comparing)">%</FootBtn>
        </span>
      </footer>

      {layersOpen && (
        <IndicatorDialog
          onClose={() => setLayersOpen(false)}
          onAdd={def => {
            const inst = newInst(def, indStudies);
            setPaneStudies(indPane.id, st => [...st, inst]);
            setLayersOpen(false);
            if (def.category === 'Moving averages') setEditing({ pane: indPane.id, uid: inst.uid });   // its length and colour, straight away
          }}
          chart={`${indPane.sym} ${indPane.tf}`} have={indStudies}
          onEveryChart={ws.panes.filter(p => !isBreadthSym(p.sym)).length > 1 ? () => {
            const own = ownOf({ studies: indStudies, toggles: indToggles, look: indPane.look });
            setWs(w => ({ ...w, panes: w.panes.map(p => (isBreadthSym(p.sym) ? p : { ...p, look: undefined, ...ownOf(own) })) }));
            setFlash('These indicators are now on every chart in this tab'); setLayersOpen(false);
          } : undefined}
          ctt={LAYERS.map(([k, name, desc]) => ({ key: k, name, desc, on: indToggles[k] }))}
          onToggleCtt={k => setOwn(indPane.id, () => ({ toggles: { ...indToggles, [k]: !indToggles[k as keyof Toggles] } }))}
          onLook={k => (LAYER_PARTS[k] ? () => { setLayersOpen(false); setEditLayer(k as keyof Toggles); } : undefined)}
        />
      )}
      {editLayer && (
        <LayerDialog name={`${LAYERS.find(l => l[0] === editLayer)?.[1]} colors · ${indPane.sym} ${indPane.tf}`} parts={LAYER_PARTS[editLayer]} looks={indLook}
          onClose={() => setEditLayer(null)} onSave={l => { setOwn(indPane.id, () => ({ look: l })); setEditLayer(null); }} />
      )}
      {(() => {
        const ep = editing && ws.panes.find(p => p.id === editing.pane), inst = ep && (ep.studies ?? studies).find(x => x.uid === editing!.uid);
        return ep && inst ? (
          <SettingsDialog key={`${ep.id}|${inst.uid}`} inst={inst} onClose={() => setEditing(null)}
            onSave={(inputs, look) => { setPaneStudies(ep.id, st => st.map(x => (x.uid === inst.uid ? { ...x, inputs, look: cleanLooks(look) } : x))); setEditing(null); }} />
        ) : null;
      })()}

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

const IconList = () => (
  <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 6h11M9 12h11M9 18h11" /><circle cx="4.5" cy="6" r="1" fill="currentColor" /><circle cx="4.5" cy="12" r="1" fill="currentColor" /><circle cx="4.5" cy="18" r="1" fill="currentColor" />
  </svg>
);

/* The market at a glance in the header (owner, 1 Dec 2026: VPCI's "Market" profile cells up top):
   SPY QQQ IWM VIX BTC ETH GLD SLV from the dashboard scorecard's quotes, and Market Momentum (MKM).
   Read from lib/cardsBus — the hidden scorecard publishes them; nothing extra is fetched. */
type MQ = Record<string, { price: number; pct: number }>;
type MKT = { mkm: number | null; mkmSignal: number; mkmRising: boolean; mkmTone: string | null };
const MQ_FIXTURE: MQ = { SPY: { price: 731.8, pct: 0.42 }, QQQ: { price: 656.8, pct: 0.65 }, IWM: { price: 241.2, pct: 0.22 }, VIX: { price: 16.4, pct: -3.1 }, BTC: { price: 96420, pct: 1.8 }, ETH: { price: 3410, pct: 2.4 }, GLD: { price: 312.4, pct: 0.6 }, SLV: { price: 38.1, pct: 1.2 } };
const MQ_CHART: Record<string, string> = { SPY: 'SPY', QQQ: 'QQQ', IWM: 'IWM', VIX: 'VIXY', BTC: 'BTCUSD', ETH: 'ETHUSD', GLD: 'GLD', SLV: 'SLV', DIA: 'DIA', TLT: 'TLT', USO: 'USO' };   // BTC / ETH: live Coinbase candles (lib/chart/feed)
/* The VIX index itself has no bar feed here, so it opens its ETF stand-in — and says so on hover. */
const MQ_WHY: Record<string, string> = { VIX: 'VIXY, the VIX futures ETF', GLD: 'GLD, the gold ETF', SLV: 'SLV, the silver ETF' };
function MarketStrip({ fixture, onPick }: { fixture: boolean; onPick: (s: string) => void }) {
  const [q, setQ] = useState<MQ | null>(fixture ? MQ_FIXTURE : null);
  const [m, setM] = useState<MKT | null>(null);
  useEffect(() => {
    if (fixture) { setQ(MQ_FIXTURE); setM({ mkm: 42, mkmSignal: 31, mkmRising: true, mkmTone: 'green' }); return; }
    const a = subscribeData<MQ>('marketQuotes', setQ), b = subscribeData<MKT>('market', setM);
    return () => { a(); b(); };
  }, [fixture]);
  const keys = ['SPY', 'QQQ', 'DIA', 'IWM', 'TLT', 'GLD', 'SLV', 'USO', 'BTC', 'ETH'];   // the scorecard's tiles, without VIX (owner, 2 Dec 2026)
  const fmtP = (k: string, v: number) => (k === 'BTC' || k === 'ETH' ? Math.round(v).toLocaleString('en-US') : v.toFixed(2));
  return (
    <div className="hidden xl:flex items-center gap-3 min-w-0 overflow-hidden text-[11px] tabular-nums">
      {keys.map(k => {
        const x = q?.[k];
        // VIX up is risk off: colour it the other way round.
        const good = x ? (k === 'VIX' ? x.pct <= 0 : x.pct >= 0) : true;
        return (
          <button key={k} onClick={() => onPick(MQ_CHART[k])} title={MQ_WHY[k] ? `Charts ${MQ_WHY[k]}` : `Chart ${MQ_CHART[k]}`} className="flex items-baseline gap-1 shrink-0 hover:opacity-80 min-w-[104px]">
            <span className="text-[var(--muted)] font-medium">{k}</span>
            <span className="text-[var(--text)]">{x ? fmtP(k, x.price) : '—'}</span>
            <span style={{ color: x ? (good ? 'var(--up)' : 'var(--down)') : 'var(--faint)' }}>{x ? `${x.pct >= 0 ? '+' : ''}${x.pct.toFixed(2)}%` : ''}</span>
          </button>
        );
      })}
      {m?.mkm != null && (
        <span className="flex items-baseline gap-1.5 shrink-0" title={`Market momentum (new highs vs lows, McClellan): ${m.mkm} vs signal ${m.mkmSignal.toFixed(0)}, ${m.mkmRising ? 'rising' : 'falling'}`}>
          <span className="text-[var(--muted)] font-medium">MKM</span>
          <span style={{ color: m.mkmTone === 'green' ? 'var(--up)' : m.mkmTone === 'red' ? 'var(--down)' : 'var(--warn)' }}>{Number(m.mkm).toFixed(0)} {m.mkmRising ? '↑' : '↓'}</span>
        </span>
      )}
    </div>
  );
}

/** A horizontal meter: coloured zones, a marker at the value, the reading in words. */
function Meter({ label, value, min, max, zones, word, tip }: { label: string; value: number | null; min: number; max: number; zones: { to: number; color: string }[]; word: string; tip: string }) {
  const pct = (v: number) => `${((Math.max(min, Math.min(max, v)) - min) / (max - min)) * 100}%`;
  let from = min;
  return (
    /* One row per meter (owner, 1 Dec 2026: "this can be smaller"): label · value · bar · word. */
    <div className="mb-0.5 last:mb-0 flex items-center gap-2" title={`${tip}\n${word}`}>
      <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)] w-8 shrink-0">{label}</span>
      <span className="text-[11px] font-semibold tabular-nums w-11 shrink-0">{value == null ? '—' : value.toFixed(1)}</span>
      <div className="relative flex-1 min-w-0">
        <div className="relative h-1 rounded-full overflow-hidden bg-[var(--line)]">
          {zones.map((z, i) => { const l = pct(from); const w = `calc(${pct(z.to)} - ${l})`; from = z.to; return <span key={i} className="absolute inset-y-0" style={{ left: l, width: w, background: z.color }} />; })}
        </div>
        {value != null && <span className="absolute top-1/2 -translate-y-1/2 w-2 h-2 -ml-1 rounded-full border border-[var(--panel)] bg-[var(--text)] shadow" style={{ left: pct(value) }} />}
      </div>
      <span className="shrink-0 max-w-[118px] truncate text-right text-[10px] text-[var(--muted)]">{word}</span>
    </div>
  );
}

/* RMVE regime codes in words (owner, 1 Dec 2026: "CIL and others can be full word here"). */
/* Short word + arrow (owner, 1 Dec 2026: "COIL ↑ — use arrows for up or down"). */
/** ↑ green, ↓ red (owner, 1 Dec 2026: "color code accordingly"); no arrow → the regime's own tone. */

/** The Help list. Keep it in step with the key handler above. */
const HELP: [string, [string, string][]][] = [
  ['Chart', [['Type letters', 'Find a ticker'], ['65 then ⏎', 'Change timeframe'], ['↑ ↓', 'Next ticker, from list to list'], ['⌘ ↑ ↓', 'Candles bigger / smaller'], ['← →', 'Move the chart'], ['⇧ ↑ ↓', 'Switch chart tabs'], ['/', 'Indicators'], ['⇧ V', 'Volume Profile on / off'], ['Esc', 'Cancel or close']]],
  ['Trade', [['⇧ B', 'Buy'], ['⇧ S', 'Sell'], ['⇧ F', 'Flatten (close the position)'], ['⇧ L', 'Limit mode on / off'], ['⇧ X then click', 'Stop order at that price'], ['⇧ P', 'Protect: Smart STP, then up by candles'], ['⇧ 1 / 2 / 3', 'Peel 25 / 50 / 75 %, stop again for the rest'], ['⇧ T', 'Trailing stop on / off (last 2 candles)'], ['⇧ Q', 'Set hotkey shares']]],
  ['Draw', [['⌥ T', 'Trend line'], ['⌥ H', 'Horizontal line'], ['⌥ V', 'Vertical line'], ['⌥ F', 'Fib retracement'], ['Delete', 'Remove the selected drawing'], ['⌘ Z / ⇧⌘ Z', 'Undo / redo']]],
  ['More', [['⌥ A', 'Alert at a price'], ['⌥ W', 'Add or remove favorite'], ['⌥ R', 'Reset all charts'], ['⌥ L', 'Log scale'], ['⌥ P', 'Percent scale'], ['⌥ I', 'Flip the scale'], ['⌥ S', 'Save a picture']]],
];

function IconBolt() {
  return <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M13 3 5 13.5h6L10 21l9-11.5h-6.5z" /></svg>;
}

function IconAutoHide() {
  return <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 9l-2 3 2 3M17 9l2 3-2 3" /></svg>;
}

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

/** `clear`: the title starts past the column's pin button, which sits over its corner. */
function Section({ title, children, clear = false }: { title: React.ReactNode; children: React.ReactNode; clear?: boolean }) {
  return (
    <section className="px-4 py-4 border-b border-[var(--line)] text-[12px] leading-[1.55]">
      <h3 className={`mb-2.5 h-[16px] text-[10px] leading-[16px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)] ${clear ? 'md:pl-4' : ''}`}>{title}</h3>
      {children}
    </section>
  );
}

/* A section that folds to a short form (owner, 2 Dec 2026: "collapsable but with summary"). Open or folded is remembered in
   this browser; the server always draws it open, so the page hydrates cleanly. */
const foldSubs = new Set<() => void>();
const onFold = (f: () => void) => { foldSubs.add(f); return () => { foldSubs.delete(f); }; };
function FoldSection({ id, title, short, summary, children }: { id: string; title: string; short: string; summary: React.ReactNode; children: React.ReactNode }) {
  const open = useSyncExternalStore(onFold, () => { try { return localStorage.getItem(id) !== '0'; } catch { return true; } }, () => true);
  const toggle = () => { try { localStorage.setItem(id, open ? '0' : '1'); } catch { /* storage off */ } foldSubs.forEach(f => f()); };
  return (
    <section className="px-4 py-2.5 border-b border-[var(--line)] text-[12px] leading-[1.55]">
      <button onClick={toggle} aria-expanded={open} className={`flex w-full items-baseline gap-2 text-left outline-none ${open ? 'mb-1' : ''}`}>
        <h3 className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">{open ? title : short}</h3>
        {!open && <span className="ml-auto flex min-w-0 items-baseline gap-2.5 overflow-hidden whitespace-nowrap text-[10px] text-[var(--muted)] tabular-nums">{summary}</span>}
        <span className={`${open ? 'ml-auto' : ''} shrink-0 text-[10px] text-[var(--faint)] transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
      </button>
      {open && children}
    </section>
  );
}

/** A side column that hides off-screen and slides out when the pointer reaches its edge of the window, like the
 *  macOS Dock (owner, 1 Dec 2026), or sits docked when pinned. Phones keep it in the normal flow. */
function DockAside({ side, pinned, onPin, widthCls, className = '', footer, children }: {
  side: 'left' | 'right'; pinned: boolean; onPin: () => void; widthCls: string; className?: string; footer?: React.ReactNode; children: React.ReactNode;
}) {
  // With a footer (the order ticket) the column itself stays put and only the part above it scrolls; phones keep one flow.
  const scroll = footer ? 'overflow-y-auto md:flex md:flex-col md:overflow-hidden overscroll-contain' : 'overflow-y-auto overscroll-contain';
  const body = footer ? <><div className="md:flex-1 md:min-h-0 md:overflow-y-auto overscroll-contain">{children}</div>{footer}</> : children;
  const [shown, setShown] = useState(false);
  const shownRef = useRef(false);
  shownRef.current = shown;
  const asideRef = useRef<HTMLElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const later = (v: boolean, ms: number) => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { timer.current = null; setShown(v); }, ms); };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  /* Open on the pointer's position, not a strip it has to rest on (owner, 1 Dec 2026: "sides don't pop out" —
     a quick flick to the screen edge crossed an 8 px strip, or left the window, before it fired). Opens at once
     within 6 px of this edge, or when the pointer leaves the window through it; desktop widths only. */
  useEffect(() => {
    if (pinned) return;
    const open = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } setShown(true); };
    /* Touch screens send copies of mouse events after taps and swipes, which popped the column out on its own
       (owner, 1 Dec 2026, iPad). Only a real mouse or trackpad opens it at the edge; a finger uses the edge tab. */
    let mouse = !window.matchMedia('(pointer: coarse)').matches;
    const onPtr = (e: PointerEvent) => { mouse = e.pointerType === 'mouse'; };
    const nearEdge = (x: number, pad: number) => (side === 'left' ? x <= pad : x >= window.innerWidth - pad);
    /* Hide from the pointer's position too (owner, 1 Dec 2026: "sidebars get stuck"): a column opened by a flick
       past the edge, or by leaving the window, never saw a mouseleave when the pointer came back elsewhere. Now any
       move that lands clear of the open column (8 px slack) hides it after 0.25 s, however the pointer got there. */
    /* iPad (any touch screen): Safari sends stray mouse events at x = 0, e.g. when the trackpad cursor fades, which popped the LEFT
       column out by itself (owner, 1 Dec 2026, and again 3 Dec after a 0.15 s rest at the edge was asked for first). So there only a
       tap on the edge tab opens a column; the pointer can still close it. A desktop keeps the instant open. */
    const touchy = window.matchMedia('(any-pointer: coarse)').matches;
    const onMove = (e: MouseEvent) => {
      if (window.innerWidth < 768 || !mouse) return;
      if (e.clientX === 0 && e.clientY === 0) return;              // synthetic, carries no position
      if (!e.buttons && nearEdge(e.clientX, 6)) {
        if (!touchy) open();
        return;
      }
      if (!shownRef.current || touchy) return;   // iPad: the column stays until a tap outside it (owner, 21 Dec 2026)
      // Judge against where the column comes to rest, not its live box: mid-slide it is still partly off-screen,
      // and a move inward from the edge during those 0.2 s would read as "off the column" and shut it again.
      const el = asideRef.current, host = el?.offsetParent?.getBoundingClientRect();
      if (!el || !host) return;
      const r = el.getBoundingClientRect(), w = r.width;
      const left = side === 'left' ? host.left : host.right - w;
      const over = e.clientX >= left - 8 && e.clientX <= left + w + 8 && e.clientY >= r.top - 8 && e.clientY <= r.bottom + 8;
      if (over) { if (timer.current) { clearTimeout(timer.current); timer.current = null; } }
      else if (!timer.current) later(false, 250);
    };
    const onOut = (e: MouseEvent) => { if (!touchy && mouse && !e.relatedTarget && window.innerWidth >= 768 && nearEdge(e.clientX, 24)) open(); };
    // A tap outside the open column closes it (iPad), whether or not the browser also sends a mouse move.
    const onDown = (e: PointerEvent) => {
      if ((e.pointerType === 'mouse' && !touchy) || !shownRef.current) return;   // iPad trackpad clicks count too
      if (asideRef.current && !asideRef.current.contains(e.target as Node)) later(false, 0);
    };
    window.addEventListener('mousemove', onMove);
    document.addEventListener('mouseout', onOut);
    window.addEventListener('pointerdown', onPtr, true);
    window.addEventListener('pointermove', onPtr, true);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('mousemove', onMove); document.removeEventListener('mouseout', onOut);
      window.removeEventListener('pointerdown', onPtr, true); window.removeEventListener('pointermove', onPtr, true);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [pinned, side]);
  const pin = (
    <button onClick={onPin} title={pinned ? 'Unpin — hide until the pointer reaches this edge' : 'Pin — keep this column open'} aria-pressed={pinned}
      className={`absolute top-1.5 ${side === 'left' ? 'right-1.5' : 'left-1.5'} z-10 w-6 h-6 grid place-items-center rounded-md text-[12px] outline-none ${pinned ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--faint)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
      <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round"><path d="M12 17v5M8 3h8l-1 6 3 3H6l3-3-1-6z" /></svg>
    </button>
  );
  if (pinned) {
    return <aside className={`relative shrink-0 ${widthCls} bg-[var(--panel)] ${scroll} ${className}`}>{pin}{body}</aside>;
  }
  // Written out in full: Tailwind cannot see a class built by concatenation.
  const mdEdge = side === 'left' ? 'md:left-0' : 'md:right-0';
  const off = side === 'left' ? 'md:-translate-x-full' : 'md:translate-x-full';
  return (
    <>
      <aside ref={asideRef} onMouseEnter={() => { if (!shownRef.current && window.matchMedia('(any-pointer: coarse)').matches) return; if (timer.current) { clearTimeout(timer.current); timer.current = null; } setShown(true); }} onMouseLeave={() => { if (!window.matchMedia('(any-pointer: coarse)').matches) later(false, 300); }}
        className={`relative md:absolute md:inset-y-0 ${mdEdge} md:z-50 shrink-0 ${widthCls} bg-[var(--panel)] ${scroll} md:shadow-[0_0_40px_-8px_rgba(0,0,0,0.6)] md:transition-transform md:duration-200 md:ease-out ${shown ? 'md:translate-x-0' : off} ${className}`}>
        {pin}{body}
      </aside>
      {/* A finger can't hover at the screen edge (iPad), so a hidden column leaves a small tab to tap; a tap
          anywhere else closes it again through the move check above. */}
      {!shown && (
        <button onClick={() => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } setShown(true); }} aria-label={`Show the ${side} column`}
          className={`hidden md:grid absolute top-1/2 -translate-y-1/2 ${side === 'left' ? 'left-0 rounded-r-md' : 'right-0 rounded-l-md'} z-40 w-3 h-14 place-items-center bg-[var(--raise)] border border-[var(--line)] text-[var(--faint)] hover:text-[var(--text)]`}>
          <span className="block w-0.5 h-6 rounded bg-current" />
        </button>
      )}
    </>
  );
}

function Stat({ label, tip, children, tight = false }: { label: string; tip: string; children: React.ReactNode; tight?: boolean }) {
  return (
    <div title={tip} className={`rounded-lg bg-[var(--raise)] ${tight ? 'px-1.5' : 'px-2.5'} py-2 min-w-0`}>
      <div className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">{label}</div>
      <div className="mt-0.5 text-[14px] font-semibold tabular-nums whitespace-nowrap">{children}</div>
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
