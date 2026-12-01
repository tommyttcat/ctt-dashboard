'use client';

/* components/chart/Watchlists.tsx — every dashboard summary card as a watchlist (owner, 1 Dec 2026).
 *
 * The lists come from the cards themselves: a hidden copy of MarketSummary renders with every
 * card open (CardsHarvestCtx) and each card publishes the tickers it shows (lib/cardsBus), so a
 * list here always matches its card. Prices: one /api/live-quotes call for all of them (Webull,
 * real time, ≤100 symbols, edge-cached 15 s, 0 KV), every 30 s in market hours.
 *
 * Cost (only while this tab is open): the hidden cards make the same requests as an open
 * dashboard tab (CDN-cached, flat in users), plus the one live-quotes list. Admin-only page.
 *
 * Keyboard: ↑ / ↓ move through the list holding the charted ticker.
 */

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { CardsHarvestCtx, subscribeCards, subscribeData, type CardList } from '@/lib/cardsBus';
import { poll, pollMs } from '@/lib/poll';
import { ActiveChartProvider } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import { MarketDataProvider } from '@/components/MarketDataContext';

const MarketSummary = dynamic(() => import('@/components/MarketSummary'), { ssr: false });

type Quote = { price: number; pct: number };

const FIXTURE_LISTS: CardList[] = [
  { label: 'Setups Summary', tickers: ['NVDA', 'AVGO', 'MU', 'TSM', 'DELL', 'ANF'] },
  { label: 'Top Movers', tickers: ['MRVL', 'CRDO', 'RBRK', 'CRWV'] },
  { label: 'Liquid Leaders · Gainers', tickers: ['GOOGL', 'WDC', 'SNDK', 'STX'] },
  { label: 'Oversold Bounce', tickers: ['TTD', 'TGLS'] },
];

/* Each card's dot takes its colour on the dashboard (MarketSummary BRIEFING_SECTIONS). */
const CARD_COLORS: [string, string][] = [
  ['Setups Summary', '#a78bfa'], ['Top Movers', '#34d399'], ['Social Sentiment', '#a78bfa'], ['Liquid Leaders', '#22d3ee'],
  ['Oversold Bounce', '#34d399'], ['$Vol', '#2dd4bf'], ['ETF Flow', '#818cf8'], ['Money Flow', '#fb7185'],
];
const cardColor = (label: string) => CARD_COLORS.find(([k]) => label.startsWith(k))?.[1] ?? 'var(--accent)';

const fmt = (v: number) => (v >= 1000 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(4));

/** The dashboard's summary cards, rendered hidden with every card open so each publishes its list
 *  (lib/cardsBus). Mount once per page; costs what an open dashboard tab costs (CDN-cached). */
export function CardsHarvester() {
  return (
    <div className="hidden" aria-hidden>
      <CardsHarvestCtx.Provider value={true}>
        <WatchlistProvider><MarketDataProvider><ActiveChartProvider><MarketSummary /></ActiveChartProvider></MarketDataProvider></WatchlistProvider>
      </CardsHarvestCtx.Provider>
    </div>
  );
}

/* SPDR sector funds for the dashboard's canonical sectors (lib/sectors SECTORS). */
const SECTOR_ETF: Record<string, string> = {
  Technology: 'XLK', Financials: 'XLF', Energy: 'XLE', 'Health Care': 'XLV', Industrials: 'XLI',
  'Communication Services': 'XLC', 'Consumer Discretionary': 'XLY', 'Consumer Staples': 'XLP',
  'Real Estate': 'XLRE', Utilities: 'XLU', Materials: 'XLB',
};
type Heat = { sector: string; avgChg: number; count: number };
const FIXTURE_HEAT: Heat[] = [
  { sector: 'Technology', avgChg: 2.4, count: 14 }, { sector: 'Industrials', avgChg: 1.1, count: 6 },
  { sector: 'Financials', avgChg: 0.3, count: 4 }, { sector: 'Health Care', avgChg: -0.6, count: 5 }, { sector: 'Energy', avgChg: -1.8, count: 3 },
];

/** Sector Performance + Sector Concentration (one card): each sector's average move today as a bar,
 *  and how many of today's movers sit in it. A click charts the sector's SPDR fund. */
