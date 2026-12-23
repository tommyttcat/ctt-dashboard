'use client';

/* components/chart/OptionsFlow.tsx — the charted ticker's busiest option contracts, in its own Options tab (owner, 23 Dec 2026).
 * Rides the GEX answer (lib/chart/gexFeed), so it adds no request of its own while the GEX lines are on. */
import React, { useEffect, useState } from 'react';
import ControlRead from './ControlRead';
import { subscribeGex, type Gex } from '@/lib/chart/gexFeed';
import type { Flow } from '@/lib/chart/optFlow';

const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e7 ? `$${Math.round(v / 1e6)}M` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);
const clock = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(t);
const COLS = 'grid grid-cols-[minmax(58px,1fr)_42px_40px_30px] items-baseline gap-x-1 px-2';
const CRYPTO = /USD$/;
const SAMPLE: Flow = { calls: 9.4e6, puts: 5.1e6, prevAt: null, rows: [
  { id: 'a', exp: '2026-12-24', strike: 38, call: true, vol: 21400, oi: 6100, usd: 2.9e6, now: 640e3 }, { id: 'b', exp: '2026-12-24', strike: 36, call: false, vol: 9800, oi: 12000, usd: 1.1e6, now: 210e3 }, { id: 'c', exp: '2027-01-15', strike: 45, call: true, vol: 5200, oi: 18000, usd: 940e3, now: null }] };

export default function OptionsFlow({ sym, fixture }: { sym: string; fixture: boolean }) {
  const [got, setGot] = useState<{ sym: string; g: Gex | null } | null>(null);
  const none = CRYPTO.test(sym);
  useEffect(() => { if (!fixture && !none) return subscribeGex(sym, g => setGot({ sym, g })); }, [sym, fixture, none]);
  if (none) return null;
  const g = got?.sym === sym ? got.g : null, f = fixture ? SAMPLE : g?.flow, all = f ? f.calls + f.puts : 0;
  return (
    <div className="pb-1 tabular-nums leading-[1.5]">
      <ControlRead sym={sym} fixture={fixture} />
      <div className="flex flex-wrap justify-between gap-x-2 px-2 pt-1">
        <span className="font-semibold text-[var(--text)]">{sym} options</span>
        {f && all > 0 && <span className="whitespace-nowrap text-[var(--muted)]" title="Dollars traded in calls and in puts today"><span style={{ color: 'var(--up)' }}>C {usd(f.calls)}</span> · <span style={{ color: 'var(--down)' }}>P {usd(f.puts)}</span></span>}
      </div>
      {!f ? <p className="px-2 text-[var(--muted)]">{got?.sym === sym ? 'No options data for this ticker right now.' : 'Loading, up to 30 seconds…'}</p> : !f.rows.length ? <p className="px-2 text-[var(--muted)]">No contract has traded $100K yet.</p> : <>
        <div className={`${COLS} text-[var(--faint)]`}>
          <span>Contract</span>
          <span className="text-right" title="Dollars traded since the look before, about 5 minutes">New</span>
          <span className="text-right" title="Dollars traded today">Today</span>
          <span className="text-right" title="Today's volume against last night's open interest. Over 1x = more traded than was open, so likely new positions.">V/OI</span>
        </div>
        {f.rows.map(r => {
          const c = r.call ? 'var(--up)' : 'var(--down)', x = r.oi > 0 ? r.vol / r.oi : null, hot = x == null || x >= 1;
          return (
            <div key={r.id} title={`${r.vol.toLocaleString('en-US')} contracts today, ${r.oi.toLocaleString('en-US')} open last night`} className={`${COLS} py-[1px]`}
              style={hot ? { background: `color-mix(in srgb, ${c} 10%, transparent)`, boxShadow: `inset 2px 0 0 ${c}` } : undefined}>
              <span className="whitespace-nowrap"><b style={{ color: c }}>{r.strike}{r.call ? 'C' : 'P'}</b> <span className="text-[var(--muted)]">{Number(r.exp.slice(5, 7))}/{Number(r.exp.slice(8))}</span></span>
              <span className="text-right font-semibold text-[var(--text)]">{r.now ? `+${usd(r.now)}` : '–'}</span>
              <span className="text-right text-[var(--text)]">{usd(r.usd)}</span>
              <span className="text-right text-[var(--muted)]">{x == null ? 'new' : `${x >= 10 ? Math.round(x) : x.toFixed(1)}x`}</span>
            </div>
          );
        })}
        <p className="px-2 pt-0.5 text-[var(--faint)]" title="TradeStation sends totals per contract, not single trades. The next 4 expirations plus the next weekly and monthly. Not tested as a signal.">{g ? `updated ${clock(g.at)} ET · ` : ''}money traded, not who bought</p>
      </>}
    </div>
  );
}
