'use client';

/* components/chart/MarketFeed.tsx — Econ Events, Earnings and Large Orders side by side on the desktop's Trading Desk (owner, 2 Jan
 * 2027: "move market feed to the trading desk"). They were tabs beside ATHI from 2 Dec 2026, then for an hour in the left column;
 * of the other two tabs, Control is a card under the CTT Read and Sum Alerts joined the Alerts list. The phone has them as tabs of
 * its own. They load only while the Desk is open. */

import React from 'react';
import EconBody from './EconPane';
import EarningsBody from './EarningsPane';
import LargeOrdersBody from './LargeOrdersPane';

export default function MarketFeed({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  /* Each list scrolls inside its box, so the rest of the Desk stays in reach. */
  const box = (title: string, note: string, body: React.ReactNode) => (
    <div className="min-w-0 rounded-xl border border-[var(--line)] bg-[var(--panel)] py-3">
      <h4 className="flex items-baseline gap-2 px-4 text-[13px] font-semibold text-[var(--text)]">{title}{note && <span className="text-[11px] font-normal text-[var(--muted)]">{note}</span>}</h4>
      <div className="mt-1 max-h-[260px] overflow-y-auto overscroll-contain px-1.5 text-[11px]">{body}</div>
    </div>
  );
  return (
    <section data-market-feed className="mt-6">
      <h3 className="mb-2 text-[15px] font-semibold text-[var(--text)]">Market feed</h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,310px),1fr))] gap-3">
        {box('Econ events', 'New York time', <EconBody fixture={fixture} />)}
        {box('Earnings', 'today and tomorrow', <EarningsBody current={current} onPick={onPick} fixture={fixture} />)}
        {box('Large orders', '', <LargeOrdersBody current={current} onPick={onPick} fixture={fixture} />)}
      </div>
    </section>
  );
}
