'use client';

/* components/chart/ControlTag.tsx — "Buyers 57%" at the lower right of a minute chart (owner, 23 Dec 2026: "lower right"): the share of dollars
 * bought in this stock over about the last 10 minutes, today's until that is ready. The bars are on the Control tab. */
import React, { useEffect, useState } from 'react';
import { control, recent, type Control } from '@/lib/chart/control';
import { subscribeControl, type ControlState } from '@/lib/chart/controlFeed';
import { CONTROL_INK, CONTROL_NAME, CONTROL_SAMPLE } from './ControlRead';

const say = (name: string, c: Control | null) => (c ? `\n${name}: ${CONTROL_NAME[c.side]}, ${Math.round(c.share * 100)}% bought` : '');

export default function ControlTag({ sym, fixture }: { sym: string; fixture: boolean }) {
  const [got, setGot] = useState<{ sym: string; s: ControlState } | null>(null);
  useEffect(() => { if (!fixture) return subscribeControl(sym, s => setGot({ sym, s })); }, [sym, fixture]);
  const s = fixture ? CONTROL_SAMPLE : got?.sym === sym ? got.s : null, d = s?.list[s.list.length - 1];
  if (!s || !d || !s.today || s.stale) return null;
  const now = recent(s.list), day = control(d.in, d.out), c = now ?? day;
  if (!c) return null;
  const hue = CONTROL_INK[c.side];
  return (
    <span className="pointer-events-auto whitespace-nowrap rounded px-1 font-medium"
      title={`Dollars bought against dollars sold in ${sym}.${say(now ? `Last ${now.min} min` : '', now)}${say('Today', day)}${say('Big orders', control(d.bigIn, d.bigOut))}\nNot tested as a signal.`}
      style={{ color: `color-mix(in srgb, ${hue} 80%, var(--bg))`, background: `color-mix(in srgb, ${hue} 6%, var(--bg))`, border: `1px solid color-mix(in srgb, ${hue} 20%, var(--bg))` }}>
      {CONTROL_NAME[c.side]} {Math.round(c.share * 100)}%{now ? '' : ' today'}
    </span>
  );
}
