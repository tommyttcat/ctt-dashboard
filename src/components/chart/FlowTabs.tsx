'use client';
/* components/chart/FlowTabs.tsx — COT as a tab on TapeDeck's toolbar, left of the favorite drawing tools (owner,
 * 4 Dec 2026: "add it over here … as tabs"). Click the tab to show its one-line reading for the right column's ticker;
 * click it again to close it. Open or closed is remembered in this browser.
 *
 *   COT  CFTC positioning of the future behind the ticker (app/api/admin/chart/cot, kept 6 h)
 *
 * A GEX (dealer gamma) tab sat beside it for an hour on 4 Dec and was removed ("kill GEX"): neither the Polygon plan nor
 * the site's Webull key carries option quotes. */

import { useEffect, useState } from 'react';
import InfoDot from '@/components/InfoDot';
import type { Cot } from '@/lib/chart/cot';

type Tab = 'cot';
const KEY = 'ctt_chart_flow_tab';

const SAMPLE_COT: Cot = { fut: 'NQ', name: 'Nasdaq 100 E-Mini', date: '2026-12-01', funds: { net: 15761, chg: 1332, longPct: 55.8 }, hedgers: { net: -40241, chg: 1113 }, small: { net: 24480, chg: -2445 }, oi: 311327, fundsPctile: 38 };

const big = (v: number) => {
  const a = Math.abs(v), sign = v < 0 ? '−' : '+';
  const body = a >= 1e9 ? `${(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${(a / 1e3).toFixed(1)}K` : `${Math.round(a)}`;
  return `${sign}${body}`;
};
const day = (d: string | null) => (d ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
const tone = (v: number) => (v > 0 ? 'text-[var(--up)]' : v < 0 ? 'text-[var(--down)]' : 'text-[var(--muted)]');

export default function FlowTabs({ sym, fixture }: { sym: string; fixture: boolean }) {
  const [tab, setTab] = useState<Tab | null>(null);
  const [cot, setCot] = useState<{ s: string; cot: Cot | null } | null>(null);
  const [errAt, setErrAt] = useState<{ k: string; msg: string } | null>(null);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after mount (no localStorage on the server)
  useEffect(() => { try { const v = localStorage.getItem(KEY); if (v === 'cot') setTab(v); } catch { /* storage off */ } }, []);
  const pick = (t: Tab) => setTab(cur => { const next = cur === t ? null : t; if (next) localStorage.setItem(KEY, next); else localStorage.removeItem(KEY); return next; });

  useEffect(() => {
    if (!tab || !sym || fixture) return;
    let live = true;
    const k = `${tab}:${sym}`;
    const load = async () => {
      try {
        const r = await fetch(`/api/admin/chart/${tab}?s=${encodeURIComponent(sym)}`, { cache: 'no-store' });
        const j = await r.json();
        if (!live) return;
        if (!r.ok) { setErrAt({ k, msg: j?.error || 'Could not load' }); return; }
        setErrAt(null);
        setCot(j);
      } catch { if (live) setErrAt({ k, msg: 'Could not load' }); }
    };
    load();   // COT changes weekly: one load per ticker, no polling
    return () => { live = false; };
  }, [tab, sym, fixture]);

  const btn = (t: Tab, label: string, tip: string) => (
    <button onClick={() => pick(t)} title={tip}
      className={`shrink-0 outline-none flex items-center gap-1.5 px-2.5 h-8 rounded-lg text-[12px] font-medium transition-colors ${tab === t ? 'bg-[var(--raise)] text-[var(--text)]' : 'text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]'}`}>
      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tab === t ? 'bg-[var(--accent)]' : 'bg-transparent'}`} />{label}
    </button>
  );

  // Dev sample page (/tapedeck?fixture=1): made-up readings, no network.
  const c = fixture ? { s: sym, cot: sym === 'MSTZ' ? null : SAMPLE_COT } : cot && cot.s === sym ? cot : null;
  const err = errAt && errAt.k === `${tab}:${sym}` ? errAt.msg : null;
  let body: React.ReactNode = null;
  if (tab && err) body = <span className="text-[var(--faint)]">{err}</span>;
  else if (tab === 'cot') body = !c ? <span className="text-[var(--faint)]">Loading COT…</span> : !c.cot ? <span className="text-[var(--faint)]">No futures market behind {sym}</span> : (() => {
    const k = c.cot;
    return (
      <InfoDot place="above" content={<div className="whitespace-pre-line">{
        `CFTC Commitments of Traders, ${k.name} futures, positions as of Tue ${day(k.date)} (published Friday 3:30 pm ET).\n\n` +
        `Funds: large speculators (hedge funds, CTAs). Net long ${k.funds.longPct.toFixed(0)}% of their positions.\n` +
        `Hedgers: commercials (dealers, producers, banks hedging) ${big(k.hedgers.net)} (${big(k.hedgers.chg)} on the week).\n` +
        `Small traders: ${big(k.small.net)} (${big(k.small.chg)} on the week).\n` +
        (k.fundsPctile != null ? `3-yr: where the funds' net sits in its 3-year range (0 = most short, 100 = most long).\n` : '') +
        `\nOpen interest ${k.oi.toLocaleString('en-US')} contracts. Weekly and a few days old by the time it is out.`
      }</div>}>
        <span className="flex items-center gap-3 whitespace-nowrap tabular-nums text-[12px]">
          <span className="text-[var(--muted)]">{k.fut}</span>
          <span><span className="text-[var(--faint)]">Funds </span><span className={`font-semibold ${tone(k.funds.net)}`}>{big(k.funds.net)}</span><span className={`ml-1 ${tone(k.funds.chg)}`}>({big(k.funds.chg)} wk)</span></span>
          <span><span className="text-[var(--faint)]">Hedgers </span><span className={`font-semibold ${tone(k.hedgers.net)}`}>{big(k.hedgers.net)}</span></span>
          {k.fundsPctile != null && <span><span className="text-[var(--faint)]">3-yr </span><span className="font-semibold">{Math.round(k.fundsPctile)}%</span></span>}
          <span className="text-[var(--faint)]">{day(k.date)}</span>
        </span>
      </InfoDot>
    );
  })();

  return (
    <div className="flex items-center gap-1 shrink-0 pl-2 border-l border-[var(--line)]" aria-label="COT">
      {btn('cot', 'COT', 'CFTC Commitments of Traders for the future behind this ticker')}
      {body && <div className="pl-1.5 pr-1 min-w-0">{body}</div>}
    </div>
  );
}