function SectorsCard({ onPick, current, fixture }: { onPick: (s: string) => void; current: string; fixture: boolean }) {
  const [heat, setHeat] = useState<Heat[] | null>(fixture ? FIXTURE_HEAT : null);
  const [open, setOpen] = useState(true);
  useEffect(() => { if (fixture) { setHeat(FIXTURE_HEAT); return; } return subscribeData<Heat[]>('sectors', setHeat); }, [fixture]);
  useEffect(() => { setOpen(localStorage.getItem('ctt_chart_sectors_open') !== '0'); }, []);
  const max = Math.max(0.5, ...(heat ?? []).map(h => Math.abs(h.avgChg)));
  return (
    <section className="rounded-xl bg-[var(--raise)] overflow-hidden mb-4">
      <button onClick={() => { setOpen(o => { localStorage.setItem('ctt_chart_sectors_open', o ? '0' : '1'); return !o; }); }} className="w-full flex items-center gap-2.5 px-3.5 h-10 text-left">
        <span className="w-2 h-2 rounded-full shrink-0 bg-[#fbbf24]" />
        <span className="font-semibold text-[13px]">Sectors</span>
        <span className="ml-auto text-[10px] text-[var(--faint)]">avg move · movers</span>
        <span className={`text-[10px] text-[var(--faint)] transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
      </button>
      {open && (
        <div className="pb-2">
          {!heat?.length ? <p className="px-3.5 pb-1 text-[var(--muted)]">Builds from today&apos;s movers once they load.</p> : heat.map(h => {
            const etf = SECTOR_ETF[h.sector];
            const w = (Math.abs(h.avgChg) / max) * 50;
            return (
              <button key={h.sector} onClick={() => etf && onPick(etf)} title={etf ? `Chart ${etf}` : undefined}
                className={`w-full grid grid-cols-[1fr_72px_44px_22px] items-center gap-2 px-3.5 h-[28px] text-left tabular-nums ${etf === current ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--panel)]'}`}>
                <span className="truncate text-[12px]">{h.sector}</span>
                <span className="relative h-1.5">
                  <span className="absolute left-1/2 top-0 bottom-0 w-px bg-[var(--line2)]" />
                  <span className="absolute top-0 bottom-0 rounded-full" style={{ background: h.avgChg >= 0 ? 'var(--up)' : 'var(--down)', width: `${w}%`, left: h.avgChg >= 0 ? '50%' : `${50 - w}%` }} />
                </span>
                <span className="text-right text-[12px] font-medium" style={{ color: h.avgChg >= 0 ? 'var(--up)' : 'var(--down)' }}>{h.avgChg >= 0 ? '+' : ''}{h.avgChg.toFixed(1)}%</span>
                <span className="text-right text-[11px] text-[var(--faint)]">{h.count}</span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

export default function Watchlists({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [lists, setLists] = useState<CardList[]>(fixture ? FIXTURE_LISTS : []);
  const [quotes, setQuotes] = useState<Record<string, Quote>>({});
  const [live, setLive] = useState<boolean | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());

  useEffect(() => { if (fixture) { setLists(FIXTURE_LISTS); return; } return subscribeCards(setLists); }, [fixture]);
  useEffect(() => {
    try { setClosed(new Set(JSON.parse(localStorage.getItem('ctt_chart_wl_closed') || '[]'))); } catch { /* none */ }
  }, []);
  const toggle = (label: string) => setClosed(prev => {
    const next = new Set(prev);
    if (next.has(label)) next.delete(label); else next.add(label);
    localStorage.setItem('ctt_chart_wl_closed', JSON.stringify([...next]));
    return next;
  });

  const shown = useMemo(() => lists.filter(l => l.tickers.length), [lists]);
  // One sorted, de-duplicated list: the same URL every poll, so the edge cache holds (see route).
  const symKey = useMemo(() => Array.from(new Set(shown.flatMap(l => l.tickers))).sort().slice(0, 100).join(','), [shown]);

  useEffect(() => {
    if (fixture || !symKey) return;
    let on = true;
    const load = () => fetch(`/api/live-quotes?s=${symKey}`).then(r => (r.ok ? r.json() : null)).then(j => {
      if (!on || !j) return;
      setQuotes(j.quotes ?? {}); setLive(!!j.live);
    }).catch(() => {});
    load();
    const stop = poll(load, pollMs.marketHours(30_000, 300_000));
    return () => { on = false; stop(); };
  }, [symKey, fixture]);

  // ↑ / ↓ through the list holding the charted ticker.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      const list = shown.find(l => !closed.has(l.label) && l.tickers.includes(current)) ?? shown.find(l => !closed.has(l.label));
      if (!list) return;
      const i = list.tickers.indexOf(current);
      const next = list.tickers[i < 0 ? 0 : Math.max(0, Math.min(list.tickers.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (next && next !== current) { e.preventDefault(); onPick(next); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, closed, current, onPick]);

  return (
    <div className="text-[12px]">
      <SectorsCard onPick={onPick} current={current} fixture={fixture} />
      <div className="px-3 pt-4 pb-3">
        <div className="flex items-center px-1 mb-3">
          <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Watchlists</h3>
          <span className="ml-auto flex items-center gap-1.5 text-[10px] text-[var(--faint)]">
            <span className="w-1.5 h-1.5 rounded-full" style={{ background: live ? 'var(--up)' : live === false ? 'var(--warn)' : 'var(--faint)' }} />
            {fixture ? 'sample' : live ? 'live' : live === false ? 'delayed' : 'loading'}
          </span>
        </div>
        {shown.length === 0 && <p className="px-1 py-2 text-[var(--muted)]">Loading the summary cards…</p>}
        <div className="space-y-2.5">
          {shown.map(l => {
            const open = !closed.has(l.label);
            return (
              <section key={l.label} className="rounded-xl bg-[var(--raise)] overflow-hidden">
                <button onClick={() => toggle(l.label)} className="w-full flex items-center gap-2.5 px-3.5 h-10 text-left">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ background: cardColor(l.label) }} />
                  <span className="font-semibold text-[13px] truncate">{l.label}</span>
                  <span className="ml-auto text-[11px] text-[var(--faint)] tabular-nums">{l.tickers.length}</span>
                  <span className={`text-[10px] text-[var(--faint)] transition-transform ${open ? 'rotate-90' : ''}`}>›</span>
                </button>
                {open && (
                  <div className="pb-2">
                    {l.tickers.map(t => {
                      const q = quotes[t];
                      const on = t === current;
                      return (
                        <button key={t} onClick={() => onPick(t)}
                          className={`w-full grid grid-cols-[1fr_auto_62px] items-center gap-3 px-3.5 h-[30px] text-left tabular-nums transition-colors ${on ? 'bg-[var(--accent-soft)]' : 'hover:bg-[var(--panel)]'}`}>
                          <span className={`font-medium ${on ? 'text-[var(--accent)]' : ''}`}>{t}</span>
                          <span className="text-[var(--muted)]">{q ? fmt(q.price) : '—'}</span>
                          <span className="text-right font-medium" style={{ color: q ? (q.pct >= 0 ? 'var(--up)' : 'var(--down)') : 'var(--faint)' }}>
                            {q ? `${q.pct >= 0 ? '+' : ''}${q.pct.toFixed(2)}%` : '—'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
