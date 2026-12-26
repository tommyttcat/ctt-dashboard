/* npx tsx scripts/backtest/desk-suggest.ts bars.json [startBar] — what lib/tradePlan's suggestion would have done, day by day,
 * each day using only the 60 full sessions before it. bars.json = [["YYYY-MM-DD HH:MM:SS", o, h, l, c], ...]. */
import { readFileSync } from 'node:fs';
import { fullSessions, type Bar5 } from '../../src/lib/timeMachine';
import { suggest } from '../../src/lib/tradePlan';

type R = { d: string; ret: number; hit: number; agree: number; long: boolean; dir: boolean; flip: number };
const rows = JSON.parse(readFileSync(process.argv[2], 'utf8')).map((x: [string, number, number, number, number]) => ({ date: x[0], open: x[1], high: x[2], low: x[3], close: x[4] }));
const all = [...fullSessions(rows, '2099')];
const start = Number(process.argv[3] ?? 6);
const out: R[] = [];

/* The stop is checked first in every bar. Returns [return, 1 stop / 2 target / 0 closed at the bell]. */
function run(day: Bar5[], long: boolean, e: number, st: number, t: number): [number, number] {
  const sign = long ? 1 : -1;
  for (let b = start; b < 78; b++) {
    if (long ? day[b][4] <= st : day[b][3] >= st) return [sign * (st / e - 1), 1];
    if (long ? day[b][3] >= t : day[b][4] <= t) return [sign * (t / e - 1), 2];
  }
  return [sign * (day[77][5] / e - 1), 0];
}

for (let i = 60; i < all.length; i++) {
  const [d, day] = all[i];
  const e = day[start - 1][5];
  if (Math.abs(Math.log(day[0][2] / all[i - 1][1][77][5])) > 0.6) continue;   // a split between the two days
  const s = suggest({ sessions: new Map(all.slice(i - 60, i)), price: e, open: day[0][2], startBar: start, endBar: 78 });
  if (!s) continue;
  const [ret, hit] = run(day, s.long, s.entry, s.stop, s.target);
  const [flip] = run(day, !s.long, s.entry, 2 * s.entry - s.stop, 2 * s.entry - s.target);
  out.push({ d, ret: ret * 100, hit, agree: s.agree, long: s.long, dir: (day[77][5] > e) === s.long, flip: flip * 100 });
}

function line(name: string, q: R[]) {
  if (!q.length) return;
  const mean = q.reduce((a, r) => a + r.ret, 0) / q.length;
  const sd = Math.sqrt(q.reduce((a, r) => a + (r.ret - mean) ** 2, 0) / q.length);
  const share = (f: (r: R) => boolean) => Math.round((100 * q.filter(f).length) / q.length);
  console.log(`${name.padEnd(9)} n${q.length} avg ${mean.toFixed(3)}% t ${(mean / (sd / Math.sqrt(q.length))).toFixed(1)} | wins ${share(r => r.ret > 0)}% | target ${share(r => r.hit === 2)} stop ${share(r => r.hit === 1)} neither ${share(r => r.hit === 0)} | side right ${share(r => r.dir)}% | opposite side avg ${(q.reduce((a, r) => a + r.flip, 0) / q.length).toFixed(3)}%`);
}
console.log(process.argv[2].split('/').pop(), 'from bar', start, all.length, 'sessions');
line('all', out);
for (const [n, a, b] of [['2012-18', '2012', '2019'], ['2019-22', '2019', '2023'], ['2023-26', '2023', '2027'], ['2026', '2026', '2027']]) line(n, out.filter(r => r.d >= a && r.d < b));
line('3 of 3', out.filter(r => r.agree === 3));
for (const [n, a, b] of [['3/3 12-18', '2012', '2019'], ['3/3 19-22', '2019', '2023'], ['3/3 23-26', '2023', '2027'], ['3/3 2026', '2026', '2027']]) line(n, out.filter(r => r.agree === 3 && r.d >= a && r.d < b));
line('2 of 3', out.filter(r => r.agree === 2));
line('long', out.filter(r => r.long));
line('short', out.filter(r => !r.long));
