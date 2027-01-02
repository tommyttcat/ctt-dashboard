'use client';

/* components/chart/ReadPlan.tsx — PLAT inside the CTT Read card (owner, 26 Dec 2026): plans this ticker in place, so the day
 * and swing verdicts land on the card without leaving the chart. Tap a verdict to draw its lines; Full plan opens the Desk.
 * An answer stays for 10 minutes with its time, so stepping away and back does not fetch again. Mount with key={sym}. */

import React, { useEffect, useRef, useState } from 'react';
import type { Wall } from '@/lib/planLevels';
import { CALL, chopText, dayLines, fetchPlan, swingLines, type PlanResult } from '@/lib/planResult';
import { setDeskPlan, type DeskPlan } from '@/lib/chart/deskPlan';

const KEEP = 10 * 60_000, kept = new Map<string, { at: number; res: PlanResult }>();
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });

export default function ReadPlan({ sym, fixture, onFull, onShow }: { sym: string; fixture: boolean; onFull: (s: string) => void; onShow: () => void }) {
  const [got, setGot] = useState(() => { const k = kept.get(sym); return k && Date.now() - k.at < KEEP ? k : null; });
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const on = useRef(true);
  useEffect(() => { on.current = true; return () => { on.current = false; }; }, []);
  const run = async () => {
    setBusy(true); setErr('');
    const r = await fetchPlan(sym, fixture);
    if (typeof r !== 'string') kept.set(sym, { at: Date.now(), res: r });
    if (!on.current) return;   // moved to another ticker while it ran
    if (typeof r === 'string') { setErr(r); setGot(null); } else setGot(kept.get(sym)!);
    setBusy(false);
  };
  const res = got?.res;
  const line = (name: string, call: keyof typeof CALL | null, p: DeskPlan | null, why: string, wall?: Wall | null) => (
    <div className="mt-1.5">
      <div className="flex items-baseline gap-2">
        <span className="w-10 shrink-0 text-[var(--muted)]">{name}</span>
        {call ? <span className={`font-semibold ${CALL[call]}`}>{call}</span> : <span className="text-[var(--muted)]">{why}</span>}
        {p && <button onClick={() => { setDeskPlan(sym, p); onShow(); }} title={`Draw the ${name.toLowerCase()} plan on the ${sym} chart`} className="ml-auto shrink-0 text-[var(--accent)] hover:underline">Show on chart</button>}
      </div>
      {p && <p className="pl-12 tabular-nums text-[var(--muted)]">{p.long ? 'Buy' : 'Short'} {p.entry.toFixed(2)} · Stop {p.stop.toFixed(2)} · Target {p.target.toFixed(2)}</p>}
      {p && wall && <p title={wall.names.join(', ')} className="pl-12 tabular-nums text-[var(--warn)]">{p.long ? 'Resistance' : 'Support'} {wall.price.toFixed(2)}, {Math.max(1, Math.round(wall.way * 100))}% of the way</p>}
    </div>
  );
  return (
    <div className="mt-2 border-t border-[var(--line)] pt-2 text-[11px] leading-[1.5]">
      <div className="flex items-center gap-2">
        <button onClick={() => void run()} disabled={busy} title={`Plan a Trade: day and swing verdicts for ${sym}`} aria-label={`Plan a Trade for ${sym}, here`}
          className="h-6 shrink-0 rounded-md border border-[var(--line2)] bg-[var(--panel)] px-2 font-semibold text-[var(--text)] hover:bg-[var(--bg)] disabled:opacity-60">{busy ? 'Working…' : 'PLAT'}</button>
        <span className="min-w-0 truncate text-[var(--muted)]">{got ? `${res!.live ? 'As of' : 'Market closed, run'} ${clock(got.at)} ET` : 'Day and swing plans'}</span>
        {res && <button onClick={() => onFull(sym)} className="ml-auto shrink-0 text-[var(--accent)] hover:underline">Full plan</button>}
      </div>
      {err && <p role="alert" className="mt-1.5 text-[var(--down)]">{err}</p>}
      {res && <>
        {line('Day', res.day?.call ?? null, res.day && dayLines(res.day), res.dayWhy, res.day?.wall)}
        {res.live && res.day && res.chop && chopText(res.chop).warn && <p data-chop title={chopText(res.chop).text} className="pl-12 tabular-nums text-[var(--warn)]">VWAP chop: crossed {res.chop.crosses} times today</p>}
        {line('Swing', res.swing?.call ?? null, res.swing && swingLines(res.swing), res.swingWhy, res.swing?.wall)}
      </>}
    </div>
  );
}
