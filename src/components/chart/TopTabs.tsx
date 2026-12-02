'use client';

/* components/chart/TopTabs.tsx — one window, three tabs, left of ATHI in the chart's top row (owner, 2 Dec 2026):
 * New listings, Economic events, Earnings. The open tab is remembered. While New listings isn't the open tab a new name
 * still pops up on screen (its body, when open, is what keeps the pop-ups away). */

import React, { useState, useSyncExternalStore } from 'react';
import { clearListings, getListings, getServerListings, subscribeListings } from '@/lib/chart/newListings';
import { ListingsBody } from './NewListings';
import EconBody from './EconPane';
import EarningsBody from './EarningsPane';
import SidePane from './SidePane';

const TABS = [['listings', 'New listings'], ['econ', 'Economic events'], ['earnings', 'Earnings']] as const;
type Tab = (typeof TABS)[number][0];
const KEY = 'ctt_chart_top_tab';

export default function TopTabs({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [tab, setTab] = useState<Tab>(() => { try { const v = localStorage.getItem(KEY); return TABS.some(([k]) => k === v) ? (v as Tab) : 'listings'; } catch { return 'listings'; } });
  const { log, fresh } = useSyncExternalStore(subscribeListings, getListings, getServerListings);
  const open = (k: Tab) => { setTab(k); try { localStorage.setItem(KEY, k); } catch { /* storage off */ } };
  return (
    <SidePane id="ctt_chart_tabs_w" width={0.26} header={
      <>
        <div role="tablist" className="flex h-full min-w-0 items-stretch gap-3 overflow-hidden">
          {TABS.map(([k, name]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => open(k)}
              className={`flex items-center gap-1 border-b-2 whitespace-nowrap ${tab === k ? 'border-[var(--accent)] font-semibold text-[var(--text)]' : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'}`}>
              {name}{k === 'listings' && tab !== 'listings' && fresh.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" title="New since you last looked" />}
            </button>
          ))}
        </div>
        {tab === 'listings' && log.length > 0 && <button onClick={clearListings} className="ml-auto text-[var(--faint)] hover:text-[var(--text)]">Clear</button>}
        {tab === 'econ' && <span className="ml-auto text-[var(--faint)]">ET</span>}
      </>
    }>
      {tab === 'listings' ? <ListingsBody onPick={onPick} /> : tab === 'econ' ? <EconBody fixture={fixture} /> : <EarningsBody current={current} onPick={onPick} fixture={fixture} />}
    </SidePane>
  );
}
