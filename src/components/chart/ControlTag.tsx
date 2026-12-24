'use client';

/* components/chart/ControlTag.tsx — "Buyers", "Sellers" or "Even" at the lower right of a minute chart, only the word (owner, 24 Dec 2026:
 * "just say that"). Four checks voting (lib/chart/control judge); which ones: hover, and the Control tab. */
import React, { useEffect, useMemo, useState } from 'react';
import type { Bar } from '@/lib/chart/indicators';
import { control, priceRead, recent, why, type Control } from '@/lib/chart/control';
import { controlPrice, subscribeControl, type ControlState } from '@/lib/chart/controlFeed';
import { CONTROL_INK, CONTROL_NAME, CONTROL_SAMPLE, CONTROL_SAYS, checksOf } from './ControlRead';

const say = (name: string, c: Control | null) => (c ? `\n${name}: ${Math.round(c.share * 100)}% bought` : '');

export default function ControlTag({ sym, fixture, m1, view, tfMin }: { sym: string; fixture: boolean; m1: Bar[]; view: Bar[]; tfMin: number }) {
  const [got, setGot] = useState<{ sym: string; s: ControlState } | null>(null);
  useEffect(() => { if (!fixture) return subscribeControl(sym, s => setGot({ sym, s })); }, [sym, fixture]);
  // The 1-minute bars refresh on the selected chart only; elsewhere the chart's own bars are the newer ones.
  const px = useMemo(() => { const a = priceRead(m1, 1), b = tfMin <= 15 ? priceRead(view, tfMin) : null; return a && (!b || a.at >= b.at - tfMin * 60_000) ? a : b; }, [m1, view, tfMin]);
  useEffect(() => { if (!fixture) controlPrice(sym, px); }, [sym, px, fixture]);
  const s = fixture ? CONTROL_SAMPLE : got?.sym === sym ? got.s : null, d = s?.list[s.list.length - 1], v = s?.verdict;
  if (!s || !d || !v || !s.today || s.stale) return null;
  const now = recent(s.list), hue = CONTROL_INK[v.side];
  return (
    <span className="pointer-events-auto whitespace-nowrap rounded px-1 font-medium"
      title={`${sym}: ${CONTROL_SAYS[v.side]}\n${why(v)}\n${checksOf(v).map(c => `${c.way > 0 ? '▲' : c.way < 0 ? '▼' : '–'} ${c.text}`).join('\n')}${say(now ? `Last ${now.min} min` : 'Last 10 min', now)}${say('Today', control(d.in, d.out))}\nShows who is pushing, not where price goes next.`}
      style={{ color: `color-mix(in srgb, ${hue} 80%, var(--bg))`, background: `color-mix(in srgb, ${hue} 6%, var(--bg))`, border: `1px solid color-mix(in srgb, ${hue} 20%, var(--bg))` }}>
      {CONTROL_NAME[v.side]}
    </span>
  );
}
