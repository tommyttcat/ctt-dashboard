'use client';

/* components/phone/PhoneApp.tsx — TapeDeck on the phone, the app at /tapedeck/phone (owner, 2 Dec 2026: "something I can look at when I'm on my
 * phone… only need to see one chart at a time"). Six screens built from the big chart's own parts:
 *   Market  QQQ / SPY dots, Market, Sectors       Movers  Top Catalysts, Top Movers, $Vol Summary       Favorites
 *   Chart   one chart (VPCI Day Trader Mobile), scans, RS, stage, newest headline, Qty · Buy · Sell · Stop · Flatten sent from here (no RMVE)
 *   Trades  account, positions, ticket, orders (everything asks first: ./confirm)
 *   Alerts  Sum Alerts, Econ Events, Earnings, Large Orders, price alerts
 * Every screen stays mounted, so going back keeps its place and the chart is ready. Order lines move with a double-tap and drag (confirm sheet first).
 * Cost: one chart's polling, and the dashboard's cards and scan tables (28 Dec 2026), all from edge-cached routes. */

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTheme } from '@/components/ThemeProvider';
import ChartPane, { IconSearch, PALETTE, createPaneBus, fmt, tfOf, type PaneInfo, type Tf, type Toggles, type Tool } from '@/components/chart/ChartPane';
import type { StudyInst } from '@/components/chart/studiesUi';
import { SettingsDialog } from '@/components/chart/studiesUi';
import type { Looks } from '@/lib/chart/look';
import { useDeskFeed } from '@/lib/chart/deskFeed';
import { FlagIcon, FlagMenu, useFavorites } from '@/components/chart/favorites';
import Watchlists, { CardsHarvester } from '@/components/chart/Watchlists';
import BreadthPane from '@/components/chart/BreadthPane';
import dynamic from 'next/dynamic';
import { ActiveChartProvider, ChartPickCtx, PlanPickCtx } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import { usePadSquawk } from '@/components/chart/SquawkControls';
import TradePanel, { rthNow } from '@/components/chart/TradePanel';
import { getAcct, subscribeBroker, type BrokerState } from '@/lib/chart/brokerBus';
import { BROKER_NAME, bq, brokerFetch, getBroker, getTabBroker, hotTargets, readAccount, serverTabBroker, setTabBroker, subscribeBroker as subscribeBrokerPick, type BrokerId, type TabBroker } from '@/lib/chart/brokerSel';
import { getQty, setQty as keepQty } from '@/lib/chart/hotQty';
import { matchStops, planSmartStop, sharesFirst, workingStop } from '@/lib/chart/smartStop';
import { limitFromLast } from '@/lib/alpaca';
import { ListingsBody } from '@/components/chart/NewListings';
import EconBody from '@/components/chart/EconPane';
import EarningsBody from '@/components/chart/EarningsPane';
import LargeOrdersBody from '@/components/chart/LargeOrdersPane';
import ControlRead from '@/components/chart/ControlRead';
import { isMarketSym, MARKET_MOBILE } from '@/lib/chart/vpciMarket';
import { EM_SYMS } from '@/lib/chart/expectedMove';
import { sampleListings, watchListings } from '@/lib/chart/newListings';
import { VPCI_TONE_COLOR } from '@/lib/chart/vpci';
import { peelQty } from '@/lib/broker/peel';
import type { AlertStore } from '@/lib/chart/drawings';
import { AlertToasts, useAlertFiring } from '@/components/chart/AlertToasts';
import { useDeskAlerts } from '@/components/chart/useDeskAlerts';
import { LastTenStrip, TEST_EVENT } from '@/components/chart/CloseBreak';
import { ConfirmHost, ask } from './confirm';
import TickerStrip from './TickerStrip';

/** Wall clock for order bookkeeping in event handlers (kept out of render by name for the React compiler's purity check). */
const clockMs = () => Date.now();
type Tab = 'market' | 'favs' | 'movers' | 'chart' | 'news' | 'trades' | 'alerts';
/* News = the desktop News tab's feed (owner, 19 Dec 2026: "news on the phone should match news on the Desktop"): mounted only while
   the tab shows, fetched when it opens (the same edge-cached routes as /news, flat in users). Replaces the phone's own two lists. */
const NewsFeed = dynamic(() => import('@/components/NewsPage'), { ssr: false });
const DeskPage = dynamic(() => import('@/components/chart/DeskPage'), { ssr: false });   // the Trading Desk, a switch on News (owner, 26 Dec 2026)

// Tab order (owner, 19 Dec 2026): Chart, Favorites, Market, Movers, TD (Trading Desk, with News on its switch; owner, 26 Dec 2026), Alerts, Trades.
const TABS: [Tab, string, React.ReactNode][] = [
  ['chart', 'Chart', <path key="c" d="M7 4v3m0 8v5M5 7h4v8H5zM17 3v4m0 6v6M15 7h4v6h-4z" />],
  ['favs', 'Favorites', <path key="f" d="M12 4l2.5 5.1 5.6.8-4 4 1 5.6-5.1-2.7-5.1 2.7 1-5.6-4-4 5.6-.8z" />],
  ['market', 'Market', <path key="a" d="M3 12h4l3-8 4 16 3-8h4" />],
  ['movers', 'Movers', <path key="b" d="M4 17l6-6 4 4 6-8M15 7h5v5" />],
  ['news', 'TD', <path key="n" d="M4 7l1.5 1.5L8 6M4 13l1.5 1.5L8 12M4 19l1.5 1.5L8 18M11 7h9M11 13h9M11 19h9" />],
  ['alerts', 'Alerts', <path key="e" d="M6 16V11a6 6 0 0112 0v5l2 2H4zM10 20h4" />],
  ['trades', 'Trades', <path key="d" d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" />],
];
const TFS: Tf[] = ['1m', '3m', '5m', '15m', '45m', '65m', 'D', 'W'];
/* VPCI's full Day Trader profile, as on the desktop strip, on two rows of 6 (owner, 19 Dec 2026: "yes, two rows with MKM";
   was Day Trader Mobile's 7). */
/* One row of 10 in the owner's order, TRD and VM dropped (owner, 19 Dec 2026: "ditch TRD and VM. try and fit it in one row but have it ordered like this"). */
const VPCI_KEYS = ['CHG%', 'VTR', 'MF', 'MKM', 'RVOL', 'VOL', '$VOL', 'CNF', 'MST', 'RHY'];
/* Widths that fit the longest real values at 375 pt: "-12.34%" 42 px, "234.8M" 38 px, the rest 30 px or less. */
const VPCI_FR: Record<string, number> = { 'CHG%': 1.33, VOL: 1.2, '$VOL': 0.97 };
/* VOL and $VOL to one decimal on the phone ("234.82M" → "234.8M"; owner, 19 Dec 2026). */
const oneDp = (k: string, t: string) => (k === 'VOL' || k === '$VOL') ? t.replace(/^(\d+\.\d+)([KMB])$/, (_, n: string, u: string) => `${Number(n).toFixed(1)}${u}`) : t;
const TOGGLES: Toggles = { clouds: true, or: true, rmve: false, rmv: false, brief: false, vol: true, bdrd: true, vpci: true, gaps: true, bounce: true, closeBreak: true, book: true, gex: true, orb: true, range: true };
/* The indicators on the owner's desktop SOXL 3m chart (owner, 4 Dec 2026: "the indicators on soxl I want on the cell"): the
   phone's set until the desktop saves one (api/admin/chart/phone-setup). */
const PHONE_STUDIES: StudyInst[] = [
  { uid: 'p-ema', id: 'ema', inputs: { on1: true, len: 10, on2: true, len2: 21, on3: false, len3: 50, on4: false, len4: 200, src: 'close' },
    look: { ma: { c: '#8cff00', a: 55, w: 1 }, ma2: { c: '#e9f81b', a: 55, w: 1 } } },
  { uid: 'p-310', id: 'ctt-310', inputs: { src: 'close', fast: 3, slow: 10, sig: 16, pull: 2 } },
  { uid: 'p-vwap', id: 'vwap', inputs: { src: 'hlc3', bands: false, mult1: 1, mult2: 2 } },
  { uid: 'p-bb', id: 'bb', inputs: { len: 20, maType: 'SMA', src: 'close', mult: 2 } },
  { uid: 'p-macdx', id: 'ctt-macdx', inputs: { fast: 3, slow: 10, signal: 16 } },
];
const PHONE_LOOK: Looks = { c0u: { a: 10 }, c0d: { a: 10 }, c1u: { a: 10 }, c1d: { a: 10 }, c2u: { a: 10 }, c2d: { a: 10 } };   // the clouds' shade
const NONE: string[] = [];
const noop = () => {};
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const read = (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } };
const ALERT_TABS = [['sum', 'Sum'], ['econ', 'Econ'], ['earnings', 'Earnings'], ['orders', 'Orders'], ['control', 'Control'], ['price', 'Price']] as const;

