'use client';

/* components/chart/SmartStopBox.tsx — the Trade panel's smart stop (owner, 2 Dec 2026): where it goes and why, and how many
 * shares that allows for the dollars you are willing to lose. Nothing is sent from here except by Protect (= ⇧P), on the
 * practice account only. Every line keeps its height, so the ticket never moves. */

import React, { useSyncExternalStore } from 'react';
import { sharesFor, type SmartResult } from '@/lib/chart/smartStop';
import { getSmartPrefs, serverSmartPrefs, setSmartPrefs, subscribeSmartPrefs } from '@/lib/chart/smartPrefs';

const usd = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;

export default function SmartStopBox({ smart, last, held, buyingPower, live, onUse }: {
  smart: { long: SmartResult; short: SmartResult } | null; last: number | null;
  held: number; buyingPower: number | null; live: boolean; onUse: (qty: number) => void;
}) {
  const prefs = useSyncExternalStore(subscribeSmartPrefs, getSmartPrefs, serverSmartPrefs);
  const side = held > 0 ? 'long' : held < 0 ? 'short' : prefs.side;
  const r = smart?.[side] ?? null;
  const size = r?.ok && last ? sharesFor(prefs.risk, r.dist, last, buyingPower) : null;
  const why = r?.ok ? `${side === 'long' ? 'Below' : 'Above'} ${r.names.join(' + ')}` : r ? `None: ${r.why}` : 'Chart still loading';
  return (
    <div className="rounded-lg bg-[var(--raise)] px-2.5 py-1.5 text-[11px] leading-[16px] tabular-nums">
      <div className="flex items-baseline gap-2">
        <span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Smart stop</span>
        {r?.ok && <span className="font-semibold text-[var(--warn)]">{r.stop < 1 ? r.stop.toFixed(4) : r.stop.toFixed(2)}</span>}
        {r?.ok && <span className="text-[var(--muted)]" title={`${r.atrs.toFixed(2)} of a normal day's range (ATR)`}>{side === 'long' ? '−' : '+'}{r.pct.toFixed(1)}%</span>}
        <button onClick={() => setSmartPrefs({ on: !prefs.on })} aria-pressed={prefs.on} title="Show or hide the line on the chart" className={`ml-auto text-[10px] ${prefs.on ? 'text-[var(--accent)]' : 'text-[var(--faint)]'} hover:underline`}>{prefs.on ? 'line on' : 'line off'}</button>
      </div>
      <p className="h-[16px] truncate text-[var(--muted)]" title={`${why}. Untested rules.`}>{why}</p>
      <div className="flex h-[24px] items-center gap-1.5">
        {held ? <>
          <span className="min-w-0 truncate text-[var(--muted)]">{r?.ok ? `${usd(Math.abs(held) * r.dist)} from here if it's hit` : ''}</span>
          <button disabled={!r?.ok || live} onClick={() => window.dispatchEvent(new Event('ctt-smart-stop'))}
            title={live ? 'Practice account only for now' : `⇧P: put a stop on all ${Math.abs(held)} shares at this price. It never replaces a tighter stop.`}
            className="ml-auto h-[22px] shrink-0 rounded-md border border-[var(--line2)] px-2 text-[10px] font-semibold text-[var(--warn)] hover:bg-[var(--panel)] disabled:opacity-40">{live ? 'Practice only' : 'Protect ⇧P'}</button>
        </> : <>
          <label className="flex shrink-0 items-center gap-1"><span className="text-[var(--faint)]">Risk $</span>
            <input data-hotkeys="pass" inputMode="numeric" value={prefs.risk ? String(prefs.risk) : ''} placeholder="0"
              onChange={e => setSmartPrefs({ risk: Number(e.target.value.replace(/[^0-9]/g, '').slice(0, 6)) || 0 })}
              className="h-[22px] w-14 rounded-md border border-[var(--line)] bg-[var(--panel)] px-1.5 text-right text-[11px] outline-none focus:border-[var(--accent)]" /></label>
          <span className="min-w-0 truncate text-[var(--muted)]" title={size?.capped ? 'Held down to what your buying power allows' : undefined}>{size && size.qty > 0 && last ? `→ ${size.qty.toLocaleString('en-US')} sh · ${usd(size.qty * last)}${size.capped ? ' max' : ''}` : ''}</span>
          <button disabled={!size?.qty} onClick={() => size && onUse(size.qty)} title="Put this many shares in the ticket and the hotkeys. Nothing is sent."
            className="ml-auto h-[22px] shrink-0 rounded-md border border-[var(--line2)] px-2 text-[10px] font-semibold text-[var(--accent)] hover:bg-[var(--panel)] disabled:opacity-40">Use</button>
        </>}
      </div>
    </div>
  );
}
