'use client';

/* components/chart/NewListings.tsx — tickers that just joined a summary card (lib/chart/newListings): a pane beside
 * ATHI / ATLO in the "ATHI on top" layouts (owner, 2 Dec 2026: "maybe add a pane for the pop ups"), and pop-ups in
 * every other layout and on phones. */

import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { clearListings, dismissListing, getListings, getServerListings, showListingsPane, subscribeListings, type Listing, type ListingQuote } from '@/lib/chart/newListings';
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

const WIDTH_KEY = 'ctt_chart_listings_w', WIDTH = 0.24;   // the pane's share of the row: narrow (owner, 2 Dec 2026: "wasted space")
const clampW = (f: number) => Math.min(0.7, Math.max(0.12, f));

export function NewListingsPane({ onPick }: { onPick: (t: string) => void }) {
  const [w, setW] = useState(() => { try { const v = Number(localStorage.getItem(WIDTH_KEY)); return v ? clampW(v) : WIDTH; } catch { return WIDTH; } });
  const box = useRef<HTMLDivElement | null>(null);
  const keep = (f: number) => { setW(f); try { localStorage.setItem(WIDTH_KEY, String(f)); } catch { /* storage off */ } };
  /* The line between the two panes: drag to resize, double-click resets. */
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget, row = box.current?.parentElement?.getBoundingClientRect();
    if (!row) return;
    el.setPointerCapture(e.pointerId);
    const at = (ev: PointerEvent) => clampW((ev.clientX - row.left) / row.width);
    const move = (ev: PointerEvent) => setW(at(ev));
    const up = (ev: PointerEvent) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); keep(at(ev)); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  const { log, fresh, quotes } = useListings();
  useEffect(() => showListingsPane(), []);
  return (
    <div ref={box} className="relative shrink-0 min-w-0 min-h-0 flex flex-col border border-[var(--line)]" style={{ width: `${w * 100}%` }}>
      <div role="separator" aria-orientation="vertical" title="Drag to resize · double-click to reset" onPointerDown={drag} onDoubleClick={() => keep(WIDTH)}
        className="group absolute -right-[6px] top-0 bottom-0 z-20 w-[8px] cursor-col-resize touch-none">
        <div className="mx-auto h-full w-px bg-transparent group-hover:bg-[var(--accent)] group-active:bg-[var(--accent)]" />
      </div>
      <div className="h-[26px] shrink-0 flex items-center gap-2 px-2.5 border-b border-[var(--line)] bg-[var(--panel)] text-[11px] select-none">
        <span className="font-semibold text-[var(--text)]">New listings</span>
        <span className="text-[var(--muted)]">today</span>
        {log.length > 0 && <button onClick={clearListings} className="ml-auto text-[var(--faint)] hover:text-[var(--text)]">Clear</button>}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto py-1 text-[11px]">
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
      </div>
    </div>
  );
}

/** Pop-ups for the layouts without the pane. Rendered inside the chart's own root, so its theme colours apply. */
export function NewListingsPopups({ onPick }: { onPick: (t: string) => void }) {
  const { log, fresh, quotes, panes } = useListings();
  if (panes > 0) return null;
  const items = log.filter(a => fresh.includes(a.id)).slice(0, 5);
  if (!items.length) return null;
  return (
    <div className="fixed top-14 left-1/2 -translate-x-1/2 z-[9999] flex w-[min(92vw,360px)] flex-col gap-2 pointer-events-none text-[12px]">
      {items.map(a => (
        <div key={a.id} className="pointer-events-auto rounded-xl border border-[var(--line2)] bg-[var(--panel)] px-3 py-2 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.55)]" style={{ borderLeft: `3px solid ${cardColor(a.label)}` }}>
          <div className="flex items-center gap-2">
            <span className="truncate text-[var(--muted)]">New in {a.label}</span>
            <button onClick={() => dismissListing(a.id)} aria-label="Dismiss" className="ml-auto w-6 h-6 grid place-items-center rounded text-[var(--faint)] hover:text-[var(--text)] hover:bg-[var(--raise)]">×</button>
          </div>
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1"><Tickers item={a} quotes={quotes} onPick={t => { onPick(t); dismissListing(a.id); }} max={8} /></div>
        </div>
      ))}
    </div>
  );
}