const subLand = (f: () => void) => { const m = window.matchMedia('(orientation: landscape) and (max-height: 520px)'); m.addEventListener('change', f); return () => m.removeEventListener('change', f); };
const getLand = () => window.matchMedia('(orientation: landscape) and (max-height: 520px)').matches;

export default function PhoneApp() {
  const { theme } = useTheme();
  const pal = PALETTE[theme === 'light' ? 'light' : 'dark'];
  const [ready, setReady] = useState(false);
  const [fixture, setFixture] = useState(false);
  const [tab, setTabRaw] = useState<Tab>('market');
  const [newsView, setNewsView] = useState<'news' | 'desk'>('desk');   // the tab always opens on the Desk (owner, 26 Dec 2026)
  const [planFor, setPlanFor] = useState<{ s: string; n: number } | null>(null);   // PLAT on the chart (owner, 26 Dec 2026)
  useDeskFeed(ready && !fixture);   // the Desk's list stays current while the app is open
  const [sym, setSymRaw] = useState('SPY');
  const [tf, setTfRaw] = useState<Tf>('5m');
  const [drawOn, setDrawOn] = useState(false);
  const [flow, setFlow] = useState(false);   // Flow mode (lib/chart/flow; owner, 2 Jan 2027), kept on this phone
  useEffect(() => { setFlow(read('ctt_chart_flow', '0') === '1'); }, []);
  const [drawTool, setDrawTool] = useState<Tool>('none');
  const [qty, setQtyRaw] = useState('');   // the chart's fast Buy / Sell shares (below)
  const [wbQty, setWbQtyRaw] = useState('');   // TS+WB: Webull's shares (TradeStation's are `qty`)
  /* The chart's indicators, synced from the desktop (api/admin/chart/phone-setup; owner, 4 Dec 2026). Read when the app opens
     and each time it comes back to the front; until something is saved, the built-in SOXL set. */
  type Setup = { sym: string; tf: string; studies: StudyInst[]; look: Looks; toggles: Toggles };
  const [sets, setSets] = useState<Setup[]>([]);
  useEffect(() => {
    if (!ready || fixture) return;
    const load = () => fetch('/api/admin/chart/phone-setup', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => {
      const raw: Record<string, unknown>[] = Array.isArray(j?.sets) ? j.sets : j && Array.isArray(j.studies) ? [j] : [];
      const ok = raw.filter(x => Array.isArray(x.studies) && x.toggles && typeof x.toggles === 'object')
        .map(x => ({ sym: String(x.sym ?? ''), tf: String(x.tf ?? ''), studies: x.studies as StudyInst[], look: (x.look ?? {}) as Looks, toggles: { ...TOGGLES, ...(x.toggles as Partial<Toggles>) } }));
      if (ok.length) setSets(ok);
    }).catch(() => {});
    load();
    const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [ready, fixture]);
  /* The desktop chart showing this ticker (same timeframe first); else one on this timeframe; else the first; else the built-in set. */
  /* A ticker with no desktop chart of its own takes a STOCK chart's set (owner, 19 Dec 2026: ANT 3m fell back to the QQQ 45m set,
     a lone 21 EMA, "where are the 10 and 50 ema along with VWAP?"): same timeframe first, then an intraday one, then any. */
  const base = useMemo(() => {
    const u = sym.toUpperCase(), stock = sets.filter(x => !isMarketSym(x.sym)), intraday = (x: Setup) => x.tf !== 'D' && x.tf !== 'W';
    return sets.find(x => x.sym === u && x.tf === tf) ?? sets.find(x => x.sym === u)
      ?? (isMarketSym(u) ? sets.find(x => x.tf === tf) : stock.find(x => x.tf === tf) ?? stock.find(intraday) ?? stock[0]) ?? sets[0]
      ?? { studies: PHONE_STUDIES, look: PHONE_LOOK, toggles: TOGGLES };
  }, [sets, sym, tf]);
  /* Indicators edited on the phone (owner, 19 Dec 2026: "I cant edit indicators on the phone"): kept on this phone, per ticker,
     over the desktop's set (localStorage, no server writes). Remove them all to go back to the desktop's. */
  const [mine, setMine] = useState<Record<string, { studies: StudyInst[]; look?: Looks }>>({});
  const setup = useMemo(() => { const o = mine[sym.toUpperCase()]; return o ? { ...base, studies: o.studies } : base; }, [base, mine, sym]);
  const setPhoneStudies = useCallback((v: StudyInst[] | ((s: StudyInst[]) => StudyInst[])) => setMine(m => {
    const u = sym.toUpperCase(), cur = m[u]?.studies ?? base.studies, next = typeof v === 'function' ? v(cur) : v;
    const out = { ...m, [u]: { studies: next } };
    try { localStorage.setItem('ctt_phone_studies_v1', JSON.stringify(out)); } catch { /* storage off */ }
    return out;
  }), [sym, base]);
  const resetPhoneStudies = useCallback(() => setMine(m => { const out = { ...m }; delete out[sym.toUpperCase()]; try { localStorage.setItem('ctt_phone_studies_v1', JSON.stringify(out)); } catch { /* storage off */ } return out; }), [sym]);
  const [editingStudy, setEditingStudy] = useState<string | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    setFixture(process.env.NODE_ENV === 'development' && q.get('fixture') === '1');
    try { setMine(JSON.parse(localStorage.getItem('ctt_phone_studies_v1') || '{}')); } catch { /* storage off */ }
    const t = read('ctt_phone_tab', 'market') as Tab, s = (q.get('s') || read('ctt_phone_sym', 'SPY')).toUpperCase(), f = tfOf(read('ctt_phone_tf', '5m'));
    if (TABS.some(x => x[0] === t)) setTabRaw(t);
    if (SYM.test(s)) setSymRaw(s);
    if (f) setTfRaw(f);
    setReady(true);
  }, []);
  const setTab = useCallback((t: Tab) => { if (t === 'news') setNewsView('desk'); setTabRaw(t); save('ctt_phone_tab', t); }, []);
  const setTf = useCallback((t: Tf) => { setTfRaw(t); save('ctt_phone_tf', t); }, []);
  const go = useCallback((s: string) => {
    const v = s.trim().toUpperCase();
    if (!SYM.test(v)) { setFlash(`${v} is not a ticker`); return; }
    setSymRaw(v); save('ctt_phone_sym', v); setTab('chart');
  }, [setTab]);
  const planSym = useCallback((s: string) => { setPlanFor({ s, n: Date.now() }); setTab('news'); }, [setTab]);
  const land = useSyncExternalStore(subLand, getLand, () => false);
  const full = land && tab === 'chart';   // phone on its side: the chart fills the screen

  const [flash, setFlash] = useState<string | null>(null);
  /* Squawk from the Mac's TapeDeck over the same Wi-Fi (components/chart/squawkRelay), held here so it plays on every tab. */
  const squawk = usePadSquawk(m => setFlash(m));
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 3500); return () => clearTimeout(t); }, [flash]);
  /* Order results (owner, 19 Dec 2026: "the messaging after orders placed are too slow and take up valuable realestate … show TS
     check mark / WB checkmark in green"): one small strip at the top, "TS ✓ · WB ✓", gone in 1.5 s; a refusal stays 4 s with its
     reason, in red. It never takes a tap. */
  type Res = { tag: string; ok: boolean | null; m: string };
  const [res, setRes] = useState<Res[] | null>(null);
  useEffect(() => { if (!res || res.some(r => r.ok == null)) return; const t = setTimeout(() => setRes(null), res.every(r => r.ok) ? 1500 : 4000); return () => clearTimeout(t); }, [res]);
  /* What this phone just bought or sold, per broker and ticker, for 90 s: a Stop pressed before the broker's positions list posts the
     fill still finds the position (the broker checks it again before it places anything). */
  const justSent = useRef(new Map<string, { qty: number; price: number; at: number }>());

  // ---- favorites and the coloured lists (the same ones as the big chart)
  const { favorites: favs, flags, toggleFav, setFlag, sections: favSections, order: favOrder, looseAfter: favLoose } = useFavorites(ready, fixture, setFlash);
  const [flagOpen, setFlagOpen] = useState(false);
  useEffect(() => { setFlagOpen(false); }, [sym, tab]);

  // ---- price alerts
  const [alerts, setAlerts] = useState<AlertStore>({ alerts: [], fired: [] });
  const alertHits = useAlertFiring(alerts, setAlerts, fixture, ready);   // pop-up + bell while the app is open (lib/chart/alertWatch)
  const deskHits = useDeskAlerts(ready && !fixture);   // the Trading Desk's names: broke out, failed, new, news (owner, 29 Dec 2026)
  useEffect(() => {
    if (!ready || fixture) return;
    fetch('/api/admin/chart/alerts').then(r => (r.ok ? r.json() : null)).then(j => { if (j) setAlerts(j); }).catch(() => {});
  }, [ready, fixture]);
  const [alertPx, setAlertPx] = useState('');
  /* Any ticker, from the form below or the chart's "+" on the price scale (owner, 10 Dec 2026). */
  const addAlertFor = useCallback((s: string, price: number, now: number) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: [...a.alerts, { id: String(Date.now()), s, price, dir: price >= now ? 'above' : 'below', email: '', createdAt: new Date().toISOString() }] })); return; }
    fetch('/api/admin/chart/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s, price, now }) })
      .then(r => r.json()).then(j => { if (j.alerts) { setAlerts(j); setAlertPx(''); setFlash(`Alert set: ${s} ${price >= now ? '↑' : '↓'} ${price}`); } else setFlash(j.error ?? 'Could not save the alert'); }).catch(() => setFlash('Could not save the alert'));
  }, [fixture, setFlash]);
  const addAlert = (price: number, now: number) => addAlertFor(sym, price, now);
  const delAlert = (id: string) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: a.alerts.filter(x => x.id !== id) })); return; }
    fetch(`/api/admin/chart/alerts?id=${id}`, { method: 'DELETE' }).then(r => r.json()).then(j => { if (j.alerts) setAlerts(j); }).catch(() => {});
  };
  useEffect(() => { if (!ready) return; if (fixture) { sampleListings(Date.now()); return; } return watchListings(); }, [ready, fixture]);

  // ---- the chart
  const [bus] = useState(createPaneBus);
  const [info, setInfo] = useState<PaneInfo | null>(null);
  const pi = info && info.sym === sym ? info : null;
  const up = pi?.chg == null || pi.chg >= 0;
  // QQQ: VPCI's Market Mobile (owner, 3 Dec 2026). SPY / QQQ add EM, how much of the expected move is used (owner, 11 Dec 2026).
  // EM stays only on the market set: the Day Trader rows are 6 + 6, and a 13th (blank since the chart dropped its EM cell, 14 Dec) sat alone.
  const vpciKeys = useMemo(() => { if (!isMarketSym(sym)) return VPCI_KEYS; return EM_SYMS.has(sym.toUpperCase()) ? [...MARKET_MOBILE, 'EM'] : MARKET_MOBILE; }, [sym]);
  const cells = useMemo(() => vpciKeys.flatMap(k => pi?.vpci?.find(c => c.key === k) ?? []), [pi?.vpci, vpciKeys]);

  // The next / previous stock, in the order the lists show them (both list screens stay mounted, so it is read off the page).
  const root = useRef<HTMLDivElement>(null);
  const at = useRef<{ list: string; t: string } | null>(null);
  const step = (dir: 1 | -1) => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('[data-wl-row]') ?? [])];
    if (!rows.length) return;
    const a = at.current;
    let i = a && a.t === sym ? rows.findIndex(r => r.dataset.wlRow === sym && r.dataset.wlList === a.list) : -1;
    if (i < 0) i = rows.findIndex(r => r.dataset.wlRow === sym);
    // A stock on two lists in a row: skip to the next different one.
    let n = i < 0 ? (dir > 0 ? 0 : rows.length - 1) : i + dir;
    while (i >= 0 && n >= 0 && n < rows.length && rows[n].dataset.wlRow === sym) n += dir;
    if (n < 0 || n >= rows.length) { setFlash(dir > 0 ? 'End of your lists' : 'Start of your lists'); return; }
    at.current = { list: rows[n].dataset.wlList ?? '', t: rows[n].dataset.wlRow! };
    go(rows[n].dataset.wlRow!);
  };
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [find, setFind] = useState<string | null>(null);   // typing a ticker
  // Search suggestions: the last eight looked at, then whatever is on your lists (read off the page, nothing fetched).
  const [recent, setRecent] = useState<string[]>([]);
  useEffect(() => {
    if (!ready) return;
    let old: string[] = [];
    try { const j = JSON.parse(read('ctt_phone_recent', '[]')); if (Array.isArray(j)) old = j; } catch { /* unreadable: start over */ }
    const next = [sym, ...old.filter(x => x !== sym)].slice(0, 8);
    setRecent(next); save('ctt_phone_recent', JSON.stringify(next));
  }, [ready, sym]);
  const matches = useMemo(() => {
    if (find == null) return [];
    if (!find) return recent.filter(x => x !== sym);
    const listed = [...(root.current?.querySelectorAll<HTMLElement>('[data-wl-row]') ?? [])].map(r => r.dataset.wlRow!);
    return [...new Set([find, ...[...recent, ...favs, ...listed].filter(x => x.startsWith(find))])].slice(0, 8);
  }, [find, recent, favs, sym]);
  const pick = (v: string) => { setFind(null); go(v); };


  /* Fast trades from the chart (owner, 9 Dec 2026: "it needs to be setup for faster trades", "something to set fast stops"): Buy, Sell
     and Stop go straight to the broker through the big chart's hotkey route (api/admin/broker/hotkey: its price check, market in
     hours, a limit off the last price outside them), each after the one confirm sheet; no trip to the Trades tab. Shares = this
     phone's hotkey count (lib/chart/hotQty). Stop = the big chart's Shift-P (lib/chart/smartStop planSmartStop): the first stop by
     the kind of trade, then candle by candle, never looser. */
  const setQty = (v: string) => { const c = v.replace(/[^0-9]/g, '').slice(0, 6); setQtyRaw(c); keepQty(sym, c); };
  const qtyRef = useRef<HTMLInputElement>(null);
  const brk = useRef<BrokerState>({ orders: [], positions: [] });
  useEffect(() => subscribeBroker(s => { brk.current = s; }), []);
  const piRef = useRef<PaneInfo | null>(null);
  useEffect(() => { piRef.current = pi; }, [pi]);
  const sentAt = useRef(0);
  /* Which broker the phone trades (owner, 10 Dec 2026: TradeStation and Webull; "I want it on the phone too": TS+WB sends Buy, Sell,
     Stop and Flatten to both, each with its own shares); the chip by Buy goes TS → WB → TS+WB. The Trades tab
     shows TradeStation's account in TS+WB. Every confirm sheet names the account(s). */
  const tabB = useSyncExternalStore(subscribeBrokerPick, getTabBroker, serverTabBroker), both = tabB === 'both';
  const broker = tabB === 'wb' ? 'wb' : 'ts';
  const syncQty = useCallback(() => { setQtyRaw(getQty(sym, getTabBroker() === 'wb' ? 'wb' : 'ts')); setWbQtyRaw(getQty(sym, 'wb')); }, [sym]);
  useEffect(() => subscribeBrokerPick(syncQty), [syncQty]);   // each broker keeps its own shares (lib/chart/hotQty); before the restore below
  /* Shares follow the ticker (owner, 21 Dec 2026): a new ticker on the chart reads its own count, here in render (not an effect). */
  const [qtySym, setQtySym] = useState<string | null>(null);
  if (ready && qtySym !== sym) { setQtySym(sym); setQtyRaw(getQty(sym, getTabBroker() === 'wb' ? 'wb' : 'ts')); setWbQtyRaw(getQty(sym, 'wb')); }   // each broker keeps its own shares (lib/chart/hotQty); before the restore below
  /* TS+WB is home (owner, 21 Dec 2026: "I want to always go back to both TS/WB"): the phone opens on it, and a TS-only or WB-only
     pick goes back to it after 3 s with no tap (owner, 22 Dec 2026: "3 seconds vs 5"). Any tap restarts it, so a buy and its stop stay on the broker picked. */
  const IDLE_BACK_MS = 3_000;
  useEffect(() => { setTabBroker('both'); }, []);
  const pickBroker = useCallback((b: TabBroker) => { setTabBroker(b); }, []);
  useEffect(() => {
    if (tabB === 'both') return;
    let t = setTimeout(() => setTabBroker('both'), IDLE_BACK_MS);
    const touch = () => { clearTimeout(t); t = setTimeout(() => setTabBroker('both'), IDLE_BACK_MS); };
    window.addEventListener('pointerdown', touch, true);
    return () => { clearTimeout(t); window.removeEventListener('pointerdown', touch, true); };
  }, [tabB]);
  const setWbQty = (v: string) => { const c = v.replace(/[^0-9]/g, '').slice(0, 6); setWbQtyRaw(c); keepQty(sym, c, 'wb'); };
  const acctOf = (b: BrokerId) => { const a = getAcct(); return b === getBroker() && a && a.startsWith(BROKER_NAME[b]) ? a : `${BROKER_NAME[b]} LIVE`; };
  const acctLine = () => (hotTargets().length > 1 ? 'TradeStation AND Webull (both LIVE)' : acctOf(getBroker()));
  /** One order per broker, at the same moment; one line back: "TS: … · WB: …" when there are two. */
  const hot = async (legs: { b: BrokerId; body: Record<string, unknown> }[], doing: string) => {
    if (clockMs() - sentAt.current < 1000) { setFlash('Wait a second between orders'); return; }
    sentAt.current = clockMs();
    void doing; setFlash(null);
    const tag = (b: BrokerId) => (b === 'wb' ? 'WB' : 'TS');
    setRes(legs.map(({ b }) => ({ tag: tag(b), ok: null, m: '' })));
    const rs = await Promise.all(legs.map(({ b, body }) => brokerFetch(bq('/api/admin/broker/hotkey', b), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json().then(j => ({ ok: r.ok && j?.ok !== false, m: String(j?.message || 'Not sent') })))
      .catch(() => ({ ok: false, m: 'Not sent — network error' })).then(x => ({ b, body, ...x }))));
    for (const r of rs) {
      if (!r.ok) continue;
      const k = `${r.b}:${r.body.symbol}`, was = justSent.current.get(k);
      if ((r.body.intent === 'buy' || r.body.intent === 'sell') && Number(r.body.qty) > 0)
        justSent.current.set(k, { qty: (r.body.intent === 'buy' ? 1 : -1) * Number(r.body.qty), price: Number(r.body.price) || 0, at: clockMs() });
      else if (r.body.intent === 'peel' && was) was.qty -= Math.sign(was.qty) * Number(r.body.n || 0);   // a peel shrinks what this phone remembers
    }
    setRes(rs.map(r => ({ tag: tag(r.b), ok: r.ok, m: r.ok ? '' : r.m.replace(/^WEBULL · /, '') })));
    window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500);
  };
  /** A broker's positions and orders: the Trades tab's copy for the one it shows (unless `fresh`), else a read. */
  const book = async (b: BrokerId, fresh: boolean): Promise<BrokerState | null> => {
    if (b === getBroker() && !fresh) return brk.current;
    /* A refused read is not "no position" (owner, 19 Dec 2026: stops "werent always firing" in TS+WB): Webull allows 2 position
       reads per 2 s, shared with the Trades tab's refresh right after an order, so a refused read is tried once more 1.1 s later. */
    const read = () => brokerFetch(bq(b === 'wb' ? '/api/admin/broker?fast=1' : '/api/admin/broker', b), { cache: 'no-store' }, true).then(x => (x.ok ? x.json() : null)).catch(() => null);
    let j = await read();
    if (!j || !Array.isArray(j.positions)) { await new Promise(r => setTimeout(r, 1100)); j = await read(); }
    if (!j || !Array.isArray(j.positions)) return null;
    return { positions: j.positions as BrokerState['positions'], orders: (j.orders ?? []) as BrokerState['orders'] };
  };
  /** The position as the broker shows it, or what this phone bought / sold in the last 90 s when the broker hasn't posted it yet. */
  const posOf = (b: BrokerId, bk: BrokerState, s: string) => {
    const pos = bk.positions.find(x => x.symbol === s);
    if (pos?.qty) return pos;
    const r = justSent.current.get(`${b}:${s}`);
    return r && clockMs() - r.at < 90_000 ? { symbol: s, qty: r.qty, avg: r.price || null } as BrokerState['positions'][number] : pos;
  };
  const tagOf = (b: BrokerId) => (hotTargets().length > 1 ? `${b === 'wb' ? 'WB' : 'TS'} ` : '');
  const fastTrade = async (side: 'buy' | 'sell') => {
    const s = sym, p = pi;
    if (!p || p.last == null) { setFlash(`${s} chart still loading`); return; }
    const two = hotTargets().length > 1;
    // TS+WB: each account with its own shares; one with none typed is skipped.
    const legs = hotTargets().map(b => ({ b, n: Number(b === 'wb' && two ? wbQty : qty) })).filter(x => Number.isInteger(x.n) && x.n > 0);
    if (!legs.length) { setFlash('Type the quantity first'); qtyRef.current?.focus(); return; }
    const held = two ? 0 : brk.current.positions.find(x => x.symbol === s)?.qty ?? 0;
    const what = side === 'buy' ? (held < 0 ? 'Buy to cover' : 'Buy') : (held > 0 ? 'Sell' : two ? 'Sell' : 'Sell short');
    const lim = rthNow() ? null : limitFromLast(p.last, side);
    const shares = legs.map(x => `${tagOf(x.b)}${x.n}`).join(' + ');
    if (!(await ask(`${what} ${shares} ${s}?`, [
      ['Order', lim == null ? 'Market' : `Limit ${lim.toFixed(2)} · extended hours`],
      ...legs.map(x => [`About${two ? ` ${x.b === 'wb' ? 'WB' : 'TS'}` : ''}`, `$${Math.round(p.last! * x.n).toLocaleString()}`] as [string, string]),
      ...(two && legs.length < 2 ? [['Skipped', `${legs[0].b === 'ts' ? 'Webull' : 'TradeStation'}: no shares typed`] as [string, string]] : []),
      ['Account', fixture ? 'Sample' : acctLine()],
    ], 'Send', side === 'sell'))) return;
    if (fixture) { setFlash(`Sample mode · ${what} ${shares} ${s} (not sent)`); return; }
    const now = piRef.current;
    if (now?.sym !== s || now.last == null) { setFlash('Ticker changed — not sent'); return; }
    await hot(legs.map(x => ({ b: x.b, body: { symbol: s, intent: side, qty: x.n, limit: false, price: now.last } })), `${what} ${shares} ${s}…`);
  };
  /* Flatten (owner, 9 Dec 2026): the big chart's ⇧F — cancels the ticker's open orders, then closes the whole position (at market
     in hours, a limit off the last price outside them). */
  const fastFlat = async () => {
    const s = sym, p = pi;
    const legs: { b: BrokerId; q: number; avg: number | null; working: number }[] = [];
    const unread: string[] = [];
    for (const b of hotTargets()) {
      let bk = await book(b, false);
      if (bk && !bk.positions.find(x => x.symbol === s)?.qty && !fixture && b === getBroker()) bk = await book(b, true);   // the Trades tab's copy is up to 15 s old
      if (!bk) { unread.push(b === 'wb' ? 'WB' : 'TS'); continue; }
      const pos = posOf(b, bk, s), q = fixture ? 100 : pos?.qty ?? 0;
      if (q) legs.push({ b, q, avg: pos?.avg ?? null, working: bk.orders.filter(o => o.symbol === s).length });
    }
    if (!legs.length) { setFlash(unread.length ? `Couldn't read ${unread.join(' + ')} — tap Flatten again` : `No ${s} position to flatten`); return; }
    const how = rthNow() ? 'at market' : 'with a limit (extended hours)';
    if (!(await ask(`Flatten ${s}?`, [
      ...legs.map(x => [`Position${hotTargets().length > 1 ? ` ${x.b === 'wb' ? 'WB' : 'TS'}` : ''}`, `${x.q > 0 ? 'Long' : 'Short'} ${Math.abs(x.q)}${x.avg ? ` @ ${x.avg.toFixed(2)}` : ''}${x.working ? ` · cancels ${x.working} order${x.working > 1 ? 's' : ''}` : ''}`] as [string, string]),
      ['Does', `${legs.some(x => x.q > 0) ? 'Sells' : 'Covers'} ${how}`],
      ['Account', fixture ? 'Sample' : acctLine()],
    ], 'Flatten', true))) return;
    if (fixture) { setFlash(`Sample mode · flatten ${s} (not sent)`); return; }
    const now = piRef.current, price = now?.sym === s ? now.last : p?.last ?? null;
    await hot(legs.map(x => ({ b: x.b, body: { symbol: s, intent: 'flatten', qty: Math.abs(x.q), limit: false, price } })), `Flattening ${s}…`);
  };
  const fastStop = async () => {
    const s = sym, p = pi;
    if (!p || p.last == null || !p.smart) { setFlash(`${s} chart still loading`); return; }
    const two = hotTargets().length > 1, notes: string[] = [];
    const legs: { b: BrokerId; q: number; had: number | null; avg: number | null; plan: Extract<ReturnType<typeof planSmartStop>, { ok: true }> }[] = [];
    let all: { b: BrokerId; name: string; qty: number; had: number | null; stopQty: number | null; avg: number | null; plan: ReturnType<typeof planSmartStop> }[] = [];
    for (const b of hotTargets()) {
      let bk = await book(b, false);
      if (bk && !bk.positions.find(x => x.symbol === s)?.qty && !fixture && b === getBroker()) bk = await book(b, true);   // just bought: the Trades tab's copy is up to 15 s old
      if (!bk) { notes.push(`${tagOf(b)}Couldn't read the account — tap Stop again`); continue; }
      const pos = posOf(b, bk, s);
      const q = fixture ? 100 : pos?.qty ?? 0, side = q < 0 ? 'short' as const : 'long' as const;
      const { at: had, qty: stopQty } = workingStop(q ? bk.orders.filter(o => o.symbol === s && o.side === (side === 'long' ? 'sell' : 'buy') && o.status !== 'pending_cancel') : [], side === 'long');
      all.push({ b, name: b === 'wb' ? 'WB' : 'TS', qty: q, had, stopQty, avg: pos?.avg ?? null, plan: planSmartStop({ smart: p.smart, side, last: p.last, avg: pos?.avg, had }) });
    }
    all = sharesFirst(all, p.last);   // shares off → this tap only puts them right, same price
    if (two) all = matchStops(all, p.last);   // one account without a stop takes the other's (owner, 15 Dec 2026)
    for (const { b, qty: q, had, avg, plan } of all) {
      if (!plan.ok) { notes.push(`${tagOf(b)}${plan.already ? `${s} ${plan.why}` : `No stop for ${s}: ${plan.why}`}`); continue; }
      if (!q) { notes.push(`${tagOf(b)}No ${s} position. A stop would go at ${plan.where}`); continue; }
      legs.push({ b, q, had, avg, plan });
    }
    if (!legs.length) { setFlash(notes.join(' · ')); return; }
    const fmt = (v: number) => (v < 1 ? v.toFixed(4) : v.toFixed(2));
    const first = legs[0].plan;
    if (!(await ask(`${legs.some(x => x.plan.fix) ? 'Fix stop shares:' : legs.some(x => x.had != null) ? 'Move stop' : 'Stop'} ${legs.map(x => `${tagOf(x.b)}${Math.abs(x.q)}`).join(' + ')} ${s} ${legs.some(x => x.plan.fix) ? 'at' : 'to'} ${legs.map(x => fmt(x.plan.r.stop)).filter((v, i, a) => a.indexOf(v) === i).join(' / ')}?`, [
      ['Why', first.where.slice(first.where.indexOf('(') + 1, -1)],
      ...legs.map(x => [`Now${two ? ` ${x.b === 'wb' ? 'WB' : 'TS'}` : ''}`, x.had != null ? `Stop at ${x.had.toFixed(2)}` : 'No stop'] as [string, string]),
      ['Away', `${first.r.pct.toFixed(2)}% from ${p.last.toFixed(2)}`],
      ...notes.map(n => ['Skipped', n] as [string, string]),
      ['Account', fixture ? 'Sample' : acctLine()],
    ], 'Set stop', false))) return;
    if (fixture) { setFlash(`Sample mode · stop ${s} at ${first.where} (not sent)`); return; }
    const now = piRef.current;
    if (now?.sym !== s || now.last == null) { setFlash('Ticker changed — not sent'); return; }
    await hot(legs.map(x => {
      const { r, kind } = x.plan;
      return { b: x.b, body: { symbol: s, intent: 'sl', at: r.stop, price: now.last, smart: { side: r.side, names: kind ? [`${kind}: ${r.names.join(' + ')}`] : r.names, atrs: r.atrs, pct: r.pct, tf: p.tf, avg: x.avg, qty: x.q } } };
    }), `Stop ${s}…`);
  };
  /* Peel (owner, 19 Dec 2026: "ditch the sell button and add Peel buttons … 25%, 50% and 75%. It peels that % to roundest share
     then enters new stop"): each account sells that share of its own position (lib/broker/peel rounding), then its stop goes back
     at the same price for the shares left; an account with no stop gets the Smart STP price. One confirm sheet, as for every order. */
  const fastPeel = async (pct: number) => {
    const s = sym, p = pi;
    if (!p || p.last == null || !p.smart) { setFlash(`${s} chart still loading`); return; }
    const two = hotTargets().length > 1, notes: string[] = [];
    const legs: { b: BrokerId; q: number; n: number; had: number | null; smartAt: number | null }[] = [];
    for (const b of hotTargets()) {
      let bk = await book(b, false);
      if (bk && !bk.positions.find(x => x.symbol === s)?.qty && !fixture && b === getBroker()) bk = await book(b, true);
      if (!bk) { notes.push(`${tagOf(b)}Couldn't read the account — tap P${pct} again`); continue; }
      const pos = posOf(b, bk, s), q = fixture ? 150 : pos?.qty ?? 0;
      if (!q) { notes.push(`${tagOf(b)}No ${s} position`); continue; }
      const side = q < 0 ? 'short' as const : 'long' as const;
      const had = bk.orders.find(o => o.symbol === s && o.side === (side === 'long' ? 'sell' : 'buy') && (o.type === 'stop' || o.type === 'stop_limit') && o.status !== 'pending_cancel')?.stop ?? null;
      const plan = had == null ? planSmartStop({ smart: p.smart, side, last: p.last, avg: pos?.avg, had: null }) : null;
      legs.push({ b, q, n: peelQty(q, pct), had, smartAt: plan && plan.ok ? plan.r.stop : null });
    }
    if (!legs.length) { setFlash(notes.join(' · ')); return; }
    const word = legs.every(x => x.q < 0) ? 'cover' : 'sell';
    if (!(await ask(`P${pct}: ${word} ${legs.map(x => `${tagOf(x.b)}${x.n}`).join(' + ')} ${s}?`, [
      ['Order', rthNow() ? 'Market' : `Limit off ${p.last.toFixed(2)} · extended hours`],
      ...legs.map(x => [`Left${two ? ` ${x.b === 'wb' ? 'WB' : 'TS'}` : ''}`, `${Math.abs(x.q) - x.n} of ${Math.abs(x.q)} · ${Math.abs(x.q) === x.n ? 'whole position' : x.had != null ? `stop stays ${x.had.toFixed(2)}` : x.smartAt != null ? `new stop ${x.smartAt.toFixed(2)} (Smart STP)` : 'no stop'}`] as [string, string]),
      ...notes.map(n => ['Skipped', n] as [string, string]),
      ['Account', fixture ? 'Sample' : acctLine()],
    ], `P${pct}`, true))) return;
    if (fixture) { setFlash(`Sample mode · P${pct} ${legs.map(x => `${tagOf(x.b)}${x.n}`).join(' + ')} ${s} (not sent)`); return; }
    const now = piRef.current;
    if (now?.sym !== s || now.last == null) { setFlash('Ticker changed — not sent'); return; }
    await hot(legs.map(x => ({ b: x.b, body: { symbol: s, intent: 'peel', pct, n: x.n, price: now.last, smartAt: x.smartAt } })), `P${pct} ${s}…`);
  };
  /* A dragged order line (owner, 15 Dec 2026: "how do I move the stop on the phone? it doesnt drag"): the big chart's drag, plus
     a confirm sheet. The lines are the shown broker's; in TS+WB a moved stop also moves Webull's stop on that ticker and side. */
  const moveOrder = useCallback(async (id: string, prices: { limit?: number; stop?: number }) => {
    const refresh = () => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); };
    const b = getBroker(), mine = brk.current.orders.find(x => x.id === id);
    const at = [prices.stop != null ? `stop ${prices.stop.toFixed(2)}` : '', prices.limit != null ? `limit ${prices.limit.toFixed(2)}` : ''].filter(Boolean).join(' · ');
    const isStop = !!mine && (mine.type === 'stop' || mine.type === 'stop_limit');
    const alsoWb = hotTargets().length > 1 && b !== 'wb' && prices.stop != null && isStop;
    const was = mine ? (isStop ? mine.stop : mine.limit) : null;
    if (!(await ask(`Move ${isStop ? 'stop' : 'order'}${mine ? ` ${mine.symbol}` : ''} to ${(prices.stop ?? prices.limit)!.toFixed(2)}?`, [
      ...(mine ? [['Order', `${mine.side === 'buy' ? 'Buy' : 'Sell'} ${mine.qty} ${mine.type.replace('_', ' ')}${was != null ? ` at ${was.toFixed(2)}` : ''}`] as [string, string]] : []),
      ['Moves to', at],
      ['Account', fixture ? 'Sample' : alsoWb ? 'TradeStation AND Webull (both LIVE)' : acctOf(b)],
    ], 'Move', false))) { refresh(); return; }   // not moved: the next read puts the line back
    if (fixture) { setFlash(`Sample mode · move to ${at} (not sent)`); return; }
    const patch = (to: BrokerId, oid: string, body: { limit?: number; stop?: number }) => brokerFetch(bq(`/api/admin/broker?id=${encodeURIComponent(oid)}`, to), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(r => r.json().then(j => (r.ok ? 'moved' : `not moved: ${j.error || 'the broker refused it'}`)), () => 'not moved — network error');
    setFlash(null); setRes([{ tag: b === 'wb' ? 'WB' : 'TS', ok: null, m: '' }, ...(alsoWb ? [{ tag: 'WB', ok: null, m: '' }] : [])]);
    const one = patch(b, id, prices);
    const wb: Promise<string | null> = !alsoWb ? Promise.resolve(null) : readAccount<{ orders?: BrokerState['orders'] }>('wb').then(j => {
      if (!j) return "couldn't read the account (busy) — NOT moved";
      const stops = (j.orders ?? []).filter(o => o.symbol === mine!.symbol && o.side === mine!.side && (o.type === 'stop' || o.type === 'stop_limit') && o.status !== 'pending_cancel');
      if (!stops.length) return 'no stop to move';
      return Promise.all(stops.map(o => patch('wb', o.id, o.type === 'stop_limit' && o.limit != null && o.stop != null
        ? { stop: prices.stop, limit: Math.round((o.limit + prices.stop! - o.stop) * 100) / 100 } : { stop: prices.stop }))).then(rs => rs.join(', '));
    });
    const [t, w] = await Promise.all([one, wb]);
    setRes([{ tag: b === 'wb' ? 'WB' : 'TS', ok: t === 'moved', m: t === 'moved' ? '' : t }, ...(w == null ? [] : [{ tag: 'WB', ok: /^moved/.test(w), m: /^moved/.test(w) ? '' : w }])]);
    refresh();
  }, [fixture]);
  const [alertTab, setAlertTab] = useState<(typeof ALERT_TABS)[number][0]>('sum');

  const screen = (t: Tab) => `absolute inset-0 ${tab === t ? '' : 'invisible pointer-events-none'}`;
  const scroll = 'overflow-y-auto overscroll-contain';

  return (
    <div ref={root} className="ctt-chart ctt-phone fixed inset-0 flex flex-col bg-[var(--bg)] text-[var(--text)] font-sans antialiased" style={{ ...(pal.vars as React.CSSProperties), paddingTop: full ? 0 : 'env(safe-area-inset-top)' }}
      onClickCapture={e => { const r = (e.target as HTMLElement).closest<HTMLElement>('[data-wl-row]'); if (r) at.current = { list: r.dataset.wlList ?? '', t: r.dataset.wlRow! }; }}>
      <AlertToasts hits={[...alertHits.hits, ...deskHits.hits]} dismiss={id => { alertHits.dismiss(id); deskHits.dismiss(id); }} onPick={go} phone />
      <LastTenStrip fixture={fixture} ready={ready} onPick={go} phone />
      {(() => { const inst = editingStudy ? setup.studies.find(x => x.uid === editingStudy) : null; return inst ? (
        <SettingsDialog key={inst.uid} inst={inst} onClose={() => setEditingStudy(null)}
          onSave={(inputs, look) => { setPhoneStudies(st => st.map(x => (x.uid === inst.uid ? { ...x, inputs, look } : x))); setEditingStudy(null); }} />
      ) : null; })()}
      <style>{`
        .ctt-phone{-webkit-tap-highlight-color:transparent;touch-action:manipulation}
        .ctt-phone [data-wl-row]{height:40px;font-size:12.5px}
        .ctt-phone input:not([type=checkbox]):not([type=color]),.ctt-phone select{font-size:16px!important;height:40px;border-radius:10px;-webkit-appearance:none;appearance:none}
        .ctt-phone select{padding-right:28px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='none' stroke='%238a93a6' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2.5 4.5 6 8l3.5-3.5'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center}
        .ctt-phone [data-ticket] label>span{display:block;margin-bottom:3px}
        .ctt-phone [data-ticket] button{min-height:36px}
        .ctt-phone .pos-rows button{min-height:32px}
      `}</style>
      {ready && (
        <div className="relative min-h-0 flex-1">
          {/* Market, Movers and Favorites are one list component, so the swipe order runs through both. */}
          <div className={`absolute inset-0 ${scroll} ${tab === 'market' || tab === 'favs' || tab === 'movers' ? '' : 'invisible pointer-events-none'}`}>
            {/* ATHI / ATLO with BRD Mom on top of Market (owner, 15 Dec 2026). Mounted only while Market shows, so it polls only then. */}
            {tab === 'market' && <TickerStrip fixture={fixture} />}
            {tab === 'market' && (
              <div className="flex h-[240px] flex-col border-b border-[var(--line)]">
                <BreadthPane id="phone-athi" sym="ATHI" tf="5m" active multi={false} onActivate={noop} pal={pal} fixture={fixture} phone />
              </div>
            )}
            <Watchlists phone show={tab === 'movers' || tab === 'favs' ? tab : 'market'} current={sym} onPick={go} fixture={fixture} favorites={favs} onRemoveFav={toggleFav} flags={flags} onUnflag={setFlag} sections={favSections} order={favOrder} looseAfter={favLoose} />
          </div>

          {/* ---- Chart ---- */}
          <div className={`${screen('chart')} flex flex-col`}>
            {!full && <>
              <div className="relative flex h-11 shrink-0 items-center gap-1 px-1"
                onTouchStart={e => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
                onTouchEnd={e => { const s = touch.current; touch.current = null; if (!s) return; const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y; if (Math.abs(dx) > 45 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1); }}>
                {find == null && <button onClick={() => step(-1)} aria-label="Previous stock" className="h-11 w-10 shrink-0 text-[22px] text-[var(--muted)]">‹</button>}
                {find == null ? (
                  <button onClick={() => setFind('')} aria-label={`${sym}, search for another ticker`} className="flex h-11 items-center gap-1.5 text-[18px] font-semibold">{sym}<span className="text-[var(--muted)] [&_svg]:h-[18px] [&_svg]:w-[18px]"><IconSearch /></span></button>
                ) : (
                  <form className="ml-1 min-w-0 flex-1" onSubmit={e => { e.preventDefault(); if (find) pick(find); else setFind(null); }}>
                    <input autoFocus value={find} onChange={e => setFind(e.target.value.toUpperCase().replace(/[^A-Z0-9.\-]/g, ''))} onBlur={() => setFind(null)} placeholder="Search ticker" aria-label="Search ticker" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go"
                      className="w-full rounded-lg bg-[var(--raise)] px-3 font-semibold outline-none" />
                  </form>
                )}
                {find == null && <>
                  <button onClick={() => setFlagOpen(v => !v)} aria-expanded={flagOpen} aria-label={`Lists for ${sym}`} className={`flex h-11 min-w-8 items-center justify-center gap-1 px-1 text-[17px] ${favs.includes(sym) ? 'text-[var(--warn)]' : 'text-[var(--faint)]'}`}>{favs.includes(sym) ? '★' : flags[sym] ? null : '☆'}{flags[sym] && <FlagIcon f={flags[sym]} size={13} />}</button>
                  {squawk.touch && (
                    <button onClick={squawk.tap} aria-pressed={squawk.playing} aria-label={squawk.asking ? 'Squawk connecting' : squawk.playing ? 'Stop the squawk' : 'Play the squawk from your Mac'}
                      title="Plays the squawk from your Mac’s TapeDeck (same Wi-Fi)"
                      className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${squawk.playing ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--muted)]'} ${squawk.asking ? 'animate-pulse' : ''}`}>
                      <svg viewBox="0 0 24 24" className="h-[18px] w-[18px]" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M4 10v4h4l5 4V6L8 10z" />{squawk.playing && <path d="M16 9a4 4 0 010 6M18.5 6.5a7.5 7.5 0 010 11" />}
                      </svg>
                    </button>
                  )}
                  <span className="ml-auto text-[16px] font-medium tabular-nums">{fmt(pi?.last)}</span>
                  {pi?.chg != null && <span className="ml-1.5 text-[13px] font-semibold tabular-nums" style={{ color: up ? 'var(--up)' : 'var(--down)' }}>{pi.chg >= 0 ? '+' : ''}{pi.chg.toFixed(2)}%</span>}
                </>}
                {find == null
                  ? <button onClick={() => step(1)} aria-label="Next stock" className="h-11 w-10 shrink-0 text-[22px] text-[var(--muted)]">›</button>
                  : <button onClick={() => setFind(null)} className="h-11 shrink-0 px-2 text-[14px] text-[var(--accent)]">Cancel</button>}
                {flagOpen && find == null && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setFlagOpen(false)} />
                    <div className="absolute inset-x-2 top-full z-40"><FlagMenu big sym={sym} favorites={favs} flags={flags} toggleFav={toggleFav} setFlag={setFlag} onClose={() => setFlagOpen(false)} /></div>
                  </>
                )}
                {matches.length > 0 && (
                  <div className="absolute inset-x-2 top-full z-40 overflow-hidden rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-2xl">
                    {/* mousedown kept from the field, or it would lose focus and close before the tap lands */}
                    {matches.map(m => <button key={m} onMouseDown={e => e.preventDefault()} onClick={() => pick(m)} className="block h-11 w-full px-4 text-left text-[15px] font-medium [&+&]:border-t [&+&]:border-[var(--line)]">{m}</button>)}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 gap-1 px-2 pb-1.5">
                {TFS.map(t => <button key={t} onClick={() => setTf(t)} aria-pressed={tf === t} className={`h-8 flex-1 rounded-lg text-[13px] font-medium ${tf === t ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] text-[var(--muted)]'}`}>{t}</button>)}
                <button onClick={() => { setFlow(!flow); save('ctt_chart_flow', flow ? '0' : '1'); }} aria-pressed={flow} aria-label="Flow mode: trend, zones and breaks only"
                  className={`h-8 w-11 shrink-0 rounded-lg text-[12px] font-medium ${flow ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] text-[var(--muted)]'}`}>Flow</button>
                <button onClick={() => { setDrawOn(!drawOn); setDrawTool('none'); }} aria-pressed={drawOn} aria-label={drawOn ? 'Close the drawing tools' : 'Drawing tools'}
                  className={`h-8 w-9 shrink-0 rounded-lg text-[15px] ${drawOn ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] text-[var(--muted)]'}`}>✎</button>
              </div>
              {/* Drawing tools (owner, 19 Dec 2026: "simple drawing tools on the phone, but with the line, I want to measure time by bars
                  drawn"). Line = the info line: price change, bars and time between its two taps. Shared with the desktop chart. */}
              {drawOn && (
                <div className="flex shrink-0 items-center gap-1 px-2 pb-1.5">
                  {([['info', 'Line'], ['h', 'Level']] as const).map(([t, label]) => (
                    <button key={t} onClick={() => setDrawTool(drawTool === t ? 'none' : t)} aria-pressed={drawTool === t}
                      className={`h-8 flex-1 rounded-lg text-[13px] font-medium ${drawTool === t ? 'bg-[var(--accent)] text-white' : 'bg-[var(--raise)] text-[var(--text)]'}`}>{label}</button>
                  ))}
                  <span className="flex-[2] text-center text-[11px] leading-tight text-[var(--muted)]">Tap a drawing to move or delete it</span>
                  <button onClick={() => { setDrawOn(false); setDrawTool('none'); }} className="h-8 flex-1 rounded-lg bg-[var(--raise)] text-[13px] font-medium text-[var(--muted)]">Done</button>
                </div>
              )}
            </>}
            <div className="flex min-h-[200px] flex-1 flex-col">
              <ChartPane id="phone" sym={sym} tf={tf} active multi={false} phone
                onActivate={noop} onTfChange={(_, t) => setTf(t)} onInfo={setInfo}
                toggles={setup.toggles} studies={setup.studies} look={setup.look} setStudies={setPhoneStudies} onEditStudy={setEditingStudy} onOpenIndicators={noop}
                onResetStudies={mine[sym.toUpperCase()] ? resetPhoneStudies : undefined}
                chartType="candles" scaleMode="normal" autoScale ext flow={flow} magnet={false} drawHidden={false} tool={drawTool} setTool={setDrawTool} drawEdit={drawOn}
                pal={pal} light={theme === 'light'} fixture={fixture} alerts={alerts} addAlert={addAlertFor} delAlert={delAlert} brief={null}
                compares={NONE} setCompares={noop} bus={bus} syncCross={false} moveOrder={moveOrder} onPlan={planSym} />
            </div>
            {!full && (
              <div className={`shrink-0 max-h-[46%] ${scroll} border-t border-[var(--line)]`}>
                <div className="grid justify-between gap-x-0.5 gap-y-1 bg-[var(--raise)] px-1 pt-1.5 pb-1 text-center tabular-nums" style={{ gridTemplateColumns: isMarketSym(sym) ? `repeat(${vpciKeys.length}, auto)` : vpciKeys.map(k => `minmax(0, ${VPCI_FR[k] ?? 1}fr)`).join(' ') }}>   {/* market tickers: one row sized to its text (a ninth, EM, still fits); others: two even rows of 6 */}
                  {vpciKeys.map(k => { const c = cells.find(x => x.key === k); return (
                    <div key={k} className="min-w-0">   {/* no tap explainer (owner, 15 Dec 2026: "I dont need to see that data") */}
                      <div className={`${isMarketSym(sym) ? 'text-[9px] tracking-[0.04em]' : 'text-[8px] tracking-[0.02em]'} uppercase text-[var(--muted)]`}>{k}</div>
                      <div className={`truncate ${isMarketSym(sym) ? 'text-[12px]' : 'text-[11px] tracking-[-0.02em]'} font-light`} style={{ color: c ? VPCI_TONE_COLOR[c.tone] : 'var(--faint)' }}>{c ? oneDp(k, c.text) : '—'}</div>
                    </div>
                  ); })}
                </div>
                {/* Scans · RS · Float · News fold removed (owner, 19 Dec 2026: "I dont need it on the phone"). */}
                <div className="sticky bottom-0 flex items-center gap-1 bg-[var(--bg)] px-2 pb-1.5 pt-1">
                  {/* The ▾ fold is gone (owner, 21 Dec 2026: "get rid of the collapse buy sell buttons option … it will give more space"). */}
                    <button onClick={() => pickBroker(tabB === 'ts' ? 'wb' : tabB === 'wb' ? 'both' : 'ts')} aria-label={`Trading at ${both ? 'TradeStation and Webull' : BROKER_NAME[broker]} — tap to switch`} title="TS → WB → TS+WB"
                      className={`h-7 w-11 shrink-0 rounded-md px-0.5 ${both ? 'text-[10px]' : 'text-[11px]'} font-bold ${both ? 'bg-[var(--down)] text-white' : broker === 'wb' ? 'bg-[var(--warn)] text-black' : 'border border-[var(--line)] text-[var(--muted)]'}`}>{both ? 'TS+WB' : broker === 'wb' ? 'WB' : 'TS'}</button>
                    <input ref={qtyRef} inputMode="numeric" enterKeyHint="done" value={qty} onChange={e => setQty(e.target.value)} placeholder={both ? 'TS' : 'Qty'} aria-label={both ? 'TradeStation quantity' : 'Quantity'} style={{ height: 28, borderRadius: 6 }}
                      className={`h-7 ${both ? 'w-9' : 'w-14'} shrink-0 rounded-md border border-[var(--line)] bg-[var(--raise)] px-0.5 text-center text-[12px] tabular-nums outline-none focus:border-[var(--accent)]`} />
                    {both && <input inputMode="numeric" enterKeyHint="done" value={wbQty} onChange={e => setWbQty(e.target.value)} placeholder="WB" aria-label="Webull quantity" style={{ height: 28, borderRadius: 6 }}
                      className="h-7 w-9 shrink-0 rounded-md border border-[var(--warn)] bg-[var(--raise)] px-0.5 text-center text-[12px] tabular-nums outline-none focus:border-[var(--accent)]" />}
                    <button onClick={() => fastTrade('buy')} className="h-7 min-w-0 flex-1 rounded-md bg-[var(--up)] text-[11px] font-semibold text-white">Buy</button>
                    {/* Peel in place of Sell (owner, 19 Dec 2026): sell 25 / 50 / 75 % of the position, then the stop again for the rest. */}
                    {[25, 50, 75].map(v => (
                      <button key={v} onClick={() => fastPeel(v)} title={`Sell ${v}% of the position, then the stop again for the rest`} className="h-7 min-w-0 flex-1 rounded-md bg-[var(--down)] text-[11px] font-semibold text-white">P{v}</button>
                    ))}
                    <button onClick={fastStop} title="Set or tighten the stop (the big chart's Shift-P)" className="h-7 min-w-0 flex-1 rounded-md border border-[var(--warn)] text-[11px] font-semibold text-[var(--warn)]">Stop</button>
                    <button onClick={fastFlat} title="Cancel this ticker's orders and close the position (the big chart's Shift-F)" className="h-7 min-w-0 flex-1 rounded-md bg-[var(--raise)] border border-[var(--line2)] text-[11px] font-semibold">Flat</button>
                </div>
              </div>
            )}
          </div>

          {/* ---- News ---- */}
          <div className={`${screen('news')} ${scroll}`}>
            {tab === 'news' && (
              <div role="tablist" className="flex gap-2 px-3 pt-3">
                {([['desk', 'Trading Desk'], ['news', 'News']] as const).map(([k, name]) => (
                  <button key={k} role="tab" aria-selected={newsView === k} onClick={() => setNewsView(k)} className={`h-9 flex-1 rounded-lg text-[13px] font-medium ${newsView === k ? 'bg-[var(--raise)] text-[var(--text)]' : 'text-[var(--muted)]'}`}>{name}</button>
                ))}
              </div>
            )}
            {tab === 'news' && (newsView === 'desk' ? <div className="p-3"><DeskPage onPick={go} planFor={planFor} fixture={fixture} /></div> : fixture
              ? <p className="p-8 text-center text-[var(--muted)]">News (live data only — not in sample mode).</p>
              : <div className="p-3"><PlanPickCtx.Provider value={planSym}><ChartPickCtx.Provider value={go}><WatchlistProvider><ActiveChartProvider><NewsFeed embedded compact /></ActiveChartProvider></WatchlistProvider></ChartPickCtx.Provider></PlanPickCtx.Provider></div>)}
          </div>

          {/* ---- Trades ---- */}
          <div className={`${screen('trades')} ${scroll}`}>
            <div className="pos-rows flex min-h-full flex-col px-4 pt-3 pb-4 text-[12px] leading-[1.55]">
              <TradePanel sym={sym} last={pi?.last ?? null} fixture={fixture} onPick={go} ask={ask} onBroker={pickBroker} />
            </div>
          </div>

          {/* ---- Alerts ---- */}
          <div className={`${screen('alerts')} flex flex-col`}>
            <div className="flex shrink-0 gap-1 px-2 py-2">
              {ALERT_TABS.map(([k, n]) => <button key={k} onClick={() => setAlertTab(k)} aria-pressed={alertTab === k} className={`h-9 flex-auto rounded-lg px-1 text-[12px] font-medium ${alertTab === k ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] text-[var(--muted)]'}`}>{n}</button>)}
            </div>
            <div className={`min-h-0 flex-1 ${scroll} text-[12.5px] leading-[1.8]`}>
              {alertTab === 'sum' ? <ListingsBody onPick={go} /> : alertTab === 'econ' ? <EconBody fixture={fixture} /> : alertTab === 'earnings' ? <EarningsBody current={sym} onPick={go} fixture={fixture} />
                : alertTab === 'orders' ? <LargeOrdersBody current={sym} onPick={go} fixture={fixture} /> : alertTab === 'control' ? <ControlRead sym={sym} fixture={fixture} /> : (
                <div className="px-3">
                  <form className="mb-3 flex items-center gap-2" onSubmit={e => { e.preventDefault(); const p = Number(alertPx), now = pi?.last; if (p > 0 && now != null) addAlert(p, now); else setFlash(now == null ? `${sym} chart still loading` : 'Type a price'); }}>
                    <span className="shrink-0 text-[14px] font-semibold">{sym}</span>
                    <input inputMode="decimal" value={alertPx} onChange={e => setAlertPx(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={pi?.last != null ? `Price (now ${fmt(pi.last)})` : 'Price'} className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--raise)] px-3 outline-none" />
                    <button className="h-[38px] shrink-0 rounded-lg bg-[var(--accent)] px-4 text-[14px] font-semibold text-white">Add</button>
                  </form>
                  {alerts.alerts.length === 0 && <p className="text-[var(--muted)]">No price alerts yet. One pops up with a bell while this app is open, and is emailed when it is closed.</p>}
                  {alerts.alerts.map(a => (
                    <div key={a.id} className="flex items-center border-t border-[var(--line)] text-[14px] tabular-nums">
                      <button onClick={() => go(a.s)} className="h-11 w-20 text-left font-semibold">{a.s}</button>
                      <span style={{ color: a.dir === 'above' ? 'var(--up)' : 'var(--down)' }}>{a.dir === 'above' ? '↑' : '↓'} {fmt(a.price)}</span>
                      <button onClick={() => delAlert(a.id)} aria-label={`Delete the ${a.s} alert`} className="ml-auto h-11 w-11 text-[18px] text-[var(--faint)]">×</button>
                    </div>
                  ))}
                  <button onClick={() => { window.dispatchEvent(new Event(TEST_EVENT)); }} className="mt-2 min-h-11 text-[var(--accent)]">Test the 1:50 pop-up</button>
                  {alerts.fired.length > 0 && <p className="mt-3 text-[var(--faint)]">Last hit: {alerts.fired.slice(0, 5).map(f => `${f.s} ${f.price}`).join(' · ')}</p>}
                </div>
              )}
            </div>
          </div>

          {/* Messages sit at the top, small, and never take a tap: the trade buttons at the bottom stay in view (owner, 19 Dec 2026). */}
          {res ? (
            <div className="pointer-events-none absolute inset-x-3 top-2 z-[80] flex justify-center"><div className="flex max-w-full items-center gap-2 rounded-full border border-[var(--line2)] bg-[var(--panel)] px-3 py-1 text-[12px] font-semibold shadow-xl">
              {res.map((r, i) => (
                <span key={i} className="truncate" style={{ color: r.ok == null ? 'var(--muted)' : r.ok ? 'var(--up)' : 'var(--down)' }}>
                  {i > 0 && <span className="mr-2 text-[var(--faint)]">·</span>}{r.tag} {r.ok == null ? '…' : r.ok ? '✓' : `✗ ${r.m}`}
                </span>
              ))}
            </div></div>
          ) : flash && <div className="pointer-events-none absolute inset-x-3 top-2 z-[80] flex justify-center"><div className="max-w-full rounded-2xl border border-[var(--line2)] bg-[var(--panel)] px-3 py-1 text-center text-[12px] shadow-xl">{flash}</div></div>}
        </div>
      )}
      {!full && (
        <nav className="flex shrink-0 border-t border-[var(--line)] bg-[var(--panel)]" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          {TABS.map(([k, name, icon]) => (
            <button key={k} onClick={() => { setPlanFor(null); setTab(k); }} aria-current={tab === k ? 'page' : undefined} className={`flex h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] ${tab === k ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`}>
              <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>{name}
            </button>
          ))}
        </nav>
      )}
      <ConfirmHost />
      {ready && !fixture && <CardsHarvester />}
    </div>
  );
}

