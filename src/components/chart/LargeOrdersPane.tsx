'use client';

/* components/chart/LargeOrdersPane.tsx — the Large orders tab in the chart's top row (owner, 2 Dec 2026: "put it in here"):
 * the Institutional Buys card's two sides (lib/largeOrders), smaller. Asked every 2 minutes while the tab is open, from the
 * CDN copy. % change: the watchlists' live quotes, else its own (3 Dec 2026, when these names left the left column): one
 * /api/live-quotes call every 30 s while the tab is open, at most 20 stocks, no KV. */

import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { poll, pollMs } from '@/lib/poll';
import { getListings, getServerListings, subscribeListings } from '@/lib/chart/newListings';
import OptionsFlow from './OptionsFlow';
import type { LoPayload, LoRow } from '@/lib/largeOrders';

const size = (v: number) => { const a = Math.abs(v); return a >= 1e9 ? `$${(a / 1e9).toFixed(1)}B` : a >= 1e7 ? `$${Math.round(a / 1e6)}M` : `$${(a / 1e6).toFixed(1)}M`; };
const signed = (v: number) => `${v >= 0 ? '+' : '−'}${size(v)}`;
const clock = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(t);
const dayName = (k: string) => new Date(`${k}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const COLS = 'grid grid-cols-[minmax(40px,1fr)_24px_52px_36px_44px] items-baseline gap-x-2 px-2.5';

function sampleRow(t: string, dir: 'buy' | 'sell', bought: number, sold: number, days: number): LoRow {
  return { t, dir, bought, sold, net: bought - sold, share: bought / (bought + sold), tier: dir === 'buy' ? 'green' : 'red', days, med: 0, small: 0, hist: [], at: 0 };
}
const SAMPLE: LoPayload = {
  success: true, session: '2026-12-02', asOf: null, checked: 134, universe: 134,
  buy: [sampleRow('META', 'buy', 296e6, 184e6, 3), sampleRow('XOM', 'buy', 94e6, 14e6, 3)],
  sell: [sampleRow('INTC', 'sell', 100e6, 541e6, 1), sampleRow('NVDA', 'sell', 1298e6, 1637e6, 2)],
};

/** The tab: the charted ticker's busiest options, then the large stock orders. */
export default function LargeOrdersTab(p: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  return <><OptionsFlow sym={p.current} fixture={p.fixture} /><LargeOrdersBody {...p} /></>;
}

function LargeOrdersBody({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [data, setData] = useState<LoPayload | null>(null);
  const [failed, setFailed] = useState(false);
  const { quotes } = useSyncExternalStore(subscribeListings, getListings, getServerListings);
  useEffect(() => {
    if (fixture) return;
    let on = true;
    const load = () => fetch('/api/large-orders/latest').then(r => (r.ok ? r.json() : null))
      .then(j => { if (!on) return; if (j?.success) { setData(j); setFailed(false); } else setFailed(true); })
      .catch(() => { if (on) setFailed(true); });
    load();
    const stop = poll(load, pollMs.marketHours(120_000, 900_000));
    return () => { on = false; stop(); };
  }, [fixture]);
  const [own, setOwn] = useState<Record<string, { pct: number }>>({});
  const symKey = data ? [...new Set([...data.buy, ...data.sell].map(x => x.t))].sort().join(',') : '';
  useEffect(() => {
    if (fixture || !symKey) return;
    let on = true;
    const load = () => fetch(`/api/live-quotes?s=${symKey}`).then(x => (x.ok ? x.json() : null))
      .then(j => { if (on && j?.quotes) setOwn(j.quotes); }).catch(() => {});
    load();
    const stop = poll(load, pollMs.marketHours(30_000, 300_000));
    return () => { on = false; stop(); };
  }, [symKey, fixture]);
  const d = fixture ? SAMPLE : data;
  if (!d) return <p className="px-2.5 py-2 text-[var(--muted)]">{failed ? 'Large orders could not load. Trying again shortly.' : 'Loading…'}</p>;
  if (!d.session) return <p className="px-2.5 py-2 text-[var(--muted)]">Starts with the first update after 9:33 AM ET.</p>;

  const row = (r: LoRow) => {
    const q = quotes[r.t] ?? own[r.t], c = r.dir === 'buy' ? 'var(--up)' : 'var(--down)', strong = r.tier !== 'yellow';
    return (
      <button key={r.t} onClick={() => onPick(r.t)} title={`${r.n ?? r.t}: large orders bought ${size(r.bought)}, sold ${size(r.sold)}. Click to chart.`}
        style={strong ? { background: `color-mix(in srgb, ${c} 10%, transparent)`, boxShadow: `inset 2px 0 0 ${c}` } : undefined}
        className={`${COLS} w-full py-[1px] text-left hover:bg-[var(--panel)] ${r.t === current ? 'bg-[var(--accent-soft)]' : ''}`}>
        <span className="font-semibold text-[var(--text)]">{r.t}</span>
        <span className="text-right text-[var(--muted)]">{r.days > 1 ? `${r.days}d` : ''}</span>
        <span className="text-right font-semibold" style={{ color: c }}>{signed(r.net)}</span>
        <span className="text-right text-[var(--muted)]">{Math.round(r.share * 100)}%</span>
        <span className="text-right" style={{ color: q ? (q.pct >= 0 ? 'var(--up)' : 'var(--down)') : 'var(--faint)' }}>{q ? `${q.pct >= 0 ? '+' : ''}${q.pct.toFixed(1)}%` : '–'}</span>
      </button>
    );
  };
  const side = (dir: 'buy' | 'sell', list: LoRow[]) => (
    <div className="min-w-0">
      <div className="px-2.5 pt-1 font-semibold" style={{ color: dir === 'buy' ? 'var(--up)' : 'var(--down)' }}>{dir === 'buy' ? 'Buying' : 'Selling'}</div>
      <div className={`${COLS} text-[var(--faint)]`}>
        <span>Ticker</span>
        <span className="text-right" title="Days in a row on this side">Days</span>
        <span className="text-right" title="Large orders bought minus large orders sold">Net</span>
        <span className="text-right" title="Share of large-order dollars that were buys">Buys</span>
        <span className="text-right">Chg</span>
      </div>
      {list.length ? list.map(row) : <p className="px-2.5 text-[var(--muted)]">None yet.</p>}
    </div>
  );
  return (
    <div className="tabular-nums leading-[1.5]">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(250px,1fr))] gap-x-3">{side('buy', d.buy)}{side('sell', d.sell)}</div>
      <p className="px-2.5 py-1 text-[var(--faint)]" title="Webull sorts each trade by size. It does not say who traded. The 4 PM closing trades count as large. Not tested as a signal.">
        {dayName(d.session)}{d.asOf ? ` · updated ${clock(d.asOf)} ET` : ''} · {d.checked} of {d.universe} stocks · order size, not who traded
      </p>
    </div>
  );
}
