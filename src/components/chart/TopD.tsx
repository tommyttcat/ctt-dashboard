'use client';
/* components/chart/TopD.tsx — TopD on the Trading Desk (owner, 2 Jan 2027): the short list with what each name costs. Rules in lib/topd.
 * Live prices: one shared quotes call a minute while the Desk is on screen. Phone: six columns, tap a row for the rest. */
import React, { useEffect, useMemo, useState } from 'react';
import { TOPD, sortTop, yearChange, type Mult, type TopKey, type TopRow } from '@/lib/topd';
import { poll, pollMs } from '@/lib/poll';

type Live = Record<string, { price: number; pct: number }>;
const tone = (n: number | null) => (n == null ? 'text-[var(--muted)]' : n >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]');
const pct = (n: number | null) => (n == null ? '—' : `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`);
const x = (m: Mult) => (m == null ? 'n/a' : m === 'neg' ? 'neg' : `${m.toFixed(1)}x`);
const plain = (n: number | null, d = 1, unit = '') => (n == null ? 'n/a' : `${n.toFixed(d)}${unit}`);

const sampleRows = (): TopRow[] => TOPD.map((n, i) => ({ t: n.t, ipo: n.ipo != null, price: 100 + i, bases: [{ year: 2026, from: 60 + i * 5, to: null }], adr: 7 - i * 0.2, beta: n.ipo ? null : 2.4, growth: 20 + i * 9, evRev: 1.5 + i, pe: i === 12 ? 'neg' : 12 + i * 40, peg: i === 12 ? null : 0.3 + i / 10, evFcf: i % 5 ? 30 + i * 20 : 'neg' }));

