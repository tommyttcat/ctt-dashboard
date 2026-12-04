/* lib/chart/gaps.ts — price gaps on daily and weekly charts, lightly shaded (owner, 4 Dec 2026: "lightly shade gaps on larger
 * timeframes").
 *
 * A gap up: a bar's low is above the previous bar's high; the empty space between them is the gap. A gap down is the mirror.
 * Each gap runs right until a later bar trades all the way back through it (filled), or to the last bar if it is still open.
 * Gaps smaller than 0.1% of price are skipped: on daily bars they are mostly noise and would cover the chart in slivers. */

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
