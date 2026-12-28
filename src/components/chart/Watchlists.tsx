'use client';

/* components/chart/Watchlists.tsx — every dashboard summary card as a watchlist (owner, 1 Dec 2026).
 *
 * The lists come from the cards themselves: a hidden copy of MarketSummary renders with every
 * card open (CardsHarvestCtx) and each card publishes the tickers it shows (lib/cardsBus), so a
 * list here always matches its card. Prices: one /api/live-quotes call for all of them (Webull,
 * real time, ≤100 symbols, edge-cached 15 s, 0 KV), every 30 s in market hours, with the price moved every 2 s
 * from FMP (api/admin/chart/list-quotes, 4:00-20:00 ET, ~7.5 KB a call for 100 names; 9 Dec 2026).
 *
 * Cost (only while this tab is open): the hidden cards make the same requests as an open
 * dashboard tab (CDN-cached, flat in users), plus the one live-quotes list. Admin-only page.
 *
 * Keyboard: ↑ / ↓ move through the list holding the charted ticker.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import dynamic from 'next/dynamic';
import { CardsHarvestCtx, publishCard, subscribeCards, subscribeData, type CardList, type Tier } from '@/lib/cardsBus';
import { turning } from '@/lib/chart/turning';
import { askChop, chopKnown, chopping, chopVersion, subscribeChop } from '@/lib/chart/chopFeed';
import { poll, pollMs } from '@/lib/poll';
import { sectorBlocks, type GroupStock, type SectorBlock } from '@/lib/chart/sectorGroups';
import { getListings, getServerListings, publishListingQuotes, subscribeListings } from '@/lib/chart/newListings';
import InfoDot from '@/components/InfoDot';
import { FlagIcon, FlagMenu, FlagRow, type FavSection } from './favorites';
import { flagName, isFlag, type Flag, type Flags } from '@/lib/chart/flags';
import BenchmarkDots from './BenchmarkDots';
import { paceOf, etMinuteNow } from '@/lib/scans/checklist';
import { isTradingDay } from '@/lib/marketCalendar';
import { RUNNERS_LABEL } from '@/lib/scans/runnersLabel';
import type { CatalystsPayload, CatalystItem, Grade } from '@/lib/catalysts';
import { ActiveChartProvider } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import { MarketDataProvider } from '@/components/MarketDataContext';

const MarketSummary = dynamic(() => import('@/components/MarketSummary'), { ssr: false });
const Scorecard = dynamic(() => import('@/components/Scorecard'), { ssr: false });
/* The Scanners page's tables, so every scan is a watchlist too (owner, 1 Dec 2026). HRS and 100-Bagger left out (owner). */
const SCANS = [
  dynamic(() => import('@/components/StocksInPlay'), { ssr: false }), dynamic(() => import('@/components/DailySetups'), { ssr: false }),
  dynamic(() => import('@/components/Ep9m'), { ssr: false }), dynamic(() => import('@/components/Vcp'), { ssr: false }),
  dynamic(() => import('@/components/SwingCandidates'), { ssr: false }), dynamic(() => import('@/components/Consolidation1021'), { ssr: false }),
  dynamic(() => import('@/components/DollarVolumeScanner'), { ssr: false }),
];

type Quote = { price: number; pct: number; prevClose?: number; vol?: number | null; ext?: { price: number; pct: number } | null; dayPct?: number; hi?: number; lo?: number };
/* Chg% beside Ext%: the regular session's move (owner, 22 Dec 2026: "chg% and EXT% are the same"). Before the open `pct` is the
   pre-market move, which is Ext%'s job, so Chg% takes yesterday's session (dayPct) until the bell. */
const dayChg = (q?: Quote): number | null => (q ? q.dayPct ?? q.pct : null);
/* Always green up, red down: on a reversing row (TURN_ROW) this is the one number that does not go blue. */
const chgColor = (chg: number | null) => (chg == null ? 'var(--faint)' : chg >= 0 ? 'var(--up)' : 'var(--down)');
const TURN_TIP = 'Reversing up: back at least a third of today’s drop, and not just crossing VWAP back and forth';
/** The reversing rows of a list: turning (lib/chart/turning), less the ones chopping around VWAP (lib/chart/chopFeed). */
function useReversing(quotes: Record<string, Quote>, tickers: string[], fixture: boolean): (t: string) => boolean {
  useSyncExternalStore(subscribeChop, chopVersion, chopVersion);
  const key = [...new Set(tickers)].filter(t => turning(t, quotes[t])).join(',');
  useEffect(() => {
    if (!key || fixture) return;
    return poll(() => { const m = etMinuteNow(), l = key.split(','); if (isTradingDay(new Date()) && m >= 570) void askChop(m < 965 ? l : l.filter(t => !chopKnown(t))); }, pollMs.marketHours(60_000, 900_000));
  }, [key, fixture]);
  return t => turning(t, quotes[t]) && !chopping(t);
}
/* A reversing row (lib/chart/turning) is blue, "except chg%" (owner, 22 Dec 2026: "for reversals make everything blue"); its
   checklist tint and the news star keep their own colours. */
const TURN_ROW = '[&>span:not([data-chg])]:!text-[var(--turn)]';
const CRYPTO_T = /^(BTC|ETH|SOL|XRP|DOGE|LTC|AVAX|LINK|ADA)USD$/;   // trades around the clock: no extended session, so no Ext%
type Fast = { phase: 'rth' | 'pre' | 'post'; at: number; quotes: Record<string, { p: number; v?: number }> };
const pct2 = (a: number, b: number) => +(((a - b) / b) * 100).toFixed(2);
/* Webull's 30 s base with the 2 s FMP price on top (api/admin/chart/list-quotes): in hours the price, change and volume; before the
   open the pre-market price (which is the row's price then); after the close the after-hours print. Older than 10 s → the base. */
function overlay(base: Record<string, Quote>, fast: Fast | null): Record<string, Quote> {
  if (!fast || Date.now() - fast.at > 10_000) return base;
  const out = { ...base };
  for (const [t, f] of Object.entries(fast.quotes)) {
    const b = base[t], pc = b?.prevClose;
    if (!b || !pc || !(pc > 0)) continue;
    if (CRYPTO_T.test(t)) out[t] = { ...b, price: f.p, pct: pct2(f.p, pc), ext: null };
    else if (fast.phase === 'rth') out[t] = { ...b, price: f.p, pct: pct2(f.p, pc), vol: f.v ?? b.vol, dayPct: undefined };   // from the bell Chg% is today's, even on a pre-market base
    else if (fast.phase === 'pre') out[t] = { ...b, price: f.p, pct: pct2(f.p, pc), ext: { price: f.p, pct: pct2(f.p, pc) } };
    else if (b.price > 0) out[t] = { ...b, ext: { price: f.p, pct: pct2(f.p, b.price) } };
  }
  return out;
}

const FIXTURE_LISTS: CardList[] = [
  { label: 'Setups Summary', tickers: ['NVDA', 'AVGO', 'MU', 'TSM', 'DELL', 'ANF'], tiers: { NVDA: 'green', AVGO: 'green', MU: 'yellow', TSM: 'yellow', DELL: 'red' }, rvol: { NVDA: 1.4, AVGO: 0.8, MU: 2.1 }, cnf: { NVDA: 82, AVGO: 71, MU: 64, TSM: 55, DELL: 38 } },
  { label: 'Top Movers', tickers: ['MRVL', 'CRDO', 'RBRK', 'CRWV'], tiers: { MRVL: 'green', RBRK: 'red' }, rvol: { MRVL: 3.2 }, cnf: { MRVL: 75, CRDO: 58, RBRK: 41 } },
  { label: 'Top Movers · Losers', tickers: ['PCVX', 'BEZ'], tiers: { PCVX: 'red' }, rvol: {}, cnf: { PCVX: 22 } },
  { label: 'Top Movers · ETF', tickers: ['SOXL', 'KOLD'], tiers: {}, rvol: {}, cnf: {} },
  { label: 'Liquid Leaders · Gainers', tickers: ['GOOGL', 'WDC', 'SNDK', 'STX'], tiers: { GOOGL: 'green', WDC: 'yellow' }, rvol: {}, cnf: { GOOGL: 77 } },
  { label: RUNNERS_LABEL, tickers: [], tiers: {}, rvol: {}, cnf: {} },
  { label: 'Oversold Bounce', tickers: ['TTD', 'TGLS'], tiers: { TTD: 'yellow' }, rvol: {}, cnf: {} },
  { label: 'Stocks in Play', tickers: ['CRDO', 'RBRK'], tiers: { CRDO: 'green', RBRK: 'yellow' }, rvol: { CRDO: 2.2 }, cnf: { CRDO: 61 } },
  { label: '10/21', tickers: ['NVDA', 'WDC'], tiers: { NVDA: 'green' }, rvol: {}, cnf: {} },
  { label: '$Vol Scanner', tickers: ['NVDA'], tiers: { NVDA: 'green' }, rvol: {}, cnf: {} },
];

/* Each card's dot takes its colour on the dashboard (MarketSummary BRIEFING_SECTIONS). */
const CARD_COLORS: [string, string][] = [
  ['Setups Summary', '#a78bfa'], ['Top Movers', '#34d399'], [RUNNERS_LABEL, '#fb923c'], ['Social Sentiment', '#a78bfa'], ['Liquid Leaders', '#22d3ee'],
  ['Oversold Bounce', '#34d399'], ['$Vol', '#2dd4bf'], ['ETF Flow', '#818cf8'], ['Money Flow', '#fb7185'],
];
export const cardColor = (label: string) => CARD_COLORS.find(([k]) => label.startsWith(k))?.[1] ?? 'var(--accent)';

/* Row tint by the card's checklist colour — the dashboard's EDGE_TINT (lib/scans/edge). */
const TINT: Record<Tier, string> = { green: 'rgba(16,185,129,0.11)', yellow: 'rgba(251,191,36,0.08)', red: 'rgba(244,63,94,0.11)' };
/* Header tint: much fainter than a row's, so a column of lists stays calm. */
const HEAD_TINT: Record<Tier, string> = { green: 'rgba(16,185,129,0.035)', yellow: 'rgba(251,191,36,0.03)', red: 'rgba(244,63,94,0.035)' };
const TIER_RANK: Record<Tier, number> = { green: 0, yellow: 1, red: 2 };
type SortKey = 'ticker' | 'cnf' | 'price' | 'chg' | 'ext' | 'tier' | 'vol' | 'dvol' | 'rvol';
type Sort = { key: SortKey; dir: 1 | -1 } | null;

const CARD_ORDER = ['Setups Summary', 'Top Movers', RUNNERS_LABEL, '$Vol Summary', 'Oversold Bounce', 'Social Sentiment', 'ETF Flow', 'Money Flow'];
const SCAN_ORDER = ['Stocks in Play', 'Daily Setups', 'EP9M', 'VCP', 'Swing', '10/21', '$Vol Scanner'];
/* Liquid Leaders' lists at the very bottom, under their own heading (owner, 1 Dec 2026: "this can go to the bottom"). */
const ORDER = [...CARD_ORDER, ...SCAN_ORDER, 'Liquid Leaders'];
/* The phone's Movers screen: every card but Liquid Leaders, under Top Catalysts, the movers first (owner, 3 Dec 2026),
   then the scan lists (owner, 28 Dec 2026). */
const PHONE_ORDER = ['Top Movers', RUNNERS_LABEL, '$Vol Summary', 'Setups Summary', 'Oversold Bounce', 'Social Sentiment', 'ETF Flow', 'Money Flow', ...SCAN_ORDER.filter(k => k !== '$Vol Scanner')];   // $Vol is its own list there, never one of the scanners (owner, 28 Dec 2026)
const isLeaders = (label: string) => label.startsWith('Liquid Leaders');
const isScan = (label: string) => SCAN_ORDER.some(k => label === k);
const FAV = 'Favorites';
const LOOSE = '\u0000loose';   // Favorites' no-section stocks, as a block among the sections

/* Ext% (extended hours) only outside regular hours (owner, 1 Dec 2026: "make it dynamic"). */
const ROW_COLS_EXT = 'grid-cols-[8px_minmax(38px,1fr)_22px_46px_44px_42px_42px_34px]';   // no plain Vol outside regular hours ($Vol stays): with CNF it overflowed   // CNF after the ticker (owner, 1 Dec 2026)
const ROW_COLS_RTH = 'grid-cols-[8px_minmax(38px,1fr)_22px_46px_44px_40px_42px_34px]';
/* Phone: one set of columns for every list, Top Catalysts included, so they line up from card to card; the spare width is
   shared evenly between them (owner, 2 Dec 2026). 100+ drops its decimal there (+209%, 342M, 160x). */
