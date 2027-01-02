'use client';

/* components/chart/TopTabs.tsx — one folding section, four tabs, above Alerts in the chart's left column: Econ Events, Earnings, Large
 * Orders, Control (who is buying or selling the stock). It was a window left of ATHI in the top row from 2 Dec 2026 until the owner
 * found it distracting (2 Jan 2027); its fifth tab, Sum Alerts, joined the Alerts list (AlertToasts). Starts folded; open or folded
 * and the open tab are remembered. A tab loads only while it is open. */

import React, { useState } from 'react';
import EconBody from './EconPane';
import EarningsBody from './EarningsPane';
import LargeOrdersBody from './LargeOrdersPane';
import ControlRead from './ControlRead';

const TABS = [['econ', 'Econ Events', 'Economic events'], ['earnings', 'Earnings', 'Big companies reporting today and tomorrow'], ['orders', 'Large Orders', 'Stocks with the most large-order buying and selling'], ['control', 'Control', 'Who is buying or selling the charted stock']] as const;
type Tab = (typeof TABS)[number][0];
const KEY = 'ctt_chart_top_tab', FOLD = 'ctt_fold_tabs';
const load = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } };

export default function TopTabs({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [tab, setTab] = useState<Tab>(() => { const o = load(KEY), v = o === 'options' ? 'control' : o; return TABS.some(([k]) => k === v) ? (v as Tab) : 'econ'; });
  const [open, setOpen] = useState(() => load(FOLD) === '1');
  const pick = (k: Tab) => { setTab(k); save(KEY, k); };
  const fold = () => { setOpen(!open); save(FOLD, open ? '0' : '1'); };
  return (
    <section data-top-tabs className="border-b border-[var(--line)] py-2.5">
      <button onClick={fold} aria-expanded={open} className="flex w-full items-baseline gap-2 px-4 text-left outline-none">
        <h3 className="shrink-0 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Market feed</h3>
        {!open && <span className="ml-auto min-w-0 truncate text-[10px] tabular-nums text-[var(--muted)]">Econ · Earnings · Orders · Control</span>}
        <span className={`${open ? 'ml-auto rotate-90' : ''} shrink-0 text-[10px] text-[var(--faint)] transition-transform`}>›</span>
      </button>
      {open && <>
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
        {/* Scrolls inside itself, so Alerts below stays in reach. */}
        <div className="max-h-[300px] overflow-y-auto px-0.5 pt-1 text-[11px]">
          {tab === 'econ' ? <EconBody fixture={fixture} /> : tab === 'orders' ? <LargeOrdersBody current={current} onPick={onPick} fixture={fixture} /> : tab === 'control' ? <ControlRead sym={current} fixture={fixture} /> : <EarningsBody current={current} onPick={onPick} fixture={fixture} />}
        </div>
      </>}
    </section>
  );
}
