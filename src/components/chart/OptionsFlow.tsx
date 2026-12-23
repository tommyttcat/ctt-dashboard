'use client';

/* components/chart/OptionsFlow.tsx — the Options tab (owner, 23 Dec 2026): who's in control of the stock, its bars across the whole panel
 * ("I liked this stretched all the way across"), then the charted ticker's busiest calls and puts, side by side when there is room.
 * Rides the GEX answer (lib/chart/gexFeed), so it adds no request of its own while the GEX lines are on. The bought share of each contract
 * is one more request after each update (/api/admin/chart/opt-sides); its column only shows when Webull answers. */
import React, { useEffect, useMemo, useState } from 'react';
import ControlRead from './ControlRead';
import { subscribeGex, type Gex } from '@/lib/chart/gexFeed';
import { shown, type Flow, type FlowRow } from '@/lib/chart/optFlow';
import { lean, occ, type Sides } from '@/lib/chart/optSides';

const usd = (v: number) => (v >= 1e9 ? `$${(v / 1e9).toFixed(1)}B` : v >= 1e7 ? `$${Math.round(v / 1e6)}M` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}K`);
const clock = (t: number) => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(t);
/* New and Bought only take a column once they have something. In a narrow block with both, New gives way (@container). */
const cols = (n: boolean, b: boolean) => `grid items-baseline gap-x-1 px-2 ${n && b ? 'grid-cols-[38px_minmax(30px,1fr)_40px_40px_30px] @[260px]:grid-cols-[38px_minmax(30px,1fr)_50px_42px_40px_30px]'
  : n || b ? 'grid-cols-[38px_minmax(30px,1fr)_42px_40px_30px]' : 'grid-cols-[44px_minmax(36px,1fr)_48px_36px]'}`;
const CRYPTO = /USD$/;
const INK = { up: 'var(--up)', down: 'var(--down)', even: 'var(--text)' } as const, MEANS = { up: 'leans up', down: 'leans down', even: 'no clear side' } as const;
const SAMPLE: Flow = { calls: 9.4e6, puts: 5.1e6, prevAt: null, rows: [
  { id: 'a', exp: '2026-12-24', strike: 38, call: true, vol: 21400, oi: 6100, usd: 2.9e6, now: 640e3 }, { id: 'b', exp: '2026-12-24', strike: 36, call: false, vol: 9800, oi: 12000, usd: 1.1e6, now: 210e3 }, { id: 'c', exp: '2027-01-15', strike: 45, call: true, vol: 5200, oi: 18000, usd: 940e3, now: null }] };
const SAMPLE_SIDES: Record<string, Sides> = { a: { bought: 13000, sold: 7000, all: 21000, full: true }, b: { bought: 6200, sold: 3100, all: 9700, full: true }, c: { bought: 500, sold: 520, all: 1100, full: false } };

export default function OptionsFlow({ sym, fixture }: { sym: string; fixture: boolean }) {
  const [got, setGot] = useState<{ sym: string; g: Gex | null } | null>(null);
  const [sides, setSides] = useState<{ sym: string; by: Record<string, Sides>; delay: number | null } | null>(null);
  const none = CRYPTO.test(sym);
  useEffect(() => { if (!fixture && !none) return subscribeGex(sym, g => setGot({ sym, g }), true); }, [sym, fixture, none]);
  const g = got?.sym === sym ? got.g : null, f = fixture ? SAMPLE : g?.flow;
  const calls = useMemo(() => (f ? shown(f, true) : []), [f]), puts = useMemo(() => (f ? shown(f, false) : []), [f]);
  const name = (r: FlowRow) => (fixture ? r.id : occ(sym, r.exp, r.call, r.strike));
  const ask = fixture || none ? '' : [...calls, ...puts].map(name).join(','), at = g?.at ?? 0;
  useEffect(() => {
    if (!ask) return;
    let on = true;
    fetch(`/api/admin/chart/opt-sides?c=${ask}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
      .then(j => { if (on && j?.sides) setSides({ sym, by: j.sides, delay: j.delay ?? null }); });
    return () => { on = false; };
  }, [ask, at, sym]);
  if (none) return null;
  const by = fixture ? SAMPLE_SIDES : sides?.sym === sym ? sides.by : {}, delay = fixture ? 15 : sides?.sym === sym ? sides.delay : null;
  const hasSide = [...calls, ...puts].some(r => lean(by[name(r)], r.call, r.vol));
  const side = (f: Flow, call: boolean) => {
    const rows = call ? calls : puts, c = call ? 'var(--up)' : 'var(--down)';
    const hasNew = rows.some(r => r.now), grid = cols(hasNew, hasSide), newCell = hasSide ? 'hidden @[260px]:block' : '';
    return (
      <div className="@container min-w-0 pt-1">
        <div className="flex justify-between gap-x-2 px-2 font-semibold" title={`Dollars traded in ${call ? 'calls' : 'puts'} today, bought and sold together`}>
          <span className="text-[var(--text)]">{sym} {call ? 'calls' : 'puts'}</span><span style={{ color: c }}>{usd(call ? f.calls : f.puts)}</span>
        </div>
        {!rows.length ? <p className="px-2 text-[var(--muted)]">None over $100K yet.</p> : <>
          <div className={`${grid} text-[var(--faint)]`}>
            <span title="Strike price">Strike</span>
            <span title="Expiration">Exp</span>
            {hasNew && <span className={`text-right ${newCell}`} title="Dollars traded since the look before, about 5 minutes">New</span>}
            {hasSide && <span className="text-right" title={`Share of today's contracts that were bought. Green leans up (calls bought, puts sold), red leans down (calls sold, puts bought).${delay ? ` ${delay} minutes behind.` : ''}`}>Bought</span>}
            <span className="text-right" title="Dollars traded today">Today</span>
            <span className="text-right" title="Today's volume against last night's open interest. Over 1x = more traded than was open, so likely new positions.">V/OI</span>
          </div>
          {rows.map(r => {
            const x = r.oi > 0 ? r.vol / r.oi : null, hot = x == null || x >= 1, l = lean(by[name(r)], call, r.vol);
            return (
              <div key={r.id} title={`${r.vol.toLocaleString('en-US')} contracts today, ${r.oi.toLocaleString('en-US')} open last night`} className={grid}>
                <b style={{ color: c }}>{r.strike}{call ? 'C' : 'P'}</b>
                <span className="text-[var(--muted)]">{Number(r.exp.slice(5, 7))}/{Number(r.exp.slice(8))}</span>
                {hasNew && <span className={`text-right font-semibold text-[var(--text)] ${newCell}`}>{r.now ? `+${usd(r.now)}` : ''}</span>}
                {hasSide && <span className="text-right" style={l ? { color: INK[l.to], opacity: l.part ? 0.5 : 1 } : undefined}
                  title={l ? `${Math.round(l.pct * 100)}% bought: ${MEANS[l.to]}${l.part ? '. Only the latest trades, under half of today' : ''}` : undefined}>{l ? `${Math.round(l.pct * 100)}%` : ''}</span>}
                <span className="text-right text-[var(--text)]">{usd(r.usd)}</span>
                <span className={`text-right ${hot ? 'font-semibold text-[var(--text)]' : 'text-[var(--faint)]'}`}>{x == null ? 'new' : `${x >= 10 ? Math.round(x) : x.toFixed(1)}x`}</span>
              </div>
            );
          })}
        </>}
      </div>
    );
  };
  return (
    <div className="pb-1 tabular-nums leading-[1.6]">
      <div className="border-b border-[var(--line)] pb-1"><ControlRead sym={sym} fixture={fixture} /></div>
      {f ? <div className="grid grid-cols-[repeat(auto-fit,minmax(min(216px,100%),1fr))] gap-x-4">{side(f, true)}{side(f, false)}</div> : <p className="px-2 pt-1 text-[var(--muted)]">{got?.sym === sym ? 'No options data for this ticker right now.' : 'Options: loading…'}</p>}
      {f && <p className="px-2 pt-0.5 text-[var(--faint)]" title="The next 4 expirations plus the next weekly and monthly. Not tested as a signal.">{g ? `Options as of ${clock(g.at)} ET · ` : ''}total traded, either side{delay && hasSide ? ` · Bought is ${delay} min behind` : ''}</p>}
    </div>
  );
}
