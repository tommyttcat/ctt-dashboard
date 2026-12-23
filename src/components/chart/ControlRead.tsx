'use client';

/* components/chart/ControlRead.tsx — "Buyers in control / Sellers in control / Even" for the charted ticker, the Control tab
 * (owner, 23 Dec 2026). The stock's own trades (lib/chart/control), from the same feed as the charts' tags (lib/chart/controlFeed). The
 * busiest options calls and puts sat below it for a morning and were taken off (owner: "just have the top"). */
import React, { useEffect, useState } from 'react';
import { control, recent, type Control } from '@/lib/chart/control';
import { subscribeControl, type ControlState } from '@/lib/chart/controlFeed';

const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e7 ? `$${Math.round(v / 1e6)}M` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);
export const CONTROL_NAME = { buyers: 'Buyers', sellers: 'Sellers', even: 'Even' } as const, CONTROL_INK = { buyers: 'var(--up)', sellers: 'var(--down)', even: 'var(--muted)' } as const;
export const CONTROL_SAMPLE: ControlState = { failed: false, today: true, stale: false, list: [
  { at: 0, date: '20261223', in: 92e6, out: 95e6, bigIn: 31e6, bigOut: 34e6 }, { at: 600_000, date: '20261223', in: 100.7e6, out: 108.8e6, bigIn: 34e6, bigOut: 39.2e6 }] };

export default function ControlRead({ sym, fixture }: { sym: string; fixture: boolean }) {
  const [got, setGot] = useState<{ sym: string; s: ControlState } | null>(null);
  const none = /USD$/.test(sym);   // crypto: Webull's money flow is stocks and ETFs only
  useEffect(() => { if (!fixture && !none) return subscribeControl(sym, s => setGot({ sym, s }), true); }, [sym, fixture, none]);
  if (none) return <p className="px-2 pt-1 text-[var(--muted)]">Stocks and ETFs only.</p>;
  const s = fixture ? CONTROL_SAMPLE : got?.sym === sym ? got.s : null, d = s?.list[s.list.length - 1];
  if (!s || !d) return <p className="px-2 pt-1 text-[var(--muted)]">{s?.failed ? `No buy and sell totals for ${sym} right now.` : 'Buyers or sellers: loading…'}</p>;
  const day = control(d.in, d.out), big = control(d.bigIn, d.bigOut), now = recent(s.list), old = !s.today;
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
      <div className="px-2 font-semibold text-[var(--text)]" title="Dollars bought against dollars sold in the stock itself, from Webull. 55% or more bought = buyers, 45% or less = sellers. Not tested as a signal.">{sym} stock · who&apos;s in control</div>
      {!old && row(now ? `Last ${now.min}m` : 'Now', now, 'ready in about 5 minutes')}
      {row(old ? 'Last day' : 'Today', day, 'too little traded')}
      {row('Big orders', big, 'too few')}
    </div>
  );
}
