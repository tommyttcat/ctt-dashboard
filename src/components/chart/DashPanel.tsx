'use client';

/* components/chart/DashPanel.tsx — the "Dash" tab on the CTT chart (owner, 1 Dec 2026): the dashboard's
 * Macro Scorecard, full size, in place of the charts. Mounted only while the tab is open, so its
 * requests (the same CDN-cached routes the dashboard uses, flat in users) stop when it closes. */

import React from 'react';
import dynamic from 'next/dynamic';
import { ActiveChartProvider, ChartPickCtx } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import { MarketDataProvider } from '@/components/MarketDataContext';

const Scorecard = dynamic(() => import('@/components/Scorecard'), { ssr: false });
/* The News page's feed under it (owner, 1 Dec 2026): fetched once when Dash opens, no timer — the
 * same edge-cached routes /news reads (pool 60 s, wire + catalysts 120 s). */
const NewsFeed = dynamic(() => import('@/components/NewsPage'), { ssr: false });

/* No chart hover pop-ups in Dash (owner, 1 Dec 2026): a ticker is a link to the chart instead. */
export default function DashPanel({ fixture, onPick }: { fixture: boolean; onPick: (sym: string) => void }) {
  return (
    <div className="absolute inset-0 z-[35] overflow-auto bg-[var(--bg)] p-4">   {/* above the charts' VPCI tables (z-20) */}
      <div className="max-w-[1500px] mx-auto">
        {/* Sample mode makes no network calls (local dev reads production KV): a stand-in only. */}
        {fixture ? <p className="p-8 text-center text-[var(--muted)]">Macro Scorecard (live data only — not in sample mode).</p> : <ChartPickCtx.Provider value={onPick}><WatchlistProvider><MarketDataProvider><ActiveChartProvider><Scorecard /><div className="mt-6"><NewsFeed embedded /></div></ActiveChartProvider></MarketDataProvider></WatchlistProvider></ChartPickCtx.Provider>}
      </div>
    </div>
  );
}
