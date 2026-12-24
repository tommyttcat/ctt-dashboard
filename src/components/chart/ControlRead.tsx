'use client';

/* components/chart/ControlRead.tsx — "Buyers in control / Sellers in control / Even" for the charted ticker, the Control tab
 * (owner, 23 Dec 2026). The stock's own trades (lib/chart/control), from the same feed as the charts' tags (lib/chart/controlFeed). The
 * busiest options calls and puts sat below it for a morning and were taken off (owner: "just have the top"). */
import React, { useEffect, useState } from 'react';
import { control, recent, why, type Control, type Verdict, type Way } from '@/lib/chart/control';
import { subscribeControl, type ControlState } from '@/lib/chart/controlFeed';

const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e7 ? `$${Math.round(v / 1e6)}M` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);
export const CONTROL_NAME = { buyers: 'Buyers', sellers: 'Sellers', even: 'Even' } as const, CONTROL_INK = { buyers: 'var(--up)', sellers: 'var(--down)', even: 'var(--muted)' } as const;
export const CONTROL_SAMPLE: ControlState = { failed: false, today: true, stale: false, verdict: { side: 'sellers', flow10: -1, flow30: -1, move: -1, vwap: 1, yes: 3, of: 4 }, list: [
  { at: 0, date: '20261223', in: 92e6, out: 95e6, bigIn: 31e6, bigOut: 34e6 }, { at: 600_000, date: '20261223', in: 100.7e6, out: 108.8e6, bigIn: 34e6, bigOut: 39.2e6 }] };

export const CONTROL_SAYS = { buyers: 'Buyers in control', sellers: 'Sellers in control', even: 'No one in control' } as const;

/** The four checks in words. */
export const checksOf = (v: Verdict): { way: Way; text: string }[] => [
  { way: v.flow10, text: 'dollars, last 10 min' }, { way: v.flow30, text: 'dollars, last 30 min' },
  ...(v.move == null ? [] : [{ way: v.move, text: 'price, last 10 min' }]), ...(v.vwap == null ? [] : [{ way: v.vwap, text: v.vwap < 0 ? 'below VWAP' : 'above VWAP' }]),
];

export default function ControlRead({ sym, fixture }: { sym: string; fixture: boolean }) {
  const [got, setGot] = useState<{ sym: string; s: ControlState } | null>(null);
  const none = /USD$/.test(sym);   // crypto: Webull's money flow is stocks and ETFs only
  useEffect(() => { if (!fixture && !none) return subscribeControl(sym, s => setGot({ sym, s }), true); }, [sym, fixture, none]);
  if (none) return <p className="px-2 pt-1 text-[var(--muted)]">Stocks and ETFs only.</p>;
  const s = fixture ? CONTROL_SAMPLE : got?.sym === sym ? got.s : null, d = s?.list[s.list.length - 1];
  if (!s || !d) return <p className="px-2 pt-1 text-[var(--muted)]">{s?.failed ? `No buy and sell totals for ${sym} right now.` : 'Buyers or sellers: loading…'}</p>;
  const day = control(d.in, d.out), big = control(d.bigIn, d.bigOut), now = recent(s.list), half = recent(s.list, 30 * 60_000), old = !s.today, v = old || s.stale ? null : s.verdict;
  const sideOf = (w: Way) => (w > 0 ? 'buyers' : w < 0 ? 'sellers' : 'even') as keyof typeof CONTROL_INK;
  const line = 'grid grid-cols-[6.4em_4.6em_minmax(20px,1fr)] items-center gap-x-1.5 px-2', name = 'whitespace-nowrap text-[var(--muted)]';
  // Every row reads the same way: what, then its answer, green or red. `w` = the check's own call, so a row never disagrees with the vote.
  const money = (label: string, c: Control | null, wait: string, w?: Way) => {
    const side = c && (w == null ? c.side : sideOf(w));
    return (
      <div className={line} title={c ? `${usd(c.bought)} bought, ${usd(c.sold)} sold (${Math.round(c.share * 100)}% bought)` : undefined}>
        <span className={name}>{label}</span>
        {c && side ? <>
          <b style={{ color: CONTROL_INK[side] }}>{side === 'buyers' ? 'Buying' : side === 'sellers' ? 'Selling' : 'Even'}</b>
          <span className="relative flex h-1.5"><span className="rounded-l-full" style={{ width: `${c.share * 100}%`, background: 'var(--up)', opacity: 0.7 }} /><span className="flex-1 rounded-r-full" style={{ background: 'var(--down)', opacity: 0.7 }} /><span className="absolute -top-0.5 -bottom-0.5 left-1/2 w-px bg-[var(--text)]" /></span>
        </> : <span className="col-span-2 text-[var(--faint)]">{wait}</span>}
      </div>
    );
  };
  const price = (label: string, w: Way, up: string, down: string, tip: string) => (
    <div className={line} title={tip}><span className={name}>{label}</span><b style={{ color: CONTROL_INK[sideOf(w)] }}>{w > 0 ? up : w < 0 ? down : 'Flat'}</b></div>
  );
  return (
    <div className="flex flex-col gap-2 pt-1 pb-2 tabular-nums leading-[1.6]">
      <div className="px-2" title="Four checks vote: price over 10 minutes, price against VWAP, and dollars bought against sold over 10 and 30 minutes (Webull). Three on one side with none against put that side in control. Shows who is pushing now, not where price goes next.">
        <div className="font-semibold text-[var(--text)]">{sym} {v ? <span style={{ color: CONTROL_INK[v.side] }}>{CONTROL_SAYS[v.side]}</span> : old ? 'last session' : 'who\u2019s in control'}</div>
        {v && <div className="text-[var(--text)]">{why(v)}</div>}
      </div>
      {v?.move != null && price('Price 10m', v.move, 'Rising', 'Falling', 'Price now against 10 minutes ago')}
      {v?.vwap != null && price('VWAP', v.vwap, 'Above', 'Below', "Price against today's VWAP, from the 9:30 open")}
      {!old && money(now ? `Money ${now.min}m` : 'Money now', now, 'ready in about 5 min', v?.flow10)}
      {!old && half && half.min >= 20 && money(`Money ${half.min}m`, half, '', v?.flow30)}
      {money(old ? 'Last day' : 'All day', day, 'too little traded')}
      {money('Big orders', big, 'too few')}
    </div>
  );
}
