/* lib/chart/gaps.ts — price gaps on daily and weekly charts, lightly shaded (owner, 4 Dec 2026: "lightly shade gaps on larger
 * timeframes").
 *
 * A gap up: a bar's low is above the previous bar's high; the empty space between them is the gap. A gap down is the mirror.
 * Each gap runs right until a later bar trades all the way back through it (filled), or to the last bar if it is still open.
 * Gaps smaller than 0.1% of price are skipped: on daily bars they are mostly noise and would cover the chart in slivers. */

import { inRth } from '../marketCalendar';

export type GapBar = { t: number; h: number; l: number };
export type Gap = { from: number; to: number; hi: number; lo: number; up: boolean; open: boolean };

export function findGaps(bars: GapBar[], minPct = 0.1): Gap[] {
  const out: Gap[] = [];
  for (let i = 1; i < bars.length; i++) {
    const a = bars[i - 1], b = bars[i];
    const up = b.l > a.h, down = b.h < a.l;
    if (!up && !down) continue;
    const lo = up ? a.h : b.h, hi = up ? b.l : a.l;
    if ((hi - lo) / lo * 100 < minPct) continue;
    let j = i + 1;
    while (j < bars.length && (up ? bars[j].l > lo : bars[j].h < hi)) j++;
    const open = j >= bars.length;
    out.push({ from: a.t, to: bars[open ? bars.length - 1 : j].t, hi, lo, up, open });
  }
  return out;
}

/* Daily gaps drawn on an intraday chart (owner, 4 Dec 2026: "the gaps should be from higher time frames but show on lower
 * timeframes"). The gap comes from the daily bars (a day's low above the day before's high, or its high below that low);
 * on the intraday chart the box starts at the last bar before the gap day and runs to the first regular-hours bar that
 * trades back through the whole gap, or to the last bar if it is still open. A gap filled before the chart's first bar is
 * left out. Indexes are into `bars` (the intraday bars as shown). `dateOf` gives a bar's New York date and minutes. */
export type IntradayGap = { from: number; to: number; hi: number; lo: number; up: boolean; open: boolean };

export function dailyGapsOn(bars: GapBar[], daily: GapBar[], dateOf: (t: number) => { date: string; mins: number }, minPct = 0.1): IntradayGap[] {
  if (!bars.length || daily.length < 2) return [];
  const days = bars.map(b => dateOf(b.t));
  const firstDate = days[0].date, lastDate = days[days.length - 1].date;
  const out: IntradayGap[] = [];
  for (const g of findGaps(daily, minPct)) {
    const gapDate = dateOf(daily[daily.findIndex(d => d.t === g.from) + 1].t).date;
    if (gapDate > lastDate) continue;
    // Filled on a day before the chart begins: nothing to draw.
    if (!g.open && dateOf(g.to).date < firstDate) continue;
    let start = days.findIndex(d => d.date >= gapDate);
    if (start < 0) continue;
    const from = Math.max(0, start - 1);
    let to = -1;
    for (let k = start; k < bars.length; k++) {
      if (!inRth(days[k].date, days[k].mins)) continue;   // pre- and post-market don't fill a daily gap
      if (g.up ? bars[k].l <= g.lo : bars[k].h >= g.hi) { to = k; break; }
    }
    out.push({ from, to: to < 0 ? bars.length - 1 : to, hi: g.hi, lo: g.lo, up: g.up, open: to < 0 });
  }
  return out;
}
