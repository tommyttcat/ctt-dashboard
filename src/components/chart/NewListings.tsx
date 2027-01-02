'use client';

/* components/chart/NewListings.tsx — tickers that just joined a summary card (lib/chart/newListings): the phone's Sum
 * tab. On the desktop they are in the left column's Alerts (AlertToasts, ListingText below). The on-screen pop-ups went once there was a list (owner, 2 Dec 2026). */

import React, { useSyncExternalStore } from 'react';
import { getListings, getServerListings, subscribeListings, type Listing } from '@/lib/chart/newListings';
import { cardColor } from './Watchlists';

const useListings = () => useSyncExternalStore(subscribeListings, getListings, getServerListings);
const TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });

export function ListingsBody({ onPick }: { onPick: (t: string) => void }) {
  const { log, fresh, quotes } = useListings();
  if (!log.length) return <p className="px-2.5 py-2 text-[var(--muted)]">Nothing new yet. When a stock joins a card on the left, it shows here.</p>;
  return (
    <div className="tabular-nums leading-[1.5]">
      {log.map((a, i) => {
        const time = TIME.format(new Date(a.at)), sameTime = i > 0 && TIME.format(new Date(log[i - 1].at)) === time;
        return (
          <div key={a.id} className={`grid grid-cols-[58px_minmax(0,1fr)] gap-x-2 px-2.5 pt-1 pb-1.5 transition-colors duration-500 ${i > 0 ? 'border-t border-[var(--line)]' : ''} ${fresh.includes(a.id) ? 'bg-[var(--accent-soft)]' : ''}`}>
            <span className="whitespace-nowrap text-[var(--muted)]">{sameTime ? '' : time}</span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[var(--muted)]">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: cardColor(a.label) }} /><span className="truncate">{a.label}</span>
              </div>
              {/* Even columns, so tickers and % line up. */}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(94px,1fr))] gap-x-4">
                {a.tickers.map(t => {
                  const q = quotes[t];
                  return (
                    <button key={t} onClick={() => onPick(t)} title={`Chart ${t}`} className="flex items-baseline justify-between gap-2 hover:underline">
                      <span className="font-semibold text-[var(--text)]">{t}</span>
                      <span style={{ color: q ? (q.pct >= 0 ? 'var(--up)' : 'var(--down)') : 'var(--faint)' }}>{q ? `${q.pct >= 0 ? '+' : ''}${q.pct.toFixed(1)}%` : '–'}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** One entry of the log inside the desktop's Alerts list: the card, then the names that joined it. */
export function ListingText({ a, onPick }: { a: Listing; onPick: (t: string) => void }) {
  const { quotes } = useListings();
  return (
    <div className="min-w-0 flex-1 text-[12px] leading-[1.5] tabular-nums">
      <div className="flex items-baseline gap-2 text-[var(--muted)]">
        <span className="min-w-0 truncate">New on {a.label}</span><span className="ml-auto shrink-0">{TIME.format(new Date(a.at))} ET</span>
      </div>
      <div className="flex flex-wrap gap-x-3">
        {a.tickers.map(t => {
          const q = quotes[t];
          return (
            <button key={t} onClick={() => onPick(t)} title={`Chart ${t}`} className="whitespace-nowrap hover:underline">
              <span className="font-semibold text-[var(--text)]">{t}</span>{q && <span className="ml-1" style={{ color: q.pct >= 0 ? 'var(--up)' : 'var(--down)' }}>{q.pct >= 0 ? '+' : ''}{q.pct.toFixed(1)}%</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
