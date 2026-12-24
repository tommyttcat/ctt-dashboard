'use client';

/* components/chart/ControlRead.tsx — "Buyers in control / Sellers in control / Even" for the charted ticker, the Control tab
 * (owner, 23 Dec 2026). The stock's own trades (lib/chart/control), from the same feed as the charts' tags (lib/chart/controlFeed). The
 * busiest options calls and puts sat below it for a morning and were taken off (owner: "just have the top"). */
import React, { useEffect, useState } from 'react';
import { control, recent, type Control, type Verdict, type Way } from '@/lib/chart/control';
import { subscribeControl, type ControlState } from '@/lib/chart/controlFeed';

const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e7 ? `$${Math.round(v / 1e6)}M` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);
export const CONTROL_NAME = { buyers: 'Buyers', sellers: 'Sellers', even: 'Even' } as const, CONTROL_INK = { buyers: 'var(--up)', sellers: 'var(--down)', even: 'var(--muted)' } as const;
export const CONTROL_SAMPLE: ControlState = { failed: false, today: true, stale: false, verdict: { side: 'sellers', flow10: -1, flow30: -1, move: -1, vwap: -1, fast: -1, big: 0, no: [] }, list: [
  { at: 0, date: '20261223', in: 92e6, out: 95e6, bigIn: 31e6, bigOut: 34e6 }, { at: 600_000, date: '20261223', in: 100.7e6, out: 108.8e6, bigIn: 34e6, bigOut: 39.2e6 }] };

/** The four checks in words. */
export const checksOf = (v: Verdict): { way: Way; text: string }[] => [
  { way: v.flow10, text: 'dollars, last 10 min' }, { way: v.flow30, text: 'dollars, last 30 min' },
  { way: v.move, text: 'price, last 10 min' }, { way: v.fast, text: 'price, last 4 min' }, { way: v.vwap, text: v.vwap < 0 ? 'below VWAP' : 'above VWAP' },
];

export default function ControlRead({ sym, fixture }: { sym: string; fixture: boolean }) {
  const [got, setGot] = useState<{ sym: string; s: ControlState } | null>(null);
  const none = /USD$/.test(sym);   // crypto: Webull's money flow is stocks and ETFs only
  useEffect(() => { if (!fixture && !none) return subscribeControl(sym, s => setGot({ sym, s }), true); }, [sym, fixture, none]);
  if (none) return <p className="px-2 pt-1 text-[var(--muted)]">Stocks and ETFs only.</p>;
  const s = fixture ? CONTROL_SAMPLE : got?.sym === sym ? got.s : null, d = s?.list[s.list.length - 1];
  if (!s || !d) return <p className="px-2 pt-1 text-[var(--muted)]">{s?.failed ? `No buy and sell totals for ${sym} right now.` : 'Buyers or sellers: loading…'}</p>;
  const day = control(d.in, d.out), big = control(d.bigIn, d.bigOut), now = recent(s.list), half = recent(s.list, 30 * 60_000), old = !s.today, v = old || s.stale ? null : s.verdict;
  const row = (name: string, c: Control | null, wait: string) => (
    <div className="grid grid-cols-[62px_50px_minmax(20px,1fr)_30px] items-center gap-x-1.5 px-2" title={c ? `${usd(c.bought)} bought, ${usd(c.sold)} sold` : undefined}>
      <span className="whitespace-nowrap text-[var(--muted)]">{name}</span>
      {c ? <>
        <b style={{ color: CONTROL_INK[c.side] }}>{CONTROL_NAME[c.side]}</b>
        <span className="flex h-1.5 overflow-hidden rounded-full"><span style={{ width: `${c.share * 100}%`, background: 'var(--up)', opacity: 0.7 }} /><span className="flex-1" style={{ background: 'var(--down)', opacity: 0.7 }} /></span>
        <span className="text-right text-[var(--text)]">{Math.round(c.share * 100)}%</span>
      </> : <span className="col-span-3 text-[var(--faint)]">{wait}</span>}
    </div>
  );
  return (
    <div className="flex flex-col gap-2 pt-1 pb-2 tabular-nums leading-[1.6]">
      <div className="flex flex-wrap items-baseline gap-x-2 px-2 font-semibold text-[var(--text)]" title="Dollars bought against sold in the stock over 10 and 30 minutes (Webull), backed by the price. It says Buyers or Sellers only when price, VWAP and big orders do not disagree; otherwise Even, with the reason. It shows who is pushing, not where price goes next: in 40 days of tests that was a coin flip.">
        <span>{sym}</span>
        {v ? <><span style={{ color: CONTROL_INK[v.side] }}>{CONTROL_NAME[v.side]}</span>{v.no.length > 0 && <span className="font-normal text-[var(--muted)]">{v.flow10 > 0 ? 'more bought, but ' : v.flow10 < 0 ? 'more sold, but ' : ''}{v.no.join(', ')}</span>}</> : <span>who&apos;s in control</span>}
      </div>
      {v && <div className="flex flex-wrap gap-x-3 px-2 text-[var(--muted)]">
        {checksOf(v).slice(2).map(c => <span key={c.text}><span style={{ color: CONTROL_INK[c.way > 0 ? 'buyers' : c.way < 0 ? 'sellers' : 'even'] }}>{c.way > 0 ? '▲' : c.way < 0 ? '▼' : '–'}</span> {c.text}</span>)}
      </div>}
      {!old && row(now ? `Last ${now.min}m` : 'Now', now, 'ready in about 5 minutes')}
      {!old && half && half.min >= 20 && row(`Last ${half.min}m`, half, '')}
      {row(old ? 'Last day' : 'Today', day, 'too little traded')}
      {row('Big orders', big, 'too few')}
    </div>
  );
}
