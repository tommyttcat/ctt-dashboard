'use client';
/* The 3/10's flip prices, top right of its own pane (owner, 22 Dec 2026). "↑ 38.12": a close above it turns the bars, in the colour
 * they turn to; "0 at 38.40": where the 3/10 crosses zero. Read from the chart's own live bars twice a second: no requests. */
import { useEffect, useState, type RefObject } from 'react';
import type { IChartApi, ISeriesApi, SeriesType } from 'lightweight-charts';
import { flip310, type Flip } from '@/lib/chart/flip310';

const HUE = { green: 'var(--up)', red: 'var(--down)', yellow: 'var(--warn)', blue: '#5b8cff' } as const;

export function Flip310Tag({ chart, bars, series, uid, short, long, width, phone }: {
  chart: RefObject<IChartApi | null>; bars: RefObject<{ c: number }[]>; series: RefObject<Map<ISeriesApi<SeriesType>, string>>;
  uid: string; short: number; long: number; width: number; phone: boolean;
}) {
  const [at, setAt] = useState<{ f: Flip; top: number; dp: number } | null>(null);
  useEffect(() => {
    const read = () => {
      let next: { f: Flip; top: number; dp: number } | null = null;
      try {
        const cs = bars.current.slice(-(long + 4)).map(b => b.c), f = flip310(cs, short, long);
        const s = [...series.current].find(([, u]) => u === uid)?.[0], ps = chart.current?.panes() ?? [];
        const pi = s ? s.getPane().paneIndex() : -1;
        if (f && pi > 0 && ps[pi]?.getHeight() >= 18) next = { f, top: ps.slice(0, pi).reduce((a, p) => a + p.getHeight() + 1, 0), dp: cs[cs.length - 1] < 1 ? 4 : 2 };
      } catch { /* the chart is being rebuilt: the next read has it */ }
      setAt(prev => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    };
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, [chart, bars, series, uid, short, long]);
  if (!at) return null;
  const { f, top, dp } = at, up = f.dir === 'up', turn = f.turn.toFixed(dp), zero = f.zero.toFixed(dp);
  return (
    <div className={`absolute z-10 flex justify-end pointer-events-none select-none leading-[1.6] tabular-nums ${phone ? 'pr-2 text-[9px]' : 'pr-3 text-[10px]'}`} style={{ left: 0, width, top: top + 1 }}>
      <span className="pointer-events-auto whitespace-nowrap rounded px-1" style={{ background: 'color-mix(in srgb, var(--bg) 75%, transparent)' }}
        title={`This candle closing ${up ? 'above' : 'below'} ${turn} turns the bars ${f.to}${f.turned ? ' (it is there now)' : ''}. ${zero} is where the 3/10 crosses zero. Math on the closes, not a forecast.`}>
        <span className={f.turned ? 'font-semibold' : ''} style={{ color: HUE[f.to] }}>{up ? '↑' : '↓'} {turn}{f.turned ? ' ✓' : ''}</span>
        <span className="text-[var(--muted)]"> · 0 at {zero}</span>
      </span>
    </div>
  );
}
