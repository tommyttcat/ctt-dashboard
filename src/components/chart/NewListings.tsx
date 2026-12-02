'use client';

/* components/chart/NewListings.tsx — tickers that just joined a summary card (lib/chart/newListings): the New listings
 * tab beside ATHI / ATLO (components/chart/TopTabs). The on-screen pop-ups went once there was a list (owner, 2 Dec 2026). */

import React, { useSyncExternalStore } from 'react';
import { getListings, getServerListings, subscribeListings, type Listing, type ListingQuote } from '@/lib/chart/newListings';
import { cardColor } from './Watchlists';

const useListings = () => useSyncExternalStore(subscribeListings, getListings, getServerListings);
const TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });

function Tickers({ item, quotes, onPick, max }: { item: Listing; quotes: Record<string, ListingQuote>; onPick: (t: string) => void; max: number }) {
  return (
    <>
      {item.tickers.slice(0, max).map(t => {
        const q = quotes[t];
        return (
          <button key={t} onClick={() => onPick(t)} title={`Chart ${t}`} className="flex items-baseline gap-1 tabular-nums hover:underline">
            <span className="font-semibold text-[var(--text)]">{t}</span>
            {q && <span style={{ color: q.pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{q.pct >= 0 ? '+' : ''}{q.pct.toFixed(1)}%</span>}
          </button>
        );
      })}
      {item.tickers.length > max && <span className="text-[var(--muted)]" title={item.tickers.slice(max).join(', ')}>+{item.tickers.length - max} more</span>}
    </>
  );
}

export function ListingsBody({ onPick }: { onPick: (t: string) => void }) {
  const { log, fresh, quotes } = useListings();
  return (
    <>
        {log.length === 0 && <p className="px-2.5 py-2 text-[var(--muted)]">Nothing new yet. When a stock joins a card on the left, it shows here.</p>}
        {log.map(a => (
          <div key={a.id} className={`px-2.5 py-[3px] transition-colors duration-500 ${fresh.includes(a.id) ? 'bg-[var(--accent-soft)]' : ''}`}>
            <div className="flex items-center gap-1.5 text-[var(--muted)]" title={a.label}>
              <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: cardColor(a.label) }} /><span className="min-w-0 truncate">{a.label}</span>
              <span className="ml-auto shrink-0 whitespace-nowrap tabular-nums text-[var(--faint)]">{TIME.format(new Date(a.at))}</span>
            </div>
            <div className="flex min-w-0 flex-wrap gap-x-3 pl-3"><Tickers item={a} quotes={quotes} onPick={onPick} max={12} /></div>
          </div>
        ))}
    </>
  );
}
