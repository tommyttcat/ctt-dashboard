'use client';

/* components/chart/DashPanel.tsx — the "News" tab on the CTT chart (was "Dash": the Macro Scorecard over the news;
 * owner, 3 Dec 2026: "make the dash page just news … call it News"). Mounted only while the tab is open. */

import React from 'react';
import dynamic from 'next/dynamic';
import { ActiveChartProvider, ChartPickCtx, PlanPickCtx } from '@/components/TickerChartHover';
import { WatchlistProvider } from '@/components/WatchlistContext';
import type { PlanSeed } from './PlanTrade';

/* The News page's feed (owner, 1 Dec 2026): fetched once when the tab opens, no timer — the
 * same edge-cached routes /news reads (pool 60 s, wire + catalysts 120 s). */
const DeskPage = dynamic(() => import('./DeskPage'), { ssr: false });   // the Trading Desk (owner, 26 Dec 2026)
const NewsFeed = dynamic(() => import('@/components/NewsPage'), { ssr: false });

/* No chart hover pop-ups here (owner, 1 Dec 2026): a ticker is a link to the chart instead. */
export default function DashPanel({ page, current, fixture, planFor, onPick, onPlan }: { page: 'news' | 'desk'; current: string; fixture: boolean; planFor: PlanSeed | null; onPick: (sym: string) => void; onPlan: (sym: string) => void }) {
  return (
    <div className="absolute inset-0 z-[35] overflow-auto bg-[var(--bg)] p-4">   {/* above the charts' VPCI tables (z-20) */}
      <div className="max-w-[1500px] mx-auto">
        {/* Sample mode makes no network calls (local dev reads production KV): a stand-in only. */}
        {fixture && page === 'desk' ? <DeskPage current={current} onPick={onPick} planFor={planFor} fixture /> : fixture ? <p className="p-8 text-center text-[var(--muted)]">News (live data only — not in sample mode).</p> : page === 'desk' ? <DeskPage current={current} onPick={onPick} planFor={planFor} /> : <PlanPickCtx.Provider value={onPlan}><ChartPickCtx.Provider value={onPick}><WatchlistProvider><ActiveChartProvider><NewsFeed embedded /></ActiveChartProvider></WatchlistProvider></ChartPickCtx.Provider></PlanPickCtx.Provider>}
      </div>
    </div>
  );
}
