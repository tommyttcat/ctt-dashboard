'use client';

/* components/chart/EarningsPane.tsx — big earnings reports today and tomorrow, the third box in the chart's top row
 * (owner, 2 Dec 2026: moved from the right panel's Today card). Same feed (lib/cardsBus 'keyEvents'). Once a company has
 * reported its EPS, green = beat, red = missed, amber = in line. */

import React, { useEffect, useState } from 'react';
import { subscribeData } from '@/lib/cardsBus';
import { etDayKey, type EarningsEvent } from '@/lib/summary/insights';
import { FIXTURE, earningsResult, type KeyEvents } from './TodayEvents';
import SidePane from './SidePane';

export default function EarningsPane({ current, onPick, fixture }: { current: string; onPick: (s: string) => void; fixture: boolean }) {
  const [live, setLive] = useState<KeyEvents | null>(null);
  useEffect(() => (fixture ? undefined : subscribeData<KeyEvents>('keyEvents', setLive)), [fixture]);
  const ev = fixture ? FIXTURE : live;
  const today = etDayKey(0), tomorrow = etDayKey(1), in3 = etDayKey(3);
  const day = (e: EarningsEvent) => String(e.date).slice(0, 10);
  const big = (ev?.earnings ?? []).filter(e => (e.importance ?? 0) >= 7);
  const mine = (ev?.earnings ?? []).find(e => e.symbol === current && day(e) >= today && day(e) <= in3);
  const groups: [string, EarningsEvent[]][] = [['Today', big.filter(e => day(e) === today)], ['Tomorrow', big.filter(e => day(e) === tomorrow)]];

  const chip = (e: EarningsEvent) => {
    const r = earningsResult(e);
    const tone = r === 'beat' ? 'var(--up)' : r === 'miss' ? 'var(--down)' : r === 'inline' ? 'var(--warn)' : null;
    const tip = `${e.name}${r ? ` · EPS ${e.epsActual} vs ${e.epsEstimated} expected${e.epsSurprisePct != null ? ` (${e.epsSurprisePct >= 0 ? '+' : ''}${e.epsSurprisePct.toFixed(1)}%)` : ''} · ${r === 'beat' ? 'beat' : r === 'miss' ? 'missed' : 'in line'}` : ' · not reported yet'}`;
    return (
      <button key={e.symbol + e.date} onClick={() => onPick(e.symbol)} title={tip}
        style={tone && e.symbol !== current ? { color: tone, background: `color-mix(in srgb, ${tone} 13%, transparent)` } : undefined}
        className={`h-[22px] rounded-md px-1.5 font-medium tabular-nums ${e.symbol === current ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] hover:brightness-125'}`}>{e.symbol}</button>
    );
  };
  return (
    <SidePane id="ctt_chart_earn_w" width={0.16} title="Earnings">
      {mine && <p className="mx-2.5 mb-1 rounded-md bg-[color-mix(in_srgb,var(--warn)_14%,transparent)] px-2 py-1 text-[var(--warn)]"><b>{current}</b> reports {day(mine) === today ? 'today' : day(mine) === tomorrow ? 'tomorrow' : `on ${day(mine).slice(5)}`}.</p>}
      {!ev ? <p className="px-2.5 py-2 text-[var(--muted)]">Loading…</p> : groups.map(([name, list]) => (
        <div key={name} className="px-2.5 pb-1.5">
          <div className="pt-1 pb-1 text-[var(--faint)]">{name}</div>
          {list.length ? <div className="flex flex-wrap gap-1">{list.map(chip)}</div> : <p className="text-[var(--muted)]">No big reports.</p>}
        </div>
      ))}
    </SidePane>
  );
}
