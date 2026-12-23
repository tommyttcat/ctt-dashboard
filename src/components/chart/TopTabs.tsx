'use client';

/* components/chart/TopTabs.tsx — one window, five tabs, left of ATHI in the chart's top row (owner, 2 Dec 2026):
 * Sum Alerts, Econ Events, Earnings, Large Orders, Control (who is buying or selling the stock; owner, 23 Dec 2026). The row scrolls sideways when the window is narrow. The open tab is remembered. A dot marks Sum Alerts when a
 * name joined since it was last open. */

import React, { useState, useSyncExternalStore } from 'react';
import { clearListings, getListings, getServerListings, subscribeListings } from '@/lib/chart/newListings';
import { ListingsBody } from './NewListings';
import EconBody from './EconPane';
import EarningsBody from './EarningsPane';
import LargeOrdersBody from './LargeOrdersPane';
import ControlRead from './ControlRead';
import SidePane from './SidePane';

const TABS = [['listings', 'Sum Alerts'], ['econ', 'Econ Events'], ['earnings', 'Earnings'], ['orders', 'Large Orders'], ['control', 'Control']] as const;
type Tab = (typeof TABS)[number][0];
const KEY = 'ctt_chart_top_tab';

export default function TopTabs({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [tab, setTab] = useState<Tab>(() => { try { const o = localStorage.getItem(KEY), v = o === 'options' ? 'control' : o; return TABS.some(([k]) => k === v) ? (v as Tab) : 'listings'; } catch { return 'listings'; } });
  const [seenAt, setSeenAt] = useState(0);   // the newest name when New listings was last left
  const { log } = useSyncExternalStore(subscribeListings, getListings, getServerListings);
  const open = (k: Tab) => { if (tab === 'listings' && k !== tab) setSeenAt(log[0]?.at ?? 0); setTab(k); try { localStorage.setItem(KEY, k); } catch { /* storage off */ } };
  return (
    <SidePane id="ctt_chart_tabs_w" width={0.26} header={
      <>
        <div role="tablist" className="flex h-full min-w-0 items-stretch gap-3 overflow-x-auto overflow-y-hidden [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {TABS.map(([k, name]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={e => { open(k); e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'center' }); }}
              className={`flex shrink-0 items-center gap-1 border-b-2 whitespace-nowrap ${tab === k ? 'border-[var(--accent)] font-semibold text-[var(--text)]' : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'}`}>
              {name}{k === 'listings' && tab !== 'listings' && (log[0]?.at ?? 0) > seenAt && <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" title="New since you last looked" />}
            </button>
          ))}
        </div>
        {tab === 'listings' && log.length > 0 && <button onClick={clearListings} className="ml-auto text-[var(--faint)] hover:text-[var(--text)]">Clear</button>}
        {tab === 'econ' && <span className="ml-auto text-[var(--faint)]">ET</span>}
      </>
    }>
      {tab === 'listings' ? <ListingsBody onPick={onPick} /> : tab === 'econ' ? <EconBody fixture={fixture} /> : tab === 'orders' ? <LargeOrdersBody current={current} onPick={onPick} fixture={fixture} /> : tab === 'control' ? <ControlRead sym={current} fixture={fixture} /> : <EarningsBody current={current} onPick={onPick} fixture={fixture} />}
    </SidePane>
  );
}