export default function TopD({ fixture, onPick }: { fixture: boolean; onPick: (s: string) => void }) {
  const [rows, setRows] = useState<TopRow[] | null>(() => (fixture ? sampleRows() : null)), [failed, setFailed] = useState(false), [live, setLive] = useState<Live>({});
  const [sort, setSort] = useState<{ k: TopKey; up: boolean }>({ k: 'year', up: false }), [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (fixture) return;
    let on = true;
    void fetch('/api/admin/chart/topd').then(r => (r.ok ? r.json() : null)).catch(() => null).then(j => { if (!on) return; if (Array.isArray(j?.rows)) setRows(j.rows as TopRow[]); else setFailed(true); });
    const quotes = () => fetch(`/api/live-quotes?s=${TOPD.map(n => n.t).join(',')}`).then(r => (r.ok ? r.json() : null)).then(j => { if (on && j?.quotes) setLive(j.quotes as Live); }).catch(() => {});
    void quotes();
    const stop = poll(() => void quotes(), pollMs.marketHours(60_000, 900_000));
    return () => { on = false; stop(); };
  }, [fixture]);

  const year = Math.max(0, ...(rows ?? []).map(r => r.bases[0]?.year ?? 0)), two = (rows ?? []).some(r => r.bases.length > 1);
  const cols = useMemo(() => {
    const at = (r: TopRow, y: number) => yearChange(r.bases.find(b => b.year === y), live[r.t]?.price ?? r.price);
    type Col = { k: TopKey | 'last'; h: string; ask: string; val: (r: TopRow) => string | number | null; show: (r: TopRow) => string; cls?: (r: TopRow) => string; wide?: boolean };
    const all: (Col | null)[] = [
      { k: 'chg', h: 'Today', ask: 'How much has it moved today?', val: r => live[r.t]?.pct ?? null, show: r => pct(live[r.t]?.pct ?? null), cls: r => tone(live[r.t]?.pct ?? null) },
      { k: 'year', h: String(year), ask: `How much has it moved in ${year}? New listings count from their offer price.`, val: r => at(r, year), show: r => pct(at(r, year)), cls: r => tone(at(r, year)) },
      two ? { k: 'last', h: String(year - 1), ask: `How much did it move in ${year - 1}?`, val: r => at(r, year - 1), show: r => pct(at(r, year - 1)), cls: r => tone(at(r, year - 1)), wide: true } : null,
      { k: 'adr', h: 'ADR', ask: 'How much does it swing in a typical day?', val: r => r.adr, show: r => plain(r.adr, 1, '%') },
      { k: 'beta', h: 'Beta', ask: 'How much does it move when the market moves? 2 means about twice as much.', val: r => r.beta, show: r => plain(r.beta), wide: true },
      { k: 'growth', h: 'Growth', ask: 'How fast are sales forecast to grow over the next 12 months?', val: r => r.growth, show: r => plain(r.growth, 0, '%') },
      { k: 'evRev', h: 'EV/Sales', ask: 'What am I paying for sales? Company value over the next 12 months of sales.', val: r => r.evRev, show: r => x(r.evRev), wide: true },
      { k: 'pe', h: 'P/E', ask: 'What am I paying for profit? Price over the next 12 months of earnings.', val: r => r.pe, show: r => x(r.pe) },
      { k: 'peg', h: 'PEG', ask: 'Is that P/E justified by growth? Under 1 is cheap for the growth, over 2 is expensive.', val: r => r.peg, show: r => plain(r.peg, 2), wide: true },
      { k: 'evFcf', h: 'EV/FCF', ask: 'Is the profit turning into cash? Company value over the last 12 months of free cash flow.', val: r => r.evFcf, show: r => x(r.evFcf), wide: true },
    ];
    return all.filter((c): c is Col => !!c);
  }, [live, year, two]);

  const by = (ipo: boolean) => { const c = cols.find(y => y.k === sort.k); return sortTop((rows ?? []).filter(r => r.ipo === ipo), sort.k === 't' ? r => r.t : c?.val ?? (r => r.t), sort.up); };
  const line = (r: TopRow) => (
    <React.Fragment key={r.t}>
      <tr className="border-t border-[var(--line)] text-[var(--text)]" onClick={() => setOpen(o => (o === r.t ? null : r.t))}>
        <td className="py-2"><button onClick={e => { e.stopPropagation(); onPick(r.t); }} title={`Open the ${r.t} chart`} className="font-semibold hover:text-[var(--accent)]">{r.t}</button></td>
        {cols.map(c => <td key={c.k} className={`py-2 text-right ${c.cls?.(r) ?? ''} ${c.wide ? 'hidden md:table-cell' : ''}`}>{c.show(r)}</td>)}
      </tr>
      {open === r.t && <tr className="md:hidden"><td colSpan={6} className="pb-3">
        <dl className="space-y-1 rounded-lg bg-[var(--raise)] px-3 py-2 text-[12px] leading-[1.45]">{cols.filter(c => c.wide).map(c => <div key={c.k} className="flex justify-between gap-3"><dt className="min-w-0 text-[var(--muted)]">{c.ask}</dt><dd className={`shrink-0 font-semibold ${c.cls?.(r) ?? 'text-[var(--text)]'}`}>{c.show(r)}</dd></div>)}</dl>
      </td></tr>}
    </React.Fragment>
  );
  const head = (k: TopKey | 'last', h: string, tip: string, cls: string) => {
    const on = sort.k === k, btn = `whitespace-nowrap py-2.5 ${on ? 'text-[var(--text)]' : ''}`;
    return <th key={k} aria-sort={on ? (sort.up ? 'ascending' : 'descending') : 'none'} className={`p-0 font-normal ${cls}`}>{k === 'last' ? <span title={tip} className={btn}>{h}</span>
      : <button type="button" title={tip} onClick={() => setSort({ k, up: on ? !sort.up : k === 't' })} className={`${btn} hover:text-[var(--text)]`}>{h}{on ? (sort.up ? ' ↑' : ' ↓') : ''}</button>}</th>;
  };
  const ipos = by(true);
  return (
    <section className="mt-6" data-topd>
      <h3 className="text-[15px] font-semibold text-[var(--text)]">TopD</h3>
      <p className="mb-3 text-[12px] text-[var(--muted)]">Fast growth names most people know, and what you pay for each. A list to know well, not a buy list.<span className="md:hidden"> Tap a row for the rest.</span></p>
      {!rows ? <p className="text-[13px] text-[var(--muted)]">{failed ? 'The list could not load. Open the tab again to retry.' : 'Loading…'}</p> : (
        <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 sm:px-4">
          <table className="w-full text-[12px] tabular-nums sm:text-[13px]">
            <thead><tr className="text-[12px] text-[var(--muted)]">{head('t', 'Stock', 'Ticker', 'text-left')}{cols.map(c => head(c.k, c.h, c.ask, `text-right ${c.wide ? 'hidden md:table-cell' : ''}`))}</tr></thead>
            <tbody>{by(false).map(line)}{ipos.length > 0 && <tr className="border-t border-[var(--line)]"><td colSpan={cols.length + 1} className="pb-1 pt-3 text-[12px] text-[var(--muted)]">2026 IPOs, with 2026 counted from the offer price</td></tr>}{ipos.map(line)}</tbody>
          </table>
        </div>)}
      {rows && <p className="mt-2 text-[12px] leading-[1.5] text-[var(--muted)]">Growth, sales and profit are analyst forecasts for the next 12 months, refreshed twice a day. “neg” means no profit or cash yet. “n/a” means there is not enough to go on.</p>}
    </section>
  );
}
