/* npx tsx scripts/backtest/orb.ts bars.json — opening-range breakouts on 5-minute bars, 15- and 30-minute ranges.
 * bars.json = [["YYYY-MM-DD HH:MM:SS", o, h, l, c], ...]. Rules fixed before the run (26 Dec 2026): the day's first close outside the
 * range, entered at that close; stop at the range's middle or its far side (checked before the target in every bar); out at the
 * close, or at a target of 0.5 / 1 / 2 ranges past the edge. Before costs. */
import { readFileSync } from 'node:fs';
import { fullSessions } from '../../src/lib/timeMachine';

const rows = JSON.parse(readFileSync(process.argv[2], 'utf8')).map((x: [string, number, number, number, number]) => ({ date: x[0], open: x[1], high: x[2], low: x[3], close: x[4] }));
const days = [...fullSessions(rows, '2099')];
const pct = (a: boolean[]) => Math.round((100 * a.filter(Boolean).length) / Math.max(1, a.length));

console.log(process.argv[2].split('/').pop(), days.length, 'sessions');
for (const n of [3, 6]) {
  type T = { d: string; up: boolean; hit: [boolean, boolean, boolean]; both: boolean; ret: Record<string, number> };
  const out: T[] = [];
  for (const [d, day] of days) {
    const hi = Math.max(...day.slice(0, n).map(b => b[3])), lo = Math.min(...day.slice(0, n).map(b => b[4])), r = hi - lo, mid = (hi + lo) / 2;
    const i = day.findIndex((b, k) => k >= n && (b[5] > hi || b[5] < lo));
    if (i < 0 || i > 74 || !(r > 0)) continue;
    const up = day[i][5] > hi, e = day[i][5], s = up ? 1 : -1, edge = up ? hi : lo;
    const exit = (stop: number, target: number | null) => {
      for (let k = i + 1; k < 78; k++) {
        if (up ? day[k][4] <= stop : day[k][3] >= stop) return s * (stop / e - 1) * 100;
        if (target != null && (up ? day[k][3] >= target : day[k][4] <= target)) return s * (target / e - 1) * 100;
      }
      return s * (day[77][5] / e - 1) * 100;
    };
    /* Which targets it reached before price came back to the middle. */
    const hit: [boolean, boolean, boolean] = [false, false, false];
    for (let k = i + 1; k < 78; k++) {
      if (up ? day[k][4] <= mid : day[k][3] >= mid) break;
      [0.5, 1, 2].forEach((m, j) => { const t = edge + s * m * r; if (up ? day[k][3] >= t : day[k][4] <= t) hit[j] = true; });
    }
    const far = up ? lo : hi;
    out.push({ d, up, hit, both: day.slice(i + 1).some(b => (up ? b[5] < lo : b[5] > hi)), ret: { 'stop mid, hold': exit(mid, null), 'stop far, hold': exit(far, null), 'stop mid, 1x': exit(mid, edge + s * r), 'stop mid, 2x': exit(mid, edge + s * 2 * r) } });
  }
  console.log(`\n${n * 5}-min range: breakout on ${pct(days.map(([d]) => out.some(o => o.d === d)))}% of days, up ${pct(out.map(o => o.up))}%, then broke the other side ${pct(out.map(o => o.both))}% | reached 0.5x ${pct(out.map(o => o.hit[0]))}% 1x ${pct(out.map(o => o.hit[1]))}% 2x ${pct(out.map(o => o.hit[2]))}%`);
  for (const k of Object.keys(out[0].ret)) {
    const cell = (q: T[]) => { const v = q.map(o => o.ret[k]), m = v.reduce((a, x) => a + x, 0) / v.length, sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / v.length); return `${m.toFixed(3)}% (t ${(m / (sd / Math.sqrt(v.length))).toFixed(1)}, win ${pct(v.map(x => x > 0))}%, n${v.length})`; };
    console.log(k.padEnd(15), 'all', cell(out), '| to 2018', cell(out.filter(o => o.d < '2019')), '| 19-22', cell(out.filter(o => o.d >= '2019' && o.d < '2023')), '| 23-26', cell(out.filter(o => o.d >= '2023')), '| 2026', cell(out.filter(o => o.d >= '2026')));
  }
}
