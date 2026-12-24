'use client';

/* components/chart/ControlRead.tsx — "Buyers in control / Sellers in control / Even" for the charted ticker, the Control tab
 * (owner, 23 Dec 2026). The stock's own trades (lib/chart/control), from the same feed as the charts' tags (lib/chart/controlFeed). The
 * busiest options calls and puts sat below it for a morning and were taken off (owner: "just have the top"). */
import React, { useEffect, useState } from 'react';
import { control, losesIt, recent, takesOver, why, type Flip, type Verdict, type Way } from '@/lib/chart/control';
import { subscribeControl, type ControlState } from '@/lib/chart/controlFeed';

export const CONTROL_NAME = { buyers: 'Buyers', sellers: 'Sellers', even: 'Even' } as const, CONTROL_INK = { buyers: 'var(--up)', sellers: 'var(--down)', even: 'var(--muted)' } as const;
export const CONTROL_SAMPLE: ControlState = { failed: false, today: true, stale: false, verdict: { side: 'sellers', flow10: -1, flow30: -1, move: -1, vwap: 1, yes: 3, of: 4, share10: 0.39, share30: 0.45, px: { at: 0, move: -1, vwap: 1, pct: -0.4, ref: 207.01, vw: 202.3 } }, list: [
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
  const day = control(d.in, d.out), old = !s.today, v = old || s.stale ? null : s.verdict;
  const pct = (x: number) => `${Math.floor(x * 100 + 1e-6)}%`, usd = (x: number) => (x < 1 ? x.toFixed(4) : x.toFixed(2));
  const say = (f: Flip, side: 'buyers' | 'sellers') => {
    const act = side === 'buyers' ? 'buying' : 'selling';
    if (f.kind === 'price') return <>price {side === 'buyers' ? 'above' : 'below'} <b>{usd(f.level)}</b>{f.by && ` (${f.by === 'VWAP' ? 'VWAP' : '10m ago'})`}</>;
    if (f.kind === 'money') return <>{act} <b>{pct(f.need)}</b> (now {pct(f.now)})</>;
    return <>30m {act} <b>{pct(f.need)}</b> (now {pct(f.now)})</>;
  };
  const block = (head: string, list: Flip[], side: 'buyers' | 'sellers', join: string) => list.length > 0 && (
    <div>
      <div className="font-semibold" style={{ color: CONTROL_INK[side] }}>{head}</div>
      {list.map((f, i) => <div key={f.kind} title={f.kind === 'price' ? (f.by === '10 min ago' ? 'Where price was 10 minutes ago; moves along each minute' : f.by === 'VWAP' ? "Today's VWAP; moves along each minute" : '0.15% past where price was 10 minutes ago') : `Share of the dollars traded in the last ${f.kind === 'money' ? 10 : 30} minutes`} className="pl-2 text-[var(--text)]">{i > 0 && <span className="text-[var(--muted)]">{join} </span>}{say(f, side)}</div>)}
    </div>
  );
  const other = v?.side === 'buyers' ? 'sellers' : 'buyers';
  return (
    <div className="flex flex-col gap-2 px-2 pt-1 pb-2 tabular-nums leading-[1.6]">
      <div title="Four checks vote: price over 10 minutes, price against VWAP, and dollars bought against sold over 10 and 30 minutes (Webull). Three on one side with none against put that side in control. Shows who is pushing now, not where price goes next.">
        <div className="font-semibold text-[var(--text)]">{sym} {v ? <span style={{ color: CONTROL_INK[v.side] }}>{CONTROL_SAYS[v.side]}</span> : old ? 'last session' : 'who\u2019s in control'}</div>
        <div className="text-[var(--text)]">{v ? why(v) : !old ? 'Waiting for a fresh read' : day ? `${pct(day.share)} bought, ${pct(1 - day.share)} sold` : 'Too little traded'}</div>
      </div>
      {v && v.side !== 'even' && block(`${CONTROL_NAME[v.side]} lose it if`, losesIt(v), other, 'or')}
      {v && v.side !== 'buyers' && block('Buyers take over if', takesOver(v, 'buyers'), 'buyers', 'and')}
      {v && v.side !== 'sellers' && block('Sellers take over if', takesOver(v, 'sellers'), 'sellers', 'and')}
      {v && !recent(s.list) && <div className="text-[var(--muted)]">Buying and selling are all-day totals for the first few minutes.</div>}
    </div>
  );
}