const PHONE_COLS_EXT = 'grid-cols-[22px_46px_22px_44px_48px_47px_39px_36px] justify-between !gap-x-0 [&>*]:whitespace-nowrap';
const PHONE_COLS_RTH = 'grid-cols-[22px_46px_22px_44px_48px_39px_39px_36px] justify-between !gap-x-0 [&>*]:whitespace-nowrap';
const fmtPct1 = (v: number, phone: boolean) => `${v >= 0 ? '+' : ''}${v.toFixed(phone && Math.abs(v) >= 99.95 ? 0 : 1)}%`;
const fmtX = (v: number, phone: boolean) => `${v.toFixed(phone && v >= 99.95 ? 0 : 1)}x`;
const fmtBig = (v: number | null, phone = false) => (v == null ? '—' : phone && v >= 99.95e6 && v < 999.5e6 ? `${(v / 1e6).toFixed(0)}M` : v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${(v / 1e3).toFixed(0)}K` : String(Math.round(v)));
/* CNF the dashboard's way: 70+ green, 50-69 amber, under 50 grey. */
/* Green and yellow only (owner, 1 Dec 2026: "ditch red — yellow and green tell me what's what"): a red row
   shows untinted and is not counted; its hover still says why. */
const SHOWN_TIERS: Tier[] = ['green', 'yellow'];
const CC: Record<Tier, string> = { green: 'var(--up)', yellow: 'var(--warn)', red: 'var(--down)' };
const cnfColor = (v: number | null) => (v == null ? 'var(--faint)' : v >= 70 ? 'var(--up)' : v >= 50 ? 'var(--warn)' : 'var(--muted)');
/* Top Movers' three views live in one list, picked by tabs in its header (owner, 1 Dec 2026). */
const MOVER_TABS: [string, string][] = [['Top Movers', 'Gainers'], ['Top Movers · Losers', 'Losers'], ['Top Movers · ETF', 'ETF']];
const isMover = (label: string) => MOVER_TABS.some(([k]) => k === label);
const openKey = (label: string) => (isMover(label) ? 'Top Movers' : label);
const rvolColor = (v: number | null) => (v == null ? 'var(--faint)' : v >= 2 ? 'var(--up)' : v >= 1.2 ? 'var(--text)' : 'var(--muted)');

const fmt = (v: number) => (v >= 10_000 ? v.toFixed(0) : v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(4));

/** The dashboard's summary cards and the Scanners page's tables, rendered hidden with every card open so each publishes its list
 *  (lib/cardsBus). Mount once per page; costs what an open dashboard tab costs (CDN-cached). */
/* The article behind a catalyst read — its headline and summary, the same as the side panel's
   Catalyst box (owner, 1 Dec 2026). Loaded when the hover opens, cached for the page's life. */
const articleCache = new Map<string, Promise<{ title: string | null; summary: string | null } | null>>();
function ArticleBlurb({ s, url, fixture }: { s: string; url: string; fixture: boolean }) {
  const [a, setA] = useState<{ title: string | null; summary: string | null } | null | undefined>(undefined);
  useEffect(() => {
    if (fixture) { setA({ title: 'Sample article headline', summary: 'Sample summary of the article behind the catalyst read.' }); return; }
    const k = `${s}|${url}`;
    if (!articleCache.has(k)) articleCache.set(k, fetch(`/api/admin/chart/article?s=${encodeURIComponent(s)}&url=${encodeURIComponent(url)}`).then(r => (r.ok ? r.json() : null)).catch(() => null));
    let on = true;
    articleCache.get(k)!.then(v => { if (on) setA(v); });
    return () => { on = false; };
  }, [s, url, fixture]);
  if (a === undefined) return <div className="mt-2 text-slate-500">Loading the article…</div>;
  if (!a || (!a.title && !a.summary)) return null;
  return (
    <div className="mt-2 pt-2 border-t border-white/10">
      {a.title && <div className="font-semibold text-slate-200">{a.title}</div>}
      {a.summary && <div className="mt-1 text-slate-300">{a.summary}</div>}
    </div>
  );
}

/* A watchlist row's hover: the ticker's catalyst — headline, summary, source — the side panel's
   (owner, 1 Dec 2026: "GOOG moved today on news"). Asked for once the pointer rests ~0.12 s, so
   sweeping down a list doesn't fetch every row; one cached answer per ticker (route cached 10 min). */
type Cat = { text: string; url: string | null; grade: string | null; from: string; summary?: string | null } | null;
const catCache = new Map<string, Promise<Cat>>();
function CatalystBlurb({ s, fixture }: { s: string; fixture: boolean }) {
  const [c, setC] = useState<Cat | undefined>(undefined);
  useEffect(() => {
    if (fixture) { setC({ text: `Sample headline for ${s}`, url: null, grade: null, from: 'sample', summary: 'Sample summary of the news behind the move.' }); return; }
    let on = true;
    const id = setTimeout(() => {
      if (!catCache.has(s)) catCache.set(s, fetch(`/api/admin/chart/context?s=${encodeURIComponent(s)}&lite=1`).then(r => (r.ok ? r.json() : null)).then(j => (j?.catalyst ?? null) as Cat).catch(() => null));
      catCache.get(s)!.then(v => { if (on) setC(v); });
    }, 120);   // owner, 1 Dec 2026: "opens faster" (was 350 ms)
    return () => { on = false; clearTimeout(id); };
  }, [s, fixture]);
  if (c === undefined) return <div className="mt-2 text-slate-500">Looking for news…</div>;
  if (!c) return <div className="mt-2 text-slate-500">No news found for {s}.</div>;
  return (
    <div className="mt-2 pt-2 border-t border-white/10">
      <div className="flex gap-2 text-slate-500"><span>News</span>{c.grade && <span className="text-indigo-300">{c.grade}</span>}<span className="ml-auto">{c.from}</span></div>
      <div className="mt-1 font-semibold text-slate-200">{c.text}</div>
      {c.summary && <div className="mt-1 text-slate-300">{c.summary}</div>}
      {c.url && <div className="mt-1 text-slate-500">Click the row to chart it · the news opens from the side panel.</div>}
    </div>
  );
}

/** Low-Price Runners (lib/scans/runners; owner, 26 Dec 2026): publishes the list beside the cards'. Once a minute while in sight. */
function RunnersFeed() {
  useEffect(() => {
    let on = true;
    const load = () => { fetch('/api/admin/chart/runners', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
      .then((j: { rows?: { t: string; rvol: number }[] } | null) => { if (on && j?.rows) publishCard(RUNNERS_LABEL, j.rows.map(r => r.t), undefined, Object.fromEntries(j.rows.map(r => [r.t, r.rvol]))); }).catch(() => {}); };
    load();
    const stop = poll(load, pollMs.marketHours(60_000, 15 * 60_000));
    return () => { on = false; stop(); };
  }, []);
  return null;
}

/** Mounts the dashboard's cards and scan tables out of sight; each publishes its list here. Desktop and phone. */
export function CardsHarvester() {
  return (
    <div className="hidden" aria-hidden>
      <RunnersFeed />
      <CardsHarvestCtx.Provider value={true}>
        <WatchlistProvider><MarketDataProvider><ActiveChartProvider><Scorecard /><MarketSummary />{SCANS.map((Scan, i) => <Scan key={i} />)}</ActiveChartProvider></MarketDataProvider></WatchlistProvider>
      </CardsHarvestCtx.Provider>
    </div>
  );
}

type Market = {
  mkm: number | null; mkmSignal: number; mkmRising: boolean; mkmTone: Tone | null;
  chop: number | null; chopZone: string | null; chopTone: Tone | null; trendMax: number; chopMin: number; bandsLabel: string;
  chopTrend: 'up' | 'down' | 'flat'; intraday: number | null; intraStale: boolean; hourly: boolean; divergence: string | null; tip: string;
  tone: 'BULLISH' | 'NEUTRAL' | 'BEARISH';
};
type Tone = 'green' | 'amber' | 'red' | 'slate';
type ScoreTiles = { tiles: { label: string; value: string; sub: string | null; color: Tone; subColor: Tone | null; split?: [number, number] | null; dir?: number }[]; adv: number | null; dec: number | null; nh: number | null; nl: number | null };
/** Short tile names for the narrow column; the full name is in the hover. */
/* Above 40-day's sub-line, short (owner, 1 Dec 2026): "OVERSOLD · from 21%" → "OS - Bounce 21%". */
const shortSub = (label: string, sub: string) => (label !== 'ABOVE 40-DAY' ? sub
  : sub.replace(/^OVERSOLD/i, 'OS').replace(/^OVERBOUGHT/i, 'OB').replace(/\s*·\s*from\s*/i, ' - Bounce '));
const TILE_SHORT: Record<string, string> = { 'FEAR (VIX)': 'FEAR', PARTICIPATION: 'PARTICIP.', 'ABOVE 40-DAY': 'ABOVE 40D', 'STAGE 2 (S2)': 'STAGE 2', 'HIGHS/LOWS TREND': 'H/L TREND', 'BIG MOVERS': 'BIG MOVERS' };
const FIXTURE_TILES: ScoreTiles = {
  tiles: [
    { label: 'TONE', value: 'BULLISH', sub: null, color: 'green', subColor: null }, { label: 'DIRECTION', value: 'BULLS', sub: 'ALGO BUY', color: 'green', subColor: 'slate' },
    { label: 'FEAR (VIX)', value: '19.52', sub: '-11.11%', color: 'green', subColor: 'green' }, { label: 'PARTICIPATION', value: '5/6', sub: 'GREEN', color: 'green', subColor: 'slate' },
    { label: 'BIG MOVERS', value: '', split: [545, 107], sub: '3.39× · 2/5d', color: 'green', subColor: 'green' }, { label: 'ABOVE 40-DAY', value: '35%', dir: -1, sub: 'OVERSOLD · from 21%', color: 'slate', subColor: 'slate' },
    { label: 'STAGE 2 (S2)', value: '29%', sub: '▲ 4.1 in 5d', color: 'amber', subColor: 'slate' },
  ],
  adv: 6580, dec: 3729, nh: 125, nl: 124,
};
const TONE_COLOR: Record<Tone, string> = { green: 'var(--up)', amber: 'var(--warn)', red: 'var(--down)', slate: 'var(--muted)' };
const FIXTURE_MARKET: Market = {
  mkm: 42, mkmSignal: 31, mkmRising: true, mkmTone: 'green', chop: 47, chopZone: 'Mixed', chopTone: 'slate', trendMax: 38.2, chopMin: 61.8,
  bandsLabel: 'AS IS', chopTrend: 'down', intraday: 41, intraStale: false, hourly: true, divergence: null, tip: 'Sample data', tone: 'BULLISH',
};

/** Market Momentum (the scorecard's Highs/Lows Trend, McClellan on new highs vs lows) and the chop
 *  filter (the CHOP composite with its trend / chop bands), exactly as the dashboard scorecard reads
 *  them (lib/cardsBus 'market', published by components/Scorecard). */
function MarketCard({ fixture, phone = false }: { fixture: boolean; phone?: boolean }) {
  const [m, setM] = useState<Market | null>(fixture ? FIXTURE_MARKET : null);
  useEffect(() => { if (fixture) { setM(FIXTURE_MARKET); return; } return subscribeData<Market>('market', setM); }, [fixture]);
  /* The scorecard's tiles and breadth bars, compact (owner, 1 Dec 2026), from components/MacroScorecardPanel. */
  const [st, setSt] = useState<ScoreTiles | null>(null);
  useEffect(() => {
    if (fixture) { setSt(FIXTURE_TILES); return; }
    return subscribeData<string>('scoreTiles', v => { try { setSt(v ? JSON.parse(v) : null); } catch { setSt(null); } });
  }, [fixture]);
  const pos = (v: number) => `${Math.max(0, Math.min(100, v))}%`;
  /* The overall reading from every finding on the card (owner, 14 Dec 2026: "based on all findings from the cards"): each green tile +1,
     red −1 (a tile with a direction counts by its arrow), and up/down and highs/lows +1 / −1 by the bigger side. Net plus = light
     green, net minus = light red, a tie stays plain. Before the tiles arrive it falls back to the TONE. */
  const net = st ? st.tiles.reduce((n, t) => n + (t.dir ? Math.sign(t.dir) : t.color === 'green' ? 1 : t.color === 'red' ? -1 : 0), 0)
    + Math.sign((st.adv ?? 0) - (st.dec ?? 0)) + Math.sign((st.nh ?? 0) - (st.nl ?? 0))
    : m?.tone === 'BULLISH' ? 1 : m?.tone === 'BEARISH' ? -1 : 0;
  // No green / red tint on the card or tiles any more (owner, 16 Dec 2026: "get rid of the background color … have it back how it was").
  return (
    <section className="rounded-xl bg-[var(--raise)] overflow-hidden mb-2.5 px-3.5 py-3" title={`Overall: ${net > 0 ? '+' : ''}${net} (green readings minus red)`}>
      <div className="flex items-center gap-2.5 mb-2.5">
        <span className="w-2 h-2 rounded-full shrink-0" style={{ background: m?.tone === 'BULLISH' ? 'var(--up)' : m?.tone === 'BEARISH' ? 'var(--down)' : 'var(--warn)' }} />
        <span className="font-semibold text-[13.5px]">Market</span>
      </div>
      {st && st.tiles.length > 0 && (
        <div className="grid grid-cols-12 gap-1.5 mb-4">
          {st.tiles.map((t, i) => (
            /* Four across, the rest of the tiles stretched to fill the second row (owner, 1 Dec 2026: "balance out this space"). */
            <div key={t.label} className="rounded-md bg-[var(--panel)] px-1.5 py-1 text-center min-w-0"
              style={{ gridColumn: `span ${i < 4 || st.tiles.length <= 4 ? 3 : 12 / Math.min(4, Math.max(1, st.tiles.length - 4)) | 0}` }} title={`${t.label}: ${t.value}${t.sub ? ' · ' + t.sub : ''}`}>
              <div className="text-[8.5px] uppercase tracking-[0.08em] text-[var(--faint)] truncate">{TILE_SHORT[t.label] ?? t.label}</div>
              {/* As the dashboard draws them: big movers up ▲ green / down ▼ red; a value with a direction coloured and arrowed. */}
              <div className="text-[12.5px] font-semibold tabular-nums whitespace-nowrap" style={{ color: t.dir ? (t.dir > 0 ? 'var(--up)' : 'var(--down)') : TONE_COLOR[t.color] }}>
                {t.split ? <><span className="text-[var(--up)]">{t.split[0]}▲</span><span className="text-[var(--faint)] mx-1.5">/</span><span className="text-[var(--down)]">{t.split[1]}▼</span></>
                  : <>{t.value}{t.dir ? <span className="text-[8px] ml-0.5">{t.dir > 0 ? '▲' : '▼'}</span> : null}</>}
              </div>
              {t.sub && <div className="text-[9.5px] leading-[1.25] tabular-nums line-clamp-2" style={{ color: t.subColor ? TONE_COLOR[t.subColor] : 'var(--muted)' }}>{shortSub(t.label, t.sub)}</div>}
            </div>
          ))}
        </div>
      )}
      {st && (st.adv != null || st.nh != null) && (
        <div className="space-y-2 mb-2">   {/* tighter (owner, 19 Dec 2026: "a little smaller so it doesnt take up so much real estate") */}
          {([['Up/down', st.adv, st.dec], ['Highs/lows', st.nh, st.nl]] as [string, number | null, number | null][]).filter(([, a, b]) => a != null && b != null && a + b > 0).map(([label, a, b]) => {
            const pct = (a! / (a! + b!)) * 100;
            return (
              <div key={label} title={`${label}: ${a!.toLocaleString()} / ${b!.toLocaleString()} · ratio ${b! > 0 ? (a! / b!).toFixed(2) : '∞'}`}>
                <div className="flex items-baseline gap-2 text-[11px] tabular-nums">
                  <span className="text-[9px] uppercase tracking-[0.12em] text-[var(--faint)] w-[78px] whitespace-nowrap">{label}</span>
                  <span className="text-[var(--up)] font-light">{a!.toLocaleString()}</span>
                  <span className="text-[var(--faint)]">/</span>
                  <span className="text-[var(--down)] font-light">{b!.toLocaleString()}</span>
                  <span className="ml-auto font-light" style={{ color: pct >= 60 ? 'var(--up)' : pct <= 40 ? 'var(--down)' : 'var(--warn)' }}>{pct.toFixed(0)}%</span>
                </div>
                <div className="mt-1 h-[2px] rounded-full overflow-hidden flex bg-[var(--line2)]">
                  <span style={{ width: `${pct}%`, background: 'color-mix(in srgb, var(--up) 70%, transparent)' }} />
                  <span style={{ width: `${100 - pct}%`, background: 'color-mix(in srgb, var(--down) 70%, transparent)' }} />
                </div>
              </div>
            );
          })}
        </div>
      )}
      {!m ? <p className="text-[var(--muted)]">Loading the scorecard…</p> : (
        <div className="space-y-2">
          {/* Market momentum (MKM) row removed (owner, 1 Dec 2026): its TradingView history is gone, so it read "—". */}
          <InfoDot block content={<div className="whitespace-pre-line">{m.tip || 'Choppiness composite'}</div>}>
            <div className="flex items-baseline gap-2">
              <span className="text-[9px] uppercase tracking-[0.12em] text-[var(--faint)] w-[78px]">Chop</span>
              <span className="text-[12px] font-light tabular-nums" style={{ color: m.chopTone ? TONE_COLOR[m.chopTone] : 'var(--faint)' }}>{m.chop == null ? '—' : m.chop.toFixed(0)}</span>
              <span className="text-[11px] font-light truncate" style={{ color: m.chopTone ? TONE_COLOR[m.chopTone] : 'var(--muted)' }}>{m.chopZone ?? ''}{m.chopTrend !== 'flat' && <span title={m.chopTrend === 'up' ? 'Getting choppier' : 'Getting less choppy'} style={{ color: m.chopTrend === 'up' ? 'var(--down)' : 'var(--up)' }}> {m.chopTrend === 'up' ? '↑' : '↓'}</span>}</span>
              <span className="ml-auto text-[9px] text-[var(--faint)]">{m.bandsLabel}</span>
            </div>
            {/* The scale: trending under the green edge, choppy over the amber edge; the dot is now. */}
            <div className="relative mt-1.5 h-[3px] rounded-full bg-[var(--line2)]">
              <span className="absolute inset-y-0 left-0 rounded-l-full" style={{ width: pos(m.trendMax), background: 'color-mix(in srgb, var(--up) 35%, transparent)' }} />
              <span className="absolute inset-y-0 right-0 rounded-r-full" style={{ left: pos(m.chopMin), background: 'color-mix(in srgb, var(--warn) 35%, transparent)' }} />
              {m.chop != null && <span className="absolute -top-[3px] w-[9px] h-[9px] -ml-[4.5px] rounded-full border-2 border-[var(--raise)]" style={{ left: pos(m.chop), background: m.chopTone ? TONE_COLOR[m.chopTone] : 'var(--muted)' }} />}
            </div>
            <div className="flex justify-between mt-0.5 text-[8.5px] text-[var(--faint)] tabular-nums">
              <span>trending &lt; {m.trendMax}</span>{m.divergence && <span className="font-light text-[var(--warn)]">{m.divergence}</span>}<span>choppy &gt; {m.chopMin}</span>
            </div>
          </InfoDot>
        </div>
      )}
    </section>
  );
}

/* SPDR sector funds for the dashboard's canonical sectors (lib/sectors SECTORS). */
const SECTOR_ETF: Record<string, string> = {
  Technology: 'XLK', Financials: 'XLF', Energy: 'XLE', 'Health Care': 'XLV', Industrials: 'XLI',
  'Communication Services': 'XLC', 'Consumer Discretionary': 'XLY', 'Consumer Staples': 'XLP',
  'Real Estate': 'XLRE', Utilities: 'XLU', Materials: 'XLB',
};
/* Names short enough to leave room for the top stocks. */
const SECTOR_SHORT: Record<string, string> = { 'Communication Services': 'Communication', 'Consumer Discretionary': 'Cons. Discretionary', 'Consumer Staples': 'Cons. Staples' };
const FIXTURE_SECTORS: SectorBlock[] = sectorBlocks(
  ([['Technology', 'Semiconductors', 'NVDA AVGO AMD INTC'], ['Technology', 'Memory & Storage', 'MU SNDK WDC'], ['Technology', 'Networking', 'ANET CSCO LITE'], ['Financials', 'Crypto', 'COIN MSTR HUT'], ['Financials', 'Big Banks', 'JPM BAC C'],
    ['Energy', 'Nuclear & Uranium', 'CCJ OKLO UEC'], ['Health Care', 'Biotech', 'MRNA VRTX REGN'], ['Consumer Discretionary', 'Retail', 'AMZN HD LOW'], ['Communication Services', 'Internet & Social', 'GOOGL META RDDT']] as const)
    .flatMap(([sector, group, ts]) => ts.split(' ').map(t => ({ t, sector, group }))),
  new Map('NVDA AVGO AMD INTC MU SNDK WDC ANET CSCO LITE COIN MSTR HUT JPM BAC C CCJ OKLO UEC MRNA VRTX REGN AMZN HD LOW GOOGL META RDDT'.split(' ').map((t, i) => [t, { price: 40 + i * 7, pct: ((i * 37) % 90) / 10 - 3 }])));
const pctText = (p: number, d = 1) => `${p >= 0 ? '+' : ''}${p.toFixed(d)}%`;
const pctColor = (p: number | null | undefined) => (p == null ? 'var(--faint)' : p >= 0 ? 'var(--up)' : 'var(--down)');

/** Sectors (owner, 15 Dec 2026: all 11). Each sector's SPDR fund's live move, best first, with its strongest stocks beside it; a click
 *  opens its industry groups, and a group its top stocks (owner, 24 Dec 2026: "show the top stocks for each group and maybe expand the
 *  sectors even more"). Groups and stocks: api/admin/chart/sectors once a minute, only while the card is open. */
function SectorsCard({ onPick, current, fixture, quotes }: { onPick: (s: string) => void; current: string; fixture: boolean; quotes: Record<string, Quote> }) {
  const [loaded, setBlocks] = useState<SectorBlock[] | null>(null), blocks = fixture ? FIXTURE_SECTORS : loaded;
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(true);
  useEffect(() => { setOpen(localStorage.getItem('ctt_chart_sectors_open') !== '0'); }, []);
  useEffect(() => {
    if (fixture || !open) return;
    let on = true;
    const load = () => { fetch('/api/admin/chart/sectors', { cache: 'no-store' }).then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status))))).then(j => { if (on) { setBlocks(j.sectors); setFailed(false); } }).catch(() => { if (on) setFailed(true); }); };
    load();
    const stop = poll(load, () => { const m = etMinuteNow(); return m >= 240 && m < 970 && isTradingDay(new Date()) ? 60_000 : 900_000; });
    return () => { on = false; stop(); };
  }, [fixture, open]);
  const [sel, setSel] = useState<string | null>(null), [grp, setGrp] = useState<string | null>(null);
  const live = (x: GroupStock) => quotes[x.t]?.pct ?? x.pct;   // a name on a list below moves every 2 s
  const rows = Object.entries(SECTOR_ETF).map(([sector, etf]) => { const b = blocks?.find(x => x.sector === sector); return { sector, etf, b, chg: quotes[etf]?.pct ?? b?.avg ?? null }; })
    .sort((a, b) => (a.chg == null ? (b.chg == null ? 0 : 1) : b.chg == null ? -1 : b.chg - a.chg));
  const row = 'w-full flex items-center gap-2 pr-3.5 text-left tabular-nums';
  const leaders = (top: GroupStock[]) => (
    <span className="ml-auto flex shrink-0 gap-2 text-[11px]">
      {top.slice(0, 2).map(x => (
        <span key={x.t} role="button" onClick={e => { e.stopPropagation(); onPick(x.t); }} title={`Chart ${x.t}`} className="whitespace-nowrap hover:underline">
          <span className={x.t === current ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}>{x.t}</span> <span style={{ color: pctColor(live(x)) }}>{pctText(live(x), Math.abs(live(x)) >= 10 ? 0 : 1)}</span>
        </span>
      ))}
    </span>
  );
  const pctCell = (p: number | null) => <span className="w-[46px] shrink-0 text-right text-[12px] font-medium" style={{ color: pctColor(p) }}>{p == null ? '—' : pctText(p)}</span>;
  const arrow = (on: boolean) => <span className={`w-2 shrink-0 text-center text-[9px] text-[var(--faint)] transition-transform ${on ? 'rotate-90' : ''}`}>›</span>;
  return (
    <section data-sectors className="rounded-xl bg-[var(--raise)] overflow-hidden mb-2.5">
      <button onClick={() => { setOpen(o => { localStorage.setItem('ctt_chart_sectors_open', o ? '0' : '1'); return !o; }); }} className="w-full flex items-center gap-2.5 px-3.5 h-10 text-left">
        <span className="w-2 h-2 rounded-full shrink-0 bg-[#fbbf24]" />
        <span className="font-semibold text-[13px]">Sectors</span>
        <span className="ml-auto text-[10px] text-[var(--faint)]">{failed ? (blocks ? 'stocks not updating' : 'top stocks not loading') : 'top stocks · move'}</span>
        <span className={`text-[10px] text-[var(--faint)] transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
      </button>
      {open && (
        <div className="pb-2">
          {rows.map(r => {
            const isOpen = sel === r.sector;
            return (
              <div key={r.sector}>
                <button onClick={() => { setSel(isOpen ? null : r.sector); setGrp(null); }} title={`${isOpen ? 'Hide' : 'Show'} the groups in ${r.sector}`} className={`${row} pl-3 h-[28px] ${isOpen ? 'bg-[var(--panel)]' : 'hover:bg-[var(--panel)]'}`}>
                  {arrow(isOpen)}<span className="truncate min-w-0 text-[12px]">{SECTOR_SHORT[r.sector] ?? r.sector}</span>
                  {leaders(r.b?.top ?? [])}{pctCell(r.chg)}
                </button>
                {isOpen && (
                  <div className="max-h-[300px] overflow-y-auto overscroll-contain border-b border-[var(--line2)] pb-1 mb-1">
                    <button onClick={() => onPick(r.etf)} title={`Chart ${r.etf}, the fund the sector's % comes from`} className={`${row} pl-7 h-[24px] text-[11px] text-[var(--muted)] hover:bg-[var(--panel)]`}>
                      {r.etf} fund<span className="ml-auto text-[10px] text-[var(--faint)]">groups: average of their stocks</span>
                    </button>
                    {!r.b && <p className="pl-7 pr-3.5 pb-1 text-[11px] text-[var(--faint)]">{failed ? 'Couldn’t load the groups. Trying again.' : 'Loading…'}</p>}
                    {r.b?.groups.map(g => {
                      const gOpen = grp === g.name;
                      return (
                        <div key={g.name}>
                          <button onClick={() => setGrp(gOpen ? null : g.name)} title={`${g.name}: ${g.n} stocks`} className={`${row} pl-5 h-[26px] hover:bg-[var(--panel)]`}>
                            {arrow(gOpen)}<span className="truncate min-w-0 text-[12px]">{g.name}</span>
                            {leaders(gOpen ? [] : g.top)}{pctCell(g.avg)}
                          </button>
                          {gOpen && g.top.map(x => (
                            <button key={x.t} onClick={() => onPick(x.t)} title={`Chart ${x.t}`} className={`${row} pl-9 h-[24px] ${x.t === current ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--panel)]'}`}>
                              <span className="text-[12px] font-medium">{x.t}</span>
                              <span className="ml-auto text-[11px] text-[var(--muted)]">{(quotes[x.t]?.price || x.price).toFixed(2)}</span>
                              {pctCell(live(x))}
                            </button>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/* Grade colours and meanings: the dashboard's (components/CatalystList GRADE_CLS / GRADE_TIP). */
const GRADE_COLOR: Record<Grade, string> = { 'A★': '#6ee7b7', A: '#6ee7b7', B: '#fcd34d', P2: '#94a3b8' };
const GRADE_TIP: Record<Grade, string> = {
  'A★': 'A★: a hard, new, company-specific fact with size behind the move.',
  A: 'A: a clear company-specific reason for the move.',
  B: 'B: a real reason, but smaller, older or already partly priced.',
  P2: 'P2: passed the screen; the news is thin, vague or not new.',
};
const etDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const FIXTURE_CATS: CatalystItem[] = [
  { ticker: 'MRNA', name: 'Moderna', grade: 'A★', summary: 'Phase 3 flu/COVID combo met its primary endpoint; filing planned for Q1.', tags: ['Biotech/FDA'], source: 'gapper', chg: 6.6, vol: null, mktCap: null, url: 'https://www.sec.gov/' },
  { ticker: 'RBRK', name: 'Rubrik', grade: 'B', summary: 'Raised guidance but sold off after hours; ARR growth slowed.', tags: ['Earnings'], source: 'earnings', chg: -4.2, vol: null, mktCap: null, url: null },
];

/** Top Catalysts (owner, 1 Dec 2026): today's graded catalyst reads, best first, as a watchlist.
 *  Ticker charts it; the headline opens the filing / article it came from. Same /api/catalysts
 *  the dashboard reads (edge-cached, shared). */
function CatalystsCard({ onPick, current, quotes, fixture, onTickers, metric, showExt, tierOf, dimCnf, phone = false }: {
  phone?: boolean;
  onPick: (s: string) => void; current: string; quotes: Record<string, Quote>; fixture: boolean; onTickers: (t: string[]) => void;
  metric: (t: string, k: SortKey) => number | null; showExt: boolean; tierOf: (t: string) => Tier | undefined; dimCnf: (t: string) => boolean;
}) {
  /* Colour-coded like Top Movers (owner, 1 Dec 2026): each row tinted by the name's scan checklist colour
     (whichever card scores it), with clickable colour counts in the header. */
  const [only, setOnly] = useState<Tier | null>(null);
  /* The watchlists' columns and sorting (owner, 1 Dec 2026). Chg% high to low by default (owner, 14 Dec 2026); a third click on a
     column gives the card's own order (best grade first). */
  const [sort, setSort] = useState<Sort>({ key: 'chg', dir: -1 });
  const cycleSort = (key: SortKey) => setSort(cur => { const first: 1 | -1 = key === 'ticker' ? 1 : -1; return !cur || cur.key !== key ? { key, dir: first } : cur.dir === first ? { key, dir: (first * -1) as 1 | -1 } : null; });
  // Outside regular hours Ext% shows and plain Vol drops ($Vol stays), so the row still fits the column.
  const COLS = phone ? (showExt ? PHONE_COLS_EXT : PHONE_COLS_RTH) : showExt ? 'grid-cols-[22px_minmax(34px,1fr)_22px_46px_44px_42px_42px_34px]' : 'grid-cols-[22px_minmax(34px,1fr)_22px_46px_44px_40px_42px_34px]';
  const [items, setItems] = useState<CatalystItem[] | null>(null);
  const [runAt, setRunAt] = useState<string | null>(null);
  const [open, setOpen] = useState(false);   // collapsed by default (owner, 1 Dec 2026)
  useEffect(() => { const v = localStorage.getItem('ctt_chart_cats_open'); setOpen(phone ? v !== '0' : v === '1'); }, [phone]);
  useEffect(() => {
    if (fixture) { setItems(FIXTURE_CATS); setRunAt(new Date().toISOString()); return; }
    let on = true;
    const load = () => fetch('/api/catalysts').then(r => (r.ok ? r.json() : null)).then((j: CatalystsPayload | null) => {
      if (!on || !j || !Array.isArray(j.ranked)) return;
      const today = etDay(new Date().toISOString()) === etDay(j.runAt);
      setItems(today ? j.ranked.slice(0, 15) : []); setRunAt(j.runAt);
    }).catch(() => {});
    load();
    const stop = poll(load, 300_000);
    return () => { on = false; stop(); };
  }, [fixture]);
  useEffect(() => { onTickers((items ?? []).map(i => i.ticker)); }, [items, onTickers]);
  /* Under 1M shares traded today is left off (owner, 15 Dec 2026). A name with no volume yet stays until its quote arrives. */
  const liquid = (t: string) => { const v = metric(t, 'vol'); return v == null || v >= 1_000_000; };
  const rows = (items ?? []).filter(c => liquid(c.ticker));
  const reversing = useReversing(quotes, rows.map(c => c.ticker), fixture);
  const time = runAt ? new Date(runAt).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) : '';
  return (
    <section className="rounded-xl bg-[var(--raise)] overflow-hidden mb-2.5">
      <button onClick={() => setOpen(o => { localStorage.setItem('ctt_chart_cats_open', o ? '0' : '1'); return !o; })} className="w-full flex items-center gap-2.5 px-3.5 h-10 text-left">
        <span className="w-2 h-2 rounded-full shrink-0 bg-[#a78bfa]" />
        <span className="font-semibold text-[13px]">Top Catalysts</span>
        <span className="ml-auto text-[10px] text-[var(--faint)]">{time ? `${time} ET` : ''}</span>
        <span className="flex items-center gap-1.5 text-[11px] tabular-nums opacity-75">
          {SHOWN_TIERS.map(k => { const n = rows.filter(c => tierOf(c.ticker) === k).length; return n > 0 && (
            <span key={k} role="button" title={only === k ? 'Show every row' : `Show only ${k}`}
              onClick={e => { e.stopPropagation(); setOnly(o => (o === k ? null : k)); if (!open) setOpen(true); }}
              style={{ color: CC[k], opacity: only && only !== k ? 0.35 : 1 }}
              className={`px-1 -mx-0.5 rounded hover:bg-white/10 cursor-pointer ${only === k ? 'underline underline-offset-2 font-semibold' : ''}`}>{n}</span>
          ); })}
          <span className="text-[var(--faint)]">/ {items ? rows.length : ''}</span>
        </span>
        <span className={`text-[10px] text-[var(--faint)] transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
      </button>
      {open && (
        <div className="pb-2">
          {items == null ? <p className="px-3.5 pb-1 text-[var(--muted)]">Loading…</p>
            : items.length === 0 ? <p className="px-3.5 pb-1 text-[var(--muted)]">No catalyst reads yet today (the routine runs 7:30–12:30 ET).</p>
            : <>
            <div className={`grid ${COLS} items-center gap-1.5 px-3 h-6 text-[9px] uppercase tracking-[0.08em] text-[var(--faint)] select-none`}>
              {([['tier', 'Gr'], ['ticker', 'Ticker'], ['cnf', 'CNF'], ['price', 'Price'], ['chg', 'Chg%'], ['ext', 'Ext%'], ['vol', 'Vol'], ['dvol', '$Vol'], ['rvol', 'RVol']] as [SortKey, string][]).filter(([k]) => (k !== 'ext' || showExt) && (k !== 'vol' || !showExt)).map(([k, txt]) => (
                <button key={k} onClick={() => (k === 'tier' ? setSort(null) : cycleSort(k))} title={k === 'tier' ? 'Back to the card order (best grade first)' : `Sort by ${txt}`}
                  className={`${k === 'ticker' || k === 'tier' ? 'text-left' : 'text-right'} ${sort?.key === k ? 'text-[var(--accent)]' : 'hover:text-[var(--muted)]'}`}>
                  {txt}{sort?.key === k ? (sort.dir === 1 ? ' ↑' : ' ↓') : ''}
                </button>
              ))}
            </div>
            {(sort ? [...rows].sort((a, b) => {
              const va = sort.key === 'ticker' ? a.ticker : sort.key === 'chg' ? (dayChg(quotes[a.ticker]) ?? a.chg) : metric(a.ticker, sort.key);
              const vb = sort.key === 'ticker' ? b.ticker : sort.key === 'chg' ? (dayChg(quotes[b.ticker]) ?? b.chg) : metric(b.ticker, sort.key);
              if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;
              return (typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number)) * sort.dir;
            }) : rows).filter(c => !only || tierOf(c.ticker) === only).map(c => {
              const q = quotes[c.ticker], tier = tierOf(c.ticker);
              const chg = dayChg(q) ?? c.chg;
              const on = c.ticker === current, turn = reversing(c.ticker);
              const gradeC = turn ? 'var(--turn)' : GRADE_COLOR[c.grade], gradeB = turn ? 'color-mix(in srgb, var(--turn) 33%, transparent)' : `${GRADE_COLOR[c.grade]}55`;
              return (
                /* One line per name; the news is in the hover only (owner, 1 Dec 2026: clicking the headline opened
                   the article instead of the chart). A click anywhere on the row charts it; ↗ opens the source. */
                  <div key={c.ticker} role="button" tabIndex={-1} data-wl-row={c.ticker} data-wl-list="Top Catalysts" onClick={() => onPick(c.ticker)}
                    className={`px-3 h-[26px] grid ${COLS} items-center gap-1.5 text-[11px] tabular-nums cursor-pointer outline-none transition-[filter] hover:brightness-125 ${on ? 'ring-1 ring-inset ring-[var(--accent)]' : ''} ${turn ? TURN_ROW : ''}`}
                    style={{ background: on ? 'var(--accent-soft)' : tier && tier !== 'red' ? TINT[tier] : undefined }}>
                    {/* The grade badge opens the filing / article; the rest of the row charts the name. The read opens only over the
                        badge, the full height of the row (owner, 2 Dec 2026: "only when you hover to the left"). */}
                    <InfoDot block place="above" onClick={phone ? e => e.stopPropagation() : undefined} className={`-ml-3 flex w-[34px] items-center pl-3 ${phone ? 'h-full' : 'h-[26px]'}`} content={
                      <div className="max-w-[320px]">
                        <div className="font-semibold text-slate-100">{c.ticker}{c.name ? ` — ${c.name}` : ''}</div>
                        <div className="mt-1">{c.summary}</div>
                        {c.url && <ArticleBlurb s={c.ticker} url={c.url} fixture={fixture} />}
                        {c.tags.length > 0 && <div className="mt-1 text-slate-400">{c.tags.join(' · ')}{c.source === 'earnings' ? ' · earnings' : c.source === 'both' ? ' · gapper + earnings' : ''}</div>}
                        <div className="mt-1 text-slate-400">{GRADE_TIP[c.grade]}</div>
                        <div className="mt-1 text-slate-500">{phone ? '' : c.url ? 'Click the grade badge to open the filing or article.' : 'No source link on this read.'}</div>
                      </div>
                    }>
                    {c.url && !phone
                      ? <a href={c.url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
                          className="block w-[22px] text-[9px] font-bold text-center rounded border leading-[14px] hover:brightness-150" style={{ color: gradeC, borderColor: gradeB }}>{c.grade}</a>
                      : <span className="block w-[22px] text-[9px] font-bold text-center rounded border leading-[14px]" style={{ color: gradeC, borderColor: gradeB }}>{c.grade}</span>}
                    </InfoDot>
                    <span className={`font-medium ${on ? 'text-[var(--accent)]' : ''}`}>{c.ticker}</span>
                    <span className="text-right font-medium" style={{ color: dimCnf(c.ticker) ? 'var(--faint)' : cnfColor(metric(c.ticker, 'cnf')) }}>{metric(c.ticker, 'cnf') ?? '—'}</span>
                    <span className="text-right text-[var(--muted)]">{q ? fmt(q.price) : '—'}</span>
                    <span data-chg className="text-right font-medium" title={turn ? TURN_TIP : undefined} style={{ color: chgColor(chg) }}>{chg == null ? '—' : fmtPct1(chg, phone)}</span>
                    {showExt && <span className="text-right" style={{ color: q?.ext ? (q.ext.pct >= 0 ? 'var(--up)' : 'var(--down)') : 'var(--faint)' }}>{q?.ext ? `${q.ext.pct >= 0 ? '+' : ''}${q.ext.pct.toFixed(Math.abs(q.ext.pct) < 10 ? 2 : 1)}%` : '—'}</span>}
                    {!showExt && <span className="text-right text-[var(--muted)]">{fmtBig(metric(c.ticker, 'vol'), phone)}</span>}
                    <span className="text-right text-[var(--muted)]">{fmtBig(metric(c.ticker, 'dvol'), phone)}</span>
                    <span className="text-right" style={{ color: rvolColor(metric(c.ticker, 'rvol')) }}>{metric(c.ticker, 'rvol') != null ? fmtX(metric(c.ticker, 'rvol') as number, phone) : '—'}</span>
                  </div>
              );
            })}
            </>}
        </div>
      )}
    </section>
  );
}

/* `phone` (the phone app, owner 2 Dec 2026): Favorites, the dashboard's cards and the scan lists (no Liquid Leaders), in three screens picked by `show`
   ('market' = dots, Market, Sectors; 'favs' = Favorites, always open; 'movers' = Top Catalysts, then PHONE_ORDER). Both stay mounted, so the swipe order
   runs through all of them. Lists start open; pop-ups open on a tap of the star or grade. */
export default function Watchlists({ onPick: pickChart, fixture, favorites, onRemoveFav, flags, onUnflag, sections, order: favOrder, looseAfter, onSections, phone = false, show = null }: { current: string; onPick: (s: string) => void; fixture: boolean; favorites: string[]; onRemoveFav: (t: string) => void; flags: Flags; onUnflag: (t: string, f: Flag) => void; sections?: FavSection[]; order?: string[]; looseAfter?: string | null; onSections?: (s: FavSection[], order?: string[], looseAfter?: string | null) => void; phone?: boolean; show?: 'market' | 'favs' | 'movers' | null }) {
  /* The list only drives the chart, never follows it (owner, 9 Dec 2026: "it should only display the chart if selected in the list,
     not selected in the list if you select the chart"): the highlighted row is the one last clicked here (or stepped to with ↑ / ↓),
     not the ticker on the active chart, so clicking a chart neither highlights nor scrolls anything in this column. */
  const [current, setCurrent] = useState('');
  const onPick = useCallback((t: string) => { setCurrent(t); pickChart(t); }, [pickChart]);
  const [lists, setLists] = useState<CardList[]>(fixture ? FIXTURE_LISTS : []);
  const [baseQ, setBaseQ] = useState<Record<string, Quote>>({});
  const [fast, setFast] = useState<Fast | null>(null);
  const quotes = useMemo(() => overlay(baseQ, fast), [baseQ, fast]);
  const [live, setLive] = useState<boolean | null>(null);
  const [session, setSession] = useState<string | null>(null);   // live-quotes' market session
  const showExt = session !== 'Open';
  const ROW_COLS = phone ? (showExt ? PHONE_COLS_EXT : PHONE_COLS_RTH) : showExt ? ROW_COLS_EXT : ROW_COLS_RTH;
  const [opened, setOpened] = useState<Set<string>>(new Set());   // every list starts collapsed (owner, 1 Dec 2026)
  /* Default order (owner, 14 Dec 2026: "default sorting should be CHG% hi to low"; was highest dollar volume first): biggest %
     gainers on top in every list — except Top Movers · Losers, which opens with the heaviest red first. */
  // Favorites keep the dragged order once there is one (owner, 15 Dec 2026); a column click still sorts.
  /* $Vol lists sort by $Vol high to low (owner, 19 Dec 2026: "$Vol on both phone and desktop should be sorted by $VOl by default"). */
  /* Before the open the default column is Ext%, this morning's move; Chg% is yesterday's session then (22 Dec 2026). */
  const moveKey: SortKey = session === 'Pre-Market' ? 'ext' : 'chg';
  const defaultSort = (label: string): Sort => (label === FAV && favOrder?.length ? null : label === 'Top Movers · Losers' ? { key: moveKey, dir: 1 }
    : label.startsWith('$Vol') ? { key: 'dvol', dir: -1 } : { key: moveKey, dir: -1 });
  const [sorts, setSorts] = useState<Record<string, Sort>>({});
  /* Colour filter per list (owner, 1 Dec 2026): click the green / yellow / red count in a list's header
     to show only those rows; click it again for all. Remembered in this browser. */
  const [tierOnly, setTierOnly] = useState<Record<string, Tier>>({});
  /* Which of your lists the Favorites box shows: ★ Favorites or one of the six colours (owner, 2 Dec 2026, TradingView's). */
  const [favTab, setFavTab] = useState<Flag | 'main'>('main');
  useEffect(() => { const v = localStorage.getItem('ctt_chart_wl_fav'); if (isFlag(v)) setFavTab(v); }, []);
  const pickFav = (k: Flag | 'main') => { setFavTab(k); localStorage.setItem('ctt_chart_wl_fav', k); };
  /* Any row onto a coloured list without charting it first (owner, 14 Dec 2026): right-click the row, or click the flag
     spot at its left edge. Desktop only; the phone keeps the ☆ on its Chart. */
  const [flagAt, setFlagAt] = useState<{ t: string; x: number; y: number } | null>(null);
  useEffect(() => {
    if (!flagAt) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setFlagAt(null); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [flagAt]);
  const openFlags = (t: string, x: number, y: number) => setFlagAt({ t, x: Math.max(8, Math.min(x, window.innerWidth - 250)), y: Math.max(8, Math.min(y + 6, window.innerHeight - 60)) });
  const mine = useMemo(() => (favTab === 'main' ? favorites : Object.keys(flags).filter(t => flags[t] === favTab)), [favTab, favorites, flags]);
  const [moverTab, setMoverTab] = useState('Top Movers');
  useEffect(() => { const v = localStorage.getItem('ctt_chart_wl_mover'); if (v && isMover(v)) setMoverTab(v); }, []);
  const pickMover = (k: string) => { setMoverTab(k); localStorage.setItem('ctt_chart_wl_mover', k); };
  useEffect(() => { try { const v = JSON.parse(localStorage.getItem('ctt_chart_wl_tier') || '{}'); if (v && typeof v === 'object') setTierOnly(v); } catch { /* none */ } }, []);
  const pickTier = (label: string, k: Tier) => setTierOnly(prev => {
    const next = { ...prev };
    if (next[label] === k) delete next[label]; else next[label] = k;
    localStorage.setItem('ctt_chart_wl_tier', JSON.stringify(next));
    return next;
  });
  const cycle = (label: string, key: SortKey) => setSorts(prev => {
    const cur = label in prev ? prev[label] : defaultSort(label);
    // First click: the natural direction (A→Z, high→low, green first); second flips; third resets.
    const first: 1 | -1 = key === 'ticker' || key === 'tier' ? 1 : -1;
    const next: Sort = !cur || cur.key !== key ? { key, dir: first } : cur.dir === first ? { key, dir: (first * -1) as 1 | -1 } : null;
    return { ...prev, [label]: next };
  });
  // One RVOL per ticker, from whichever card's rows carry it (the scans, Liquid Leaders …).
  const rvolAll = useMemo(() => { const m: Record<string, number> = {}; for (const l of lists) for (const [t, v] of Object.entries(l.rvol ?? {})) if (m[t] == null) m[t] = v; return m; }, [lists]);
  const tierAll = useMemo(() => { const m: Record<string, Tier> = {}; for (const l of lists) for (const [t, v] of Object.entries(l.tiers ?? {})) if (m[t] == null) m[t] = v; return m; }, [lists]);
  const tierOf = useCallback((t: string) => tierAll[t], [tierAll]);
  const cnfAll = useMemo(() => { const m: Record<string, number> = {}; for (const l of lists) for (const [t, v] of Object.entries(l.cnf ?? {})) if (m[t] == null) m[t] = v; return m; }, [lists]);
  const dimCnf = (t: string) => cnfAll[t] == null;   // filled in, not from a scan: it reads low, so it never takes a scan's colour
  /* RVOL for rows no scan card carries (owner, 1 Dec 2026: blank on most Top Catalysts rows): live volume over
     the 20-session average (api/admin/chart/avgvol), paced to the time of day like the scans (paceOf). */
  const [avgVol, setAvgVol] = useState<Record<string, number>>({});
  const [cnfLive, setCnfLive] = useState<Record<string, number>>({});   // CNF for names no card scores (api/admin/chart/cnf)
  const etNow = etMinuteNow();
  const metric = (t: string, k: SortKey): number | null => {
    if (k === 'cnf') return cnfAll[t] ?? cnfLive[t] ?? null;
    const q = quotes[t];
    if (k === 'price') return q?.price ?? null;
    if (k === 'chg') return dayChg(q);
    if (k === 'ext') return q?.ext?.pct ?? null;
    /* Crypto volume arrives in dollars already (FMP; 22 Dec 2026: BTC 6.09B, and only 21M coins exist), so $Vol is it as sent and Vol is coins. */
    if (CRYPTO_T.test(t) && (k === 'vol' || k === 'dvol')) return q?.vol != null && q.price ? (k === 'dvol' ? q.vol : q.vol / q.price) : null;
    if (k === 'vol') return q?.vol ?? null;
    if (k === 'dvol') return q?.vol != null && q.price ? q.vol * q.price : null;
    if (k === 'rvol') {
      if (rvolAll[t] != null) return rvolAll[t];
      const a = avgVol[t];
      return a && q?.vol ? paceOf(q.vol / a, etNow) : null;
    }
    return null;
  };
  const ordered = (l: CardList): string[] => {
    // Default (owner, 1 Dec 2026): highest dollar volume first. A header click overrides it; the
    // third click returns to the card's own order.
    const only = tierOnly[l.label];
    const picked = only ? l.tickers.filter(t => l.tiers[t] === only) : l.tickers;
    const base = picked.length ? picked : l.tickers;   // a colour with no rows left shows them all
    const so = l.label in sorts ? sorts[l.label] : defaultSort(l.label);
    if (!so && l.label === FAV && favOrder?.length) {   // the dragged order; names not placed yet keep the list's order, after them
      const rank = new Map(favOrder.map((t, i) => [t, i]));
      return [...base].sort((a, b) => (rank.get(a) ?? 1e6) - (rank.get(b) ?? 1e6));
    }
    if (!so) return base;
    const val = (t: string): number | string | null => {
      if (so.key === 'ticker') return t;
      if (so.key === 'tier') { const tr = l.tiers[t]; return tr ? TIER_RANK[tr] : null; }
      return metric(t, so.key);
    };
    return [...base].sort((a, b) => {
      const va = val(a), vb = val(b);
      if (va == null || vb == null) return va == null ? (vb == null ? 0 : 1) : -1;   // blanks last
      return (typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number)) * so.dir;
    });
  };

  useEffect(() => { if (fixture) { setLists(FIXTURE_LISTS); return; } return subscribeCards(setLists); }, [fixture]);
  useEffect(() => { publishListingQuotes(quotes); }, [quotes]);   // the New listings pane shows each name's % from these
  useEffect(() => {
    try { setOpened(new Set(JSON.parse(localStorage.getItem(phone ? 'ctt_phone_wl_open' : 'ctt_chart_wl_open') || (phone ? JSON.stringify([FAV, ...PHONE_ORDER]) : '[]')))); } catch { /* none */ }
  }, [phone]);
  const toggle = (label: string) => setOpened(prev => {
    const next = new Set(prev);
    if (next.has(label)) next.delete(label); else next.add(label);
    localStorage.setItem(phone ? 'ctt_phone_wl_open' : 'ctt_chart_wl_open', JSON.stringify([...next]));
    return next;
  });

  // Fixed order: the dashboard's cards as the dashboard lists them, then the scans as the Scanners page does.
  const shown = useMemo(() => {
    const order = phone ? PHONE_ORDER : ORDER;
    const rank = (label: string) => { const i = order.findIndex(k => label.startsWith(k)); return i < 0 ? order.length : i; };
    // No Institutional Buys / Selling here (owner, 3 Dec 2026): the Large orders tab has them.
    // Low-Price Runners and $Vol Summary always show, so an empty one reads as empty rather than gone (owner, 26 and 28 Dec 2026).
    const KEEP = [RUNNERS_LABEL, '$Vol Summary'];
    const withKept: CardList[] = lists.length ? [...lists, ...KEEP.filter(k => !lists.some(l => l.label === k)).map(label => ({ label, tickers: [], tiers: {}, rvol: {}, cnf: {} }))] : lists;
    const all = withKept.filter(l => (l.tickers.length || KEEP.includes(l.label)) && !(phone && !PHONE_ORDER.some(k => l.label.startsWith(k))) && !l.label.startsWith('Institutional Buys') && !(phone && isLeaders(l.label))).sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
    const movers = all.filter(l => isMover(l.label));
    const pick = movers.find(l => l.label === moverTab) ?? movers.find(l => l.label === 'Top Movers') ?? movers[0];
    const cards = all.filter(l => !isMover(l.label) || l === pick);
    /* Favorites first, always shown (owner, 30 Nov 2026). A ticker's colour is the one a card gives it. */
    const tiers: Record<string, Tier> = {};
    for (const t of mine) for (const l of cards) { const tr = l.tiers[t]; if (tr) { tiers[t] = tr; break; } }
    // Favorites renders above Top Catalysts; under Catalysts come Social Sentiment, then the rest (owner, 1 Dec 2026).
    if (phone) return [{ label: FAV, tickers: mine, tiers, rvol: {}, cnf: {} }, ...cards];
    const SS = 'Social Sentiment';
    return [...cards.filter(l => l.label === SS), { label: FAV, tickers: mine, tiers, rvol: {}, cnf: {} }, ...cards.filter(l => l.label !== SS)];
  }, [lists, mine, moverTab, phone]);
  const reversing = useReversing(quotes, [...mine, ...shown.flatMap(l => l.tickers)], fixture);
  const [catTickers, setCatTickers] = useState<string[]>([]);
  /* ★ = news behind the move (CTT's own: scan article / headline, catalyst read) — one batch lookup
     every 10 min for the shown tickers (api/admin/chart/news-flags). */
  const [newsFlags, setNewsFlags] = useState<Record<string, true>>({});
  // One sorted, de-duplicated list: the same URL every poll, so the edge cache holds (see route).
  /* Webull's snapshot takes 100 symbols: the open lists (and Favorites) get them first, then the
     catalysts, then the rest — before, an alphabetical cut left open lists blank past ~M. Sorted
     afterwards so the URL (edge-cache key) only changes when the set does. */
  const newLog = useSyncExternalStore(subscribeListings, getListings, getServerListings).log;
  const symKey = useMemo(() => {
    // The Sectors card's 11 SPDR funds always get a quote (owner, 15 Dec 2026).
    const first = [...Object.values(SECTOR_ETF), ...shown.filter(l => opened.has(openKey(l.label)) || l.label === FAV).flatMap(l => l.tickers)];
    const newNames = [...new Set(newLog.flatMap(a => a.tickers))].slice(0, 30);   // the newest, so the New listings tab has their %
    return Array.from(new Set([...first, ...newNames, ...catTickers, ...shown.flatMap(l => l.tickers)])).slice(0, 100).sort().join(',');
  }, [shown, catTickers, opened, newLog]);

  // The usual volume for the quoted names without a card RVOL; sorted so the browser cache key only moves with the set.
  // Only names not asked for yet, after the lists settle (1.5 s), so cards arriving one by one don't re-ask.
  const [avgAsked, setAvgAsked] = useState<Set<string>>(() => new Set());
  const avgKey = useMemo(() => symKey.split(',').filter(t => t && rvolAll[t] == null && !avgAsked.has(t)).sort().join(','), [symKey, rvolAll, avgAsked]);
  useEffect(() => {
    if (fixture || !avgKey) return;
    // No cancel flag: marking the names as asked re-runs this effect, and the answer must still land.
    const t = setTimeout(() => {
      const ask = avgKey.split(',');
      setAvgAsked(prev => new Set([...prev, ...ask]));
      fetch(`/api/admin/chart/avgvol?s=${avgKey}`).then(r => (r.ok ? r.json() : null))
        .then(j => { if (j?.avg) setAvgVol(prev => ({ ...prev, ...j.avg })); }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [avgKey, fixture]);

  // CNF for the shown names no scan lists (owner, 2 Dec 2026: "CNF isn't fully populating"). Asked after the lists settle.
  const cnfKey = useMemo(() => [...new Set([...mine, ...catTickers, ...shown.flatMap(l => l.tickers)])].filter(t => cnfAll[t] == null).slice(0, 60).sort().join(','), [mine, catTickers, shown, cnfAll]);
  useEffect(() => {
    if (fixture || !cnfKey) return;
    let on = true;
    const load = () => fetch(`/api/admin/chart/cnf?s=${cnfKey}`).then(r => (r.ok ? r.json() : null)).then(j => { if (on && j?.cnf) setCnfLive(prev => ({ ...prev, ...j.cnf })); }).catch(() => {});
    const t = setTimeout(load, 4000);
    const stop = poll(load, pollMs.marketHours(300_000, 3_600_000));
    return () => { on = false; clearTimeout(t); stop(); };
  }, [cnfKey, fixture]);

  const flagKey = useMemo(() => Array.from(new Set(shown.flatMap(l => l.tickers))).sort().join(','), [shown]);
  useEffect(() => {
    if (fixture) { setNewsFlags({ NVDA: true, MU: true, MRVL: true }); return; }
    if (!flagKey) return;
    let on = true;
    const load = () => fetch(`/api/admin/chart/news-flags?s=${flagKey}`).then(r => (r.ok ? r.json() : null)).then(j => { if (on && j?.flags) setNewsFlags(j.flags); }).catch(() => {});
    const t = setTimeout(load, 1500);   // after the lists settle
    const stop = poll(load, 600_000);
    return () => { on = false; clearTimeout(t); stop(); };
  }, [flagKey, fixture]);
  useEffect(() => {
    if (fixture || !symKey) return;
    let on = true;
    const load = () => fetch(`/api/live-quotes?s=${symKey}`).then(r => (r.ok ? r.json() : null)).then(j => {
      if (!on || !j) return;
      setBaseQ(prev => ({ ...prev, ...(j.quotes ?? {}) })); setLive(!!j.live); if (typeof j.session === 'string') setSession(j.session);
    }).catch(() => {});
    load();
    const stop = poll(load, pollMs.marketHours(30_000, 300_000));
    return () => { on = false; stop(); };
  }, [symKey, fixture]);
  /* Every 2 s, 4:00-20:00 ET on a trading day, while this tab is in sight (owner, 9 Dec 2026: "how do we make these realtime?"):
     the FMP price for the same names, laid over the Webull base above. One request at a time. */
  useEffect(() => {
    if (fixture || !symKey) return;
    let on = true, busy = false;
    const inSession = () => { const m = etMinuteNow(); return m >= 240 && m < 1200 && isTradingDay(new Date()); };
    const load = () => {
      if (busy || !inSession()) return;
      busy = true;
      fetch(`/api/admin/chart/list-quotes?s=${symKey}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => {
        if (on && j && (j.phase === 'rth' || j.phase === 'pre' || j.phase === 'post')) setFast({ phase: j.phase, at: Date.now(), quotes: j.quotes ?? {} });
      }).catch(() => {}).finally(() => { busy = false; });
    };
    load();
    const stop = poll(load, () => (inSession() ? 2_000 : 60_000));
    return () => { on = false; stop(); };
  }, [symKey, fixture]);

  /* ↑ / ↓ steps through every row on screen, top to bottom, from one open list into the next (owner, 2 Dec 2026: "even from
     list to list… sequential"). Read from the page, so it is always the order shown; folded lists are skipped. A ticker can
     be on several lists, so the row stepped to or clicked is remembered as list + ticker. */
  const rootRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    const top = topRef.current;
    let box: HTMLElement | null = top?.parentElement ?? null;
    while (box && !/(auto|scroll)/.test(getComputedStyle(box).overflowY)) box = box.parentElement;
    if (phone || !top || !box) return;
    const col = box;
    const fit = () => {
      const h = top.offsetHeight, ok = h > 0 && h <= 0.7 * col.clientHeight;
      setStuck(ok);
      col.style.scrollPaddingTop = ok ? `${h}px` : '';   // a row brought into view stops below it, not behind it
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(top); ro.observe(col);
    return () => { ro.disconnect(); col.style.scrollPaddingTop = ''; };
  }, [phone]);
  const atRow = useRef<{ list: string; t: string } | null>(null);
  const rowFor = useCallback((t: string) => {
    const rows = [...(rootRef.current?.querySelectorAll<HTMLElement>('[data-wl-row]') ?? [])];
    const a = atRow.current;
    const here = a && a.t === t ? rows.findIndex(r => r.dataset.wlRow === t && r.dataset.wlList === a.list) : -1;
    return { rows, i: here >= 0 ? here : rows.findIndex(r => r.dataset.wlRow === t) };
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (/^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '') || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;   // ⌘↑↓ zoom, ⇧↑↓ chart tabs
      const { rows, i } = rowFor(current);
      if (!rows.length) return;
      e.preventDefault();
      const row = rows[i < 0 ? 0 : Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      const t = row.dataset.wlRow!;
      atRow.current = { list: row.dataset.wlList ?? '', t };
      favSel.current = row.dataset.wlList === FAV ? t : null;
      row.scrollIntoView({ block: 'nearest' });
      if (t !== current) onPick(t);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, onPick, rowFor]);

  /* Delete (the Mac's delete key is Backspace) takes the highlighted Favorites row off the list shown (owner, 15 Dec 2026). Only
     while the last click (or ↑ / ↓) was on a Favorites row: a click anywhere else ends it, so a selected drawing or the typed
     share count still get the key. Caught before the chart's own Delete. Desktop only. */
  const favSel = useRef<string | null>(null);
  useEffect(() => {
    if (phone) return;
    const down = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) favSel.current = null; };
    const key = (e: KeyboardEvent) => {
      const t = favSel.current, el = e.target as HTMLElement | null;
      if (!t || (e.key !== 'Delete' && e.key !== 'Backspace') || e.metaKey || e.ctrlKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '') || el?.isContentEditable) return;
      e.preventDefault(); e.stopImmediatePropagation();
      favSel.current = null;
      if (favTab === 'main') { if (favorites.includes(t)) onRemoveFav(t); }
      else if (flags[t] === favTab) onUnflag(t, favTab);
    };
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('pointerdown', down, true); window.removeEventListener('keydown', key, true); };
  }, [phone, favTab, favorites, flags, onRemoveFav, onUnflag]);

  /* The column stays where it was scrolled (owner, 9 Dec 2026: "this needs to stay for what's displayed. When I click on a chart,
     it resets the view"): it used to scroll to the charted ticker whenever it changed, so a click on another chart pane jumped
     the list. Only ↑ / ↓ (above) brings its row into view. */

  /* Favorites' sections (owner, 15 Dec 2026, like TradingView's): named, collapsible groups. A stock is dragged into one (drag
     only, desktop); "+ Section" in the list adds one; the header's ✎ (or a double-click) renames, × deletes it and its stocks
     go back above the sections. Rows keep the list's sort inside each section. Saved with Favorites (KV), so every device sees
     them; which are folded is this browser's. The phone shows them, without editing. */
  const secs = useMemo(() => sections ?? [], [sections]);
  const [secClosed, setSecClosed] = useState<Set<string>>(() => new Set());
  useEffect(() => { try { setSecClosed(new Set(JSON.parse(localStorage.getItem('ctt_chart_fav_sec_closed') || '[]'))); } catch { /* none */ } }, []);
  const toggleSec = (n: string) => setSecClosed(prev => {
    const next = new Set(prev);
    if (next.has(n)) next.delete(n); else next.add(n);
    try { localStorage.setItem('ctt_chart_fav_sec_closed', JSON.stringify([...next])); } catch { /* storage off */ }
    return next;
  });
  const [dragT, setDragT] = useState<string | null>(null);     // a stock being dragged
  const [dragSec, setDragSec] = useState<string | null>(null); // a section being dragged (by its header)
  const [dropAt, setDropAt] = useState<string | null>(null);   // under the drag: 'row:T', 'sec:NAME' or 'loose'
  const [secEdit, setSecEdit] = useState<{ was: string | null; name: string } | null>(null);   // was null = a new section
  const canEditSecs = !phone && !!onSections;   // on ★ and every colour list (owner, 15 Dec 2026: works from the green list)
  const endDrag = () => { setDragT(null); setDragSec(null); setDropAt(null); };
  /** A stock dropped: into section `name` ('' = none), before stock `before` (or at the section's end). The order starts from the
   *  rows as shown, so the list switches to the dragged order and nothing else moves. */
  const placeStock = (t: string, name: string, before: string | null, shown: string[]) => {
    if (!onSections || t === before) return;
    const next = secs.map(x => ({ ...x, tickers: x.tickers.filter(y => y !== t) }));
    const i = name ? next.findIndex(x => x.name === name) : -1;
    if (i >= 0) next[i] = { ...next[i], tickers: [...next[i].tickers, t] };
    const secOf = new Map<string, string>(); for (const x of next) for (const y of x.tickers) secOf.set(y, x.name);
    const seq = shown.filter(y => y !== t);
    let at = before ? seq.indexOf(before) : -1;
    if (at < 0) { const lastIn = seq.reduce((k, y, j) => ((secOf.get(y) ?? '') === name ? j : k), -1); at = lastIn < 0 ? seq.length : lastIn + 1; }
    seq.splice(at, 0, t);
    onSections(next, [...seq, ...(favOrder ?? []).filter(y => !seq.includes(y))]);
    setSorts(prev => ({ ...prev, [FAV]: null }));
  };
  /* The blocks in order: each section, and the no-section stocks (LOOSE) as a block of their own that moves like one (owner,
     15 Dec 2026: with one section it could not go above them). */
  const blocks = useMemo(() => {
    const names = secs.map(x => x.name), at = looseAfter && names.includes(looseAfter) ? names.indexOf(looseAfter) + 1 : 0;
    const b = [...names]; b.splice(at, 0, LOOSE);
    return b;
  }, [secs, looseAfter]);
  /** A block dropped anywhere on block `target` (header or rows): moving up lands above it, moving down below it. */
  const placeBlock = (name: string, target: string) => {
    if (!onSections || name === target) return;
    const from = blocks.indexOf(name), to = blocks.indexOf(target);
    if (from < 0 || to < 0) return;
    const next = [...blocks];
    next.splice(from, 1);
    next.splice(to, 0, name);
    const lp = next.indexOf(LOOSE);
    onSections(next.filter(b => b !== LOOSE).map(n => secs.find(x => x.name === n)!), undefined, lp === 0 ? null : next[lp - 1]);
  };
  const over = (key: string) => (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; if (dropAt !== key) setDropAt(key); };
  /** A drop target: a stock row (key row:T), a section header (sec:NAME) or a group's empty space. */
  const dropProps = (name: string, shown: string[]) => (canEditSecs ? {
    onDragOver: (e: React.DragEvent) => { if (dragT || (dragSec && dragSec !== (name || LOOSE))) over(name ? `sec:${name}` : 'loose')(e); },
    onDragEnter: (e: React.DragEvent) => { if (dragT || (dragSec && dragSec !== (name || LOOSE))) over(name ? `sec:${name}` : 'loose')(e); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); if (dragT) placeStock(dragT, name, null, shown); else if (dragSec) placeBlock(dragSec, name || LOOSE); endDrag(); },
  } : {});
  const rowDrop = (t: string, name: string, shown: string[]) => (canEditSecs ? {
    onDragOver: (e: React.DragEvent) => { if (dragT) over(`row:${t}`)(e); },
    onDragEnter: (e: React.DragEvent) => { if (dragT) over(`row:${t}`)(e); },
    onDrop: (e: React.DragEvent) => { if (!dragT) return; e.preventDefault(); e.stopPropagation(); placeStock(dragT, name, t, shown); endDrag(); },   // a section's drop goes on to its section
  } : {});
  const headDrop = (name: string, shown: string[]) => (canEditSecs ? {
    onDragOver: (e: React.DragEvent) => { if (dragT || (dragSec && dragSec !== (name || LOOSE))) over(name ? `sec:${name}` : 'loose')(e); },
    onDragEnter: (e: React.DragEvent) => { if (dragT || (dragSec && dragSec !== (name || LOOSE))) over(name ? `sec:${name}` : 'loose')(e); },
    onDrop: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); if (dragSec) placeBlock(dragSec, name || LOOSE); else if (dragT) placeStock(dragT, name, null, shown); endDrag(); },
  } : {});
  const dragProps = (t: string) => (canEditSecs ? {
    draggable: true,
    onDragStart: (e: React.DragEvent) => { e.dataTransfer.setData('text/plain', t); e.dataTransfer.effectAllowed = 'move'; setDragT(t); },
    onDragEnd: endDrag,
  } : {});
  const LINE = 'inset 0 2px 0 var(--accent)';   // where the drop lands: above this row / section
  const saveSecName = () => {
    const e = secEdit;
    setSecEdit(null);
    if (!e || !onSections) return;
    const name = e.name.trim().slice(0, 24);
    if (!name || name === e.was || secs.some(x => x.name.toUpperCase() === name.toUpperCase() && x.name !== e.was)) return;
    onSections(e.was == null ? [...secs, { name, tickers: [] }] : secs.map(x => (x.name === e.was ? { ...x, name } : x)), undefined, e.was != null && e.was === looseAfter ? name : undefined);
  };
  const secInput = secEdit && (
    <input autoFocus value={secEdit.name} maxLength={24} placeholder="Section name" aria-label="Section name"
      onChange={e => setSecEdit({ ...secEdit, name: e.target.value })} onBlur={saveSecName}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Enter') saveSecName(); if (e.key === 'Escape') setSecEdit(null); }}
      className="h-5 w-40 rounded border border-[var(--line2)] bg-[var(--panel)] px-1.5 text-[11px] normal-case tracking-normal text-[var(--text)] outline-none focus:border-[var(--accent)]" />
  );
  /** Favorites' rows (★ or a colour list) grouped by section; any other list as it is. */
  const groupRows = (l: CardList, list: string[], render: (t: string) => React.ReactNode) => {
    if (l.label !== FAV || (!secs.length && !secEdit)) return list.map(render);
    const inSec = new Map<string, string>();
    for (const x of secs) for (const t of x.tickers) inSec.set(t, x.name);
    const ring = (k: string) => ((dragT || dragSec) && dropAt === k ? 'rounded-md outline outline-1 -outline-offset-1 outline-[var(--accent)]' : '');
    /** A block's header: drag it to move the block; click folds it. The no-section block's has no rename / delete. */
    const head = (id: string, label: string, count: number, closed: boolean) => {
      const real = id !== LOOSE;
      return (
        <div {...headDrop(real ? id : '', list)} draggable={canEditSecs && secEdit?.was !== id}
          onDragStart={canEditSecs ? e => { e.dataTransfer.setData('text/plain', label); e.dataTransfer.effectAllowed = 'move'; setDragSec(id); } : undefined}
          onDragEnd={canEditSecs ? endDrag : undefined}
          className={`group/sec flex items-center gap-1.5 px-3 h-7 text-[10px] uppercase tracking-[0.1em] text-[var(--faint)] select-none ${canEditSecs ? 'cursor-grab active:cursor-grabbing' : ''} ${dragSec === id ? 'opacity-40' : ''}`}>
          {real && secEdit?.was === id ? secInput : (
            <button onClick={() => toggleSec(id)} onDoubleClick={canEditSecs && real ? () => setSecEdit({ was: id, name: id }) : undefined}
              title={closed ? 'Show this section' : 'Fold this section'} className="flex items-center gap-1.5 hover:text-[var(--muted)]">
              <span className={`inline-block transition-transform ${closed ? '' : 'rotate-90'}`}>›</span>
              <span>{label}</span>
              <span className="normal-case tracking-normal opacity-70">{count}</span>
            </button>
          )}
          {canEditSecs && real && secEdit?.was !== id && (
            <span className="ml-auto flex items-center gap-2.5 opacity-0 group-hover/sec:opacity-100">
              <button title="Rename this section" aria-label={`Rename ${id}`} onClick={() => setSecEdit({ was: id, name: id })} className="hover:text-[var(--text)]">✎</button>
              <button title="Delete this section (its stocks stay in Favorites)" aria-label={`Delete ${id}`} className="text-[13px] leading-none hover:text-[var(--down)]"
                onClick={() => { const i = blocks.indexOf(id), prev = blocks[i - 1]; onSections?.(secs.filter(y => y.name !== id), undefined, id === looseAfter ? (prev && prev !== LOOSE ? prev : null) : undefined); }}>×</button>
            </span>
          )}
        </div>
      );
    };
    return (
      <>
        {blocks.map((b, bi) => {
          if (b === LOOSE) {
            const rows = list.filter(t => !inSec.has(t)), closed = bi > 0 && secClosed.has(LOOSE);
            if (bi > 0 && !rows.length && !dragT) return null;
            return (
              <div key={LOOSE} {...dropProps('', list)} className={ring('loose')}>
                {/* Under a section, the no-section stocks get a header so they don't read as that section's. */}
                {bi > 0 && rows.length > 0 && head(LOOSE, 'Other', rows.length, closed)}
                {!closed && rows.map(render)}
                {dragT && !rows.length && <p className="px-3.5 text-[10px] leading-[24px] text-[var(--faint)]">Drop here for no section</p>}
              </div>
            );
          }
          const rows = list.filter(t => inSec.get(t) === b), closed = secClosed.has(b);
          return (
            <div key={b} {...dropProps(b, list)} className={ring(`sec:${b}`)}>
              {head(b, b, rows.length, closed)}
              {!closed && rows.map(render)}
              {!closed && !rows.length && <p className="px-3.5 text-[10px] leading-[22px] text-[var(--faint)]">{canEditSecs ? 'Drag stocks here.' : 'Empty.'}</p>}
            </div>
          );
        })}
        {secEdit?.was === null && <div className="flex items-center px-3 h-7">{secInput}</div>}
      </>
    );
  };

  const favSecOf = new Map<string, string>(); for (const x of secs) for (const t of x.tickers) favSecOf.set(t, x.name);
  const renderList = (l: CardList, li: number) => {
            const groupHead = isScan(l.label) && (li === 0 || !isScan(shown[li - 1].label));
            const key = openKey(l.label);
            const open = opened.has(key) || (phone && l.label === FAV);
            const favRows = l.label === FAV ? ordered(l) : [];   // Favorites' rows in the order shown, for a drop
            return (
              <React.Fragment key={l.label}>
              {/* The Watchlists heading sits over Favorites, which renders above Top Catalysts (owner, 1 Dec 2026). */}
              {l.label === FAV && (
                <div className="flex items-center px-1 pt-1">
                  <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Watchlists</h3>
                  <span className="ml-auto flex items-center gap-1.5 text-[10px] text-[var(--faint)]">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ background: live ? 'var(--up)' : live === false ? 'var(--warn)' : 'var(--faint)' }} />
                    {fixture ? 'sample' : live ? 'live' : live === false ? 'delayed' : 'loading'}
                  </span>
                </div>
              )}
              {groupHead && <h3 className="px-1 pt-3 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Scanners</h3>}
              {isLeaders(l.label) && (li === 0 || !isLeaders(shown[li - 1].label)) && <h3 className="px-1 pt-3 pb-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Liquid Leaders</h3>}
              <section className="rounded-xl bg-[var(--raise)] overflow-hidden">
                {(() => {
                  /* The list's colour mix (owner, 1 Dec 2026): how many green / yellow / red rows it
                     holds, as counts and a bar, and the header tinted by whichever colour leads. */
                  const n = { green: 0, yellow: 0, red: 0 };
                  for (const t of l.tickers) { const tr = l.tiers[t]; if (tr) n[tr]++; }
                  const total = n.green + n.yellow;   // red is not shown (owner, 1 Dec 2026)
                  const lead: Tier | null = !total ? null : n.green >= n.yellow ? 'green' : 'yellow';
                  const C: Record<Tier, string> = { green: 'var(--up)', yellow: 'var(--warn)', red: 'var(--down)' };
                  return (
                    <button onClick={() => toggle(key)} aria-expanded={open} style={{ background: lead ? HEAD_TINT[lead] : undefined }}
                      className="relative w-full flex items-center gap-2 px-3.5 h-10 text-left">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ background: lead ? C[lead] : cardColor(l.label) }} />
                      <span className="font-medium text-[13px] truncate">{l.label === FAV && favTab !== 'main' ? `${flagName(favTab)} list` : openKey(l.label)}</span>
                      {isMover(l.label) && (
                        <span className="flex items-center gap-0.5 text-[10px] font-medium shrink-0">
                          {MOVER_TABS.filter(([k]) => lists.some(x => x.label === k && x.tickers.length)).map(([k, txt]) => (
                            <span key={k} role="button" onClick={e => { e.stopPropagation(); pickMover(k); if (!open) toggle('Top Movers'); }}
                              className={`px-1.5 h-[18px] grid place-items-center rounded-md cursor-pointer ${l.label === k ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--faint)] hover:text-[var(--muted)]'}`}>{txt}</span>
                          ))}
                        </span>
                      )}
                      <span className="ml-auto flex items-center gap-1.5 text-[11px] tabular-nums whitespace-nowrap shrink-0 opacity-75">
                        {SHOWN_TIERS.map(k => n[k] > 0 && (
                          <span key={k} role="button" title={tierOnly[l.label] === k ? 'Show every row' : `Show only ${k}`}
                            onClick={e => { e.stopPropagation(); pickTier(l.label, k); if (!open) toggle(key); }}
                            style={{ color: C[k], opacity: tierOnly[l.label] && tierOnly[l.label] !== k ? 0.35 : 1 }}
                            className={`px-1 -mx-0.5 rounded hover:bg-white/10 cursor-pointer ${tierOnly[l.label] === k ? 'underline underline-offset-2 font-semibold' : ''}`}>{n[k]}</span>
                        ))}
                        <span className="text-[var(--faint)]">/ {l.tickers.length}</span>
                      </span>
                      <span className={`text-[10px] text-[var(--faint)] transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
                      {total > 0 && (
                        <span className="absolute left-3 right-3 bottom-0 h-px flex opacity-50">
                          {SHOWN_TIERS.map(k => n[k] > 0 && <span key={k} style={{ width: `${(n[k] / l.tickers.length) * 100}%`, background: C[k] }} />)}
                        </span>
                      )}
                    </button>
                  );
                })()}
                {open && (
                  <div className="pb-2">
                    {l.label === RUNNERS_LABEL && <p className="px-3.5 pt-2 text-[11px] text-[var(--muted)]">$1–$20, up 25%+, 1M+ shares, 5x usual volume. Not tested. These halt often, and stops can fill far away.</p>}
                    {l.label === '$Vol Summary' && !l.tickers.length && <p className="px-3.5 py-2 text-[11px] text-[var(--faint)]">Nothing here right now: no 4%+ movers on heavy dollar volume in the last scan.</p>}
                    {l.label === RUNNERS_LABEL && !l.tickers.length && <p className="px-3.5 py-2 text-[11px] text-[var(--faint)]">Nothing qualifies right now. Fills after 9:30 ET on trading days.</p>}
                    {l.label === FAV && (
                      <div className="flex items-center px-3 pt-2 pb-1.5">
                        <FlagRow big={phone} on={k => k === favTab} onStar={() => pickFav('main')} onFlag={pickFav}
                          labels={k => (k === 'main' ? `Favorites (${favorites.length})` : `${flagName(k)} list (${Object.values(flags).filter(f => f === k).length})`)} />
                        {canEditSecs && <button onClick={() => setSecEdit({ was: null, name: '' })} title="Add a section to Favorites, then drag stocks into it"
                          className="ml-auto text-[10px] text-[var(--faint)] hover:text-[var(--text)]">+ Section</button>}
                      </div>
                    )}
                    <div className={`grid ${ROW_COLS} items-center gap-1.5 px-3 h-6 text-[9px] uppercase tracking-[0.08em] text-[var(--faint)] select-none`}>
                      {([['tier', '', 'Colour'], ['ticker', 'Ticker', 'Ticker'], ['cnf', 'CNF', 'CNF score'], ['price', 'Price', 'Price'], ['chg', 'Chg%', 'Regular session change (before the open: yesterday’s) · blue row = was down today and is coming back up'], ['ext', 'Ext%', 'Extended hours: pre-market vs yesterday’s close, after-hours vs today’s close'], ['vol', 'Vol', 'Volume today'], ['dvol', '$Vol', 'Dollar volume today'], ['rvol', 'RVol', 'Relative volume']] as [SortKey, string, string][]).filter(([k]) => (k !== 'ext' || showExt) && (k !== 'vol' || !showExt)).map(([k, txt, tip]) => {
                        const so = l.label in sorts ? sorts[l.label] : defaultSort(l.label);
                        const arrow = so?.key === k ? (so.dir === 1 ? (k === 'ticker' || k === 'tier' ? ' ↑' : ' ↑') : ' ↓') : '';
                        return (
                          <button key={k} onClick={() => cycle(l.label, k)} title={`Sort by ${tip.toLowerCase()}`}
                            className={`${k === 'ticker' || k === 'tier' ? 'text-left' : 'text-right'} ${so?.key === k ? 'text-[var(--accent)]' : 'hover:text-[var(--muted)]'}`}>
                            {k === 'tier' ? '' : txt}{arrow}
                          </button>
                        );
                      })}
                    </div>
                    {l.label === FAV && l.tickers.length === 0 && <p className="px-3.5 py-2 text-[11px] text-[var(--muted)]">{favTab === 'main' ? (phone ? 'Empty. The ☆ on the Chart adds the stock.' : 'Empty. ⌥W or the ☆ by the ticker adds the charted one.') : `Empty. ${phone ? 'Tap the ☆ on the Chart' : 'Click the flag by the ticker'}, then ${favTab}.`}</p>}
                    {groupRows(l, l.label === FAV ? favRows : ordered(l), t => {
                      const q = quotes[t];
                      const on = t === current, turn = reversing(t);
                      const tier = l.tiers[t];
                      const star = newsFlags[t] ? <span className="text-[8px] leading-none text-[#facc15]">★</span> : null;
                      /* The news pop-up opens only over the ★, the full height of the row (owner, 2 Dec 2026: the whole-row
                         hover "is annoying"). No ★, no pop-up. */
                      const starHover = (cell: React.ReactNode) => (star ? (
                        <InfoDot block place="above" onClick={phone ? e => e.stopPropagation() : undefined} className={phone ? '-ml-3 flex h-full w-[34px] items-center justify-center pl-3' : '-ml-3 flex h-[26px] w-[26px] items-center justify-center pl-[6px]'} content={
                          <div className="max-w-[300px]">
                            <div className="font-semibold text-slate-100">{t}{tier ? <span className="ml-2 font-normal text-slate-400">{tier[0].toUpperCase()}{tier.slice(1)} on the {l.label} checklist</span> : null}</div>
                            <CatalystBlurb s={t} fixture={fixture} />
                          </div>
                        }>{cell}</InfoDot>
                      ) : cell);
                      return (
                        <button key={t} data-wl-row={t} data-wl-list={l.label} onClick={ev => { onPick(t); favSel.current = l.label === FAV ? t : null; atRow.current = { list: l.label, t }; ev.currentTarget.blur(); }} {...(l.label === FAV ? { ...dragProps(t), ...rowDrop(t, favSecOf.get(t) ?? '', favRows) } : {})}
                          onContextMenu={phone ? undefined : ev => { ev.preventDefault(); openFlags(t, ev.clientX, ev.clientY); }}
                          style={{ background: on ? 'var(--accent-soft)' : tier && tier !== 'red' ? TINT[tier] : undefined, ...(l.label === FAV && dragT && dropAt === `row:${t}` ? { boxShadow: LINE } : {}), ...(dragT === t && l.label === FAV ? { opacity: 0.4 } : {}) }}
                          className={`group/row relative w-full grid ${ROW_COLS} items-center gap-1.5 px-3 h-[26px] text-left outline-none text-[11px] tabular-nums transition-[filter] hover:brightness-125 ${on ? 'ring-1 ring-inset ring-[var(--accent)]' : ''} ${turn ? TURN_ROW : ''}`}>
                          {phone ? (flags[t] && <span className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2"><FlagIcon f={flags[t]} size={8} /></span>) : (
                            <span role="button" aria-label={`Coloured lists for ${t}`} title="Coloured lists (or right-click the row)"
                              onClick={e => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); openFlags(t, r.left, r.bottom); }}
                              className={`absolute left-0 top-0 grid h-full w-3 place-items-center ${flags[t] ? '' : 'opacity-0 group-hover/row:opacity-50 hover:!opacity-100'}`}>
                              {flags[t] ? <FlagIcon f={flags[t]} size={7} /> : <svg width={7} height={7} viewBox="0 0 10 10" fill="none" stroke="var(--muted)" strokeWidth={1.5} aria-hidden="true" className="block"><path d="M1 1h8L6.5 5 9 9H1z" /></svg>}
                            </span>
                          )}
                          {l.label === FAV ? (
                            /* Favorites: the dot turns into a remove × while the row is hovered (owner, 1 Dec 2026). */
                            starHover(<span className="relative w-2 h-3 grid place-items-center">
                              <span className={phone ? '' : 'group-hover/row:opacity-0'}>{star}</span>
                              {/* not on the phone: a tap there removed the stock by accident; the ☆ on its Chart does it */}{!phone && <span role="button" aria-label={`Remove ${t} from this list`} title={`Remove ${t} from this list`}
                                onClick={e => { e.stopPropagation(); if (favTab === 'main') onRemoveFav(t); else onUnflag(t, favTab); }}
                                className="absolute inset-0 -m-1 grid place-items-center text-[13px] leading-none opacity-0 group-hover/row:opacity-100 text-[var(--muted)] hover:text-[var(--down)]">×</span>}
                            </span>)
                          ) : (
                            /* No checklist dot (owner, 1 Dec 2026 — the row tint carries the colour); the news ★ lives here. */
                            starHover(<span className="grid h-full place-items-center">{star}</span>)
                          )}
                          <span className={`font-medium ${on ? 'text-[var(--accent)]' : ''}`}>{t}</span>
                          <span className="text-right font-medium" style={{ color: dimCnf(t) ? 'var(--faint)' : cnfColor(metric(t, 'cnf')) }}>{metric(t, 'cnf') ?? '—'}</span>
                          <span className="text-right text-[var(--muted)]">{q ? fmt(q.price) : '—'}</span>
                          <span data-chg className="text-right font-medium" title={turn ? TURN_TIP : undefined} style={{ color: chgColor(dayChg(q)) }}>
                            {q ? fmtPct1(dayChg(q) ?? 0, phone) : '—'}
                          </span>
                          {showExt && <span className="text-right" title={q?.ext ? `Extended hours ${fmt(q.ext.price)}` : 'No extended-hours trade'}
                            style={{ color: q?.ext ? (q.ext.pct >= 0 ? 'var(--up)' : 'var(--down)') : 'var(--faint)' }}>
                            {q?.ext ? `${q.ext.pct >= 0 ? '+' : ''}${q.ext.pct.toFixed(Math.abs(q.ext.pct) < 10 ? 2 : 1)}%` : '—'}
                          </span>}
                          {!showExt && <span className="text-right text-[var(--muted)]">{fmtBig(metric(t, 'vol'), phone)}</span>}
                          <span className="text-right text-[var(--muted)]">{fmtBig(metric(t, 'dvol'), phone)}</span>
                          <span className="text-right" style={{ color: rvolColor(metric(t, 'rvol')) }}>{metric(t, 'rvol') != null ? fmtX(metric(t, 'rvol') as number, phone) : '—'}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
              </React.Fragment>
            );
  };

  // After Movers on the phone, so a swipe runs in the tabs' order.
  const favList = (
      <div className={phone && show !== 'favs' ? 'hidden' : phone ? 'px-2 py-3' : 'px-3 pb-2.5'}>
        {shown.map((l, li) => (l.label === FAV ? renderList(l, li) : null))}
      </div>
  );
  return (
    <div ref={rootRef} className="text-[12px]"
      onClickCapture={e => { const r = (e.target as HTMLElement).closest<HTMLElement>('[data-wl-row]'); if (r) atRow.current = { list: r.dataset.wlList ?? '', t: r.dataset.wlRow! }; }}>
      {/* Static on the desktop (owner, 3 Dec 2026): only the lists under it scroll. On a short screen, where it would leave them
          under 30% of the column, it scrolls with the rest until Sectors is collapsed. */}
      <div ref={topRef} className={phone && show !== 'market' ? 'hidden' : phone ? 'px-2 pt-3' : `px-3 pt-3 pb-px bg-[var(--panel)] ${stuck ? 'sticky top-0 z-[9] shadow-[0_8px_12px_-8px_rgba(0,0,0,0.55)]' : ''}`}>
        <BenchmarkDots fixture={fixture} onPick={onPick} />
        <MarketCard fixture={fixture} phone={phone} />
        <SectorsCard onPick={onPick} current={current} fixture={fixture} quotes={quotes} />
      </div>
      {/* The Watchlists heading and Favorites sit above Top Catalysts (owner, 1 Dec 2026). */}
      {!phone && favList}
      <div className={phone && show !== 'movers' ? 'hidden' : phone ? 'px-2 pt-3' : 'px-3'}>
        <CatalystsCard onPick={onPick} current={current} quotes={quotes} fixture={fixture} onTickers={setCatTickers} metric={metric} showExt={showExt} tierOf={tierOf} dimCnf={dimCnf} phone={phone} />
      </div>
      <div className={phone && show !== 'movers' ? 'hidden' : phone ? 'px-2 pt-2 pb-3' : 'px-3 pt-2 pb-3'}>
        {shown.length === 0 && <p className="px-1 py-2 text-[var(--muted)]">Loading the summary cards…</p>}
        <div className="space-y-2.5">
          {shown.map((l, li) => (l.label === FAV ? null : renderList(l, li)))}
        </div>
      </div>
      {phone && favList}
      {flagAt && createPortal(<>
        <div className="fixed inset-0 z-[60]" onClick={() => setFlagAt(null)} onContextMenu={e => { e.preventDefault(); setFlagAt(null); }} />
        <div className="fixed z-[61]" style={{ left: flagAt.x, top: flagAt.y }}>
          <div className="mb-1 inline-block rounded-md border border-[var(--line2)] bg-[var(--panel)] px-2 py-0.5 text-[11px] font-medium">{flagAt.t}</div>
          <FlagMenu sym={flagAt.t} favorites={favorites} flags={flags} toggleFav={onRemoveFav} setFlag={onUnflag} onClose={() => setFlagAt(null)} />
        </div>
      </>, document.body)}
    </div>
  );
}
