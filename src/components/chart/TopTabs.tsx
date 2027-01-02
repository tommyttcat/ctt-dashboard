'use client';

/* components/chart/TopTabs.tsx — the Market feed, four tabs directly under the CTT Read in the chart's left column: Econ Events,
 * Earnings, Large Orders, Control (who is buying or selling the stock). It was a window left of ATHI in the top row from 2 Dec 2026 until
 * the owner found it distracting (2 Jan 2027); its fifth tab, Sum Alerts, joined the Alerts list (AlertToasts). Always open (owner,
 * same day). The open tab is remembered, and only that tab loads. `last`: nothing follows it in its section. */

import React, { useState } from 'react';
import EconBody from './EconPane';
import EarningsBody from './EarningsPane';
import LargeOrdersBody from './LargeOrdersPane';
import ControlRead from './ControlRead';

const TABS = [['econ', 'Econ Events', 'Economic events'], ['earnings', 'Earnings', 'Big companies reporting today and tomorrow'], ['orders', 'Large Orders', 'Stocks with the most large-order buying and selling'], ['control', 'Control', 'Who is buying or selling the charted stock']] as const;
type Tab = (typeof TABS)[number][0];
const KEY = 'ctt_chart_top_tab';
const load = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } };

export default function TopTabs({ current, onPick, fixture, last }: { current: string; onPick: (s: string) => void; fixture: boolean; last: boolean }) {
  const [tab, setTab] = useState<Tab>(() => { const o = load(KEY), v = o === 'options' ? 'control' : o; return TABS.some(([k]) => k === v) ? (v as Tab) : 'econ'; });
  const pick = (k: Tab) => { setTab(k); save(KEY, k); };
  return (
    <div data-top-tabs className={`-mx-4 border-t border-[var(--line)] pt-2.5 pb-1 ${last ? '-mb-4' : 'mb-2.5 border-b'}`}>
      <h3 className="px-4 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Market feed</h3>
      <div className="mt-1.5 flex items-stretch gap-3 border-b border-[var(--line)] px-4 text-[11px] select-none whitespace-nowrap">
        <div role="tablist" className="flex min-w-0 items-stretch gap-3">
          {TABS.map(([k, name, tip]) => (
            <button key={k} role="tab" aria-selected={tab === k} title={tip} onClick={() => pick(k)}
              className={`flex h-[24px] shrink-0 items-center gap-1 border-b-2 ${tab === k ? 'border-[var(--accent)] font-semibold text-[var(--text)]' : 'border-transparent text-[var(--muted)] hover:text-[var(--text)]'}`}>
              {name}
            </button>
          ))}
        </div>
        {tab === 'econ' && <span className="ml-auto self-center text-[var(--faint)]">ET</span>}
      </div>
      {/* Scrolls inside itself, so the column below stays in reach. Rows start under the heading (16px). */}
      <div className={`max-h-[300px] overflow-y-auto pt-1 text-[11px] ${tab === 'control' ? 'px-2' : 'px-1.5'}`}>
        {tab === 'econ' ? <EconBody fixture={fixture} /> : tab === 'orders' ? <LargeOrdersBody current={current} onPick={onPick} fixture={fixture} /> : tab === 'control' ? <ControlRead sym={current} fixture={fixture} /> : <EarningsBody current={current} onPick={onPick} fixture={fixture} />}
      </div>
    </div>
  );
}
