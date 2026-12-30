/* npx tsx scripts/backtest/plan-walls.mts SYM bars5.json [every Nth day] — do PLAT plans with a level in the way (lib/planLevels) do
 * worse than plans with a clear path? Each day uses only prices known at the entry. The stop wins when one bar touches both. */
import { readFileSync } from 'node:fs';
import { fullSessions } from '../../src/lib/timeMachine';
import { suggest } from '../../src/lib/tradePlan';
import { swingPlan, HOLD, type DBar } from '../../src/lib/swingPlan';
import { dayLevels, swingLevels, wallFor } from '../../src/lib/planLevels';

type Row = { date: string; open: number; high: number; low: number; close: number };
type T = { w: number | null; hit: number; ret: number; y: string; size: number };   // size: target distance over stop distance
const sym = process.argv[2], raw = JSON.parse(readFileSync(process.argv[3], 'utf8')) as (Row | [string, number, number, number, number])[], step = Number(process.argv[4] ?? 1);
const rows = raw.map((r): Row => (Array.isArray(r) ? { date: r[0], open: r[1], high: r[2], low: r[3], close: r[4] } : r));
const all = [...fullSessions(rows, '2099')];
const D: DBar[] = all.map(([d, b]) => ({ d, o: b[0][2], h: Math.max(...b.map(x => x[3])), l: Math.min(...b.map(x => x[4])), c: b[77][5], v: 1 }));
const day: T[] = [], sw: T[] = [];
for (let i = 252; i < all.length; i += step) {
  const [d, b] = all[i], y = d.slice(0, 4);
  if (D.slice(i - 59, i + 1).some((x, k) => Math.abs(Math.log(x.o / D[i - 60 + k].c)) > 0.5)) continue;   // a split inside the window
  for (const st of [6, 30]) {
    const e = b[st - 1][5], s = suggest({ sessions: new Map(all.slice(i - 60, i)), price: e, open: b[0][2], startBar: st, endBar: 78 });
    if (!s) continue;
    const seen = b.slice(0, st), days = [...D.slice(i - 252, i), { d, o: b[0][2], h: Math.max(...seen.map(x => x[3])), l: Math.min(...seen.map(x => x[4])), c: e, v: 1 }];
    const now = Date.parse(`${d}T09:30:00-05:00`) + st * 300_000 + 1000;
    const w = wallFor(dayLevels([...all.slice(i - 60, i).flatMap(x => x[1]), ...seen], days, d, now), s.entry, s.target);
    let hit = 0, ret = (s.long ? 1 : -1) * (b[77][5] / e - 1);
    for (let k = st; k < 78; k++) {
      if (s.long ? b[k][4] <= s.stop : b[k][3] >= s.stop) { hit = -1; ret = -Math.abs(s.stop / e - 1); break; }
      if (s.long ? b[k][3] >= s.target : b[k][4] <= s.target) { hit = 1; ret = Math.abs(s.target / e - 1); break; }
    }
    day.push({ w: w?.way ?? null, hit, ret: ret * 100, y, size: Math.abs(s.target - e) / Math.abs(s.stop - e) });
  }
  if (i + HOLD < all.length) {
    const days = D.slice(Math.max(0, i - 500), i + 1), p = swingPlan(days, D[i].c);
    if (!p?.ok) continue;
    const w = wallFor(swingLevels(days, Date.parse(`${d}T17:30:00-05:00`)), p.entry, p.target);
    let hit = 0, ret = D[i + HOLD].c / p.entry - 1;
    for (let j = i + 1; j <= i + HOLD; j++) {
      if (D[j].l <= p.stop) { hit = -1; ret = p.stop / p.entry - 1; break; }
      if (D[j].h >= p.target) { hit = 1; ret = p.target / p.entry - 1; break; }
    }
    sw.push({ w: w?.way ?? null, hit, ret: ret * 100, y, size: (p.target - p.entry) / (p.entry - p.stop) });
  }
}
const pc = (a: T[], q: (x: T) => boolean) => ((100 * a.filter(q).length) / a.length).toFixed(0);
const f = (a: T[]) => (a.length ? `n ${a.length}, target ${pc(a, x => x.hit > 0)}%, stop ${pc(a, x => x.hit < 0)}%, avg ${(a.reduce((x, r) => x + r.ret, 0) / a.length).toFixed(2)}%` : 'none');
const clear = (x: T) => x.w == null, near = (x: T) => x.w != null && x.w < 0.5, far = (x: T) => x.w != null && x.w >= 0.5;
for (const [k, a] of [['DAY', day], ['SWING', sw]] as const) {
  if (!a.length) continue;
  const mid = a[Math.floor(a.length / 2)].y;
  for (const [n, q] of [['all', a], [`before ${mid}`, a.filter(x => x.y < mid)], [`${mid} on`, a.filter(x => x.y >= mid)]] as const) console.log(`${sym} ${k} ${n} | clear: ${f(q.filter(clear))} | level in 1st half: ${f(q.filter(near))} | 2nd half: ${f(q.filter(far))}`);
  const cut = a.map(x => x.size).sort((x, z) => x - z), lo = cut[Math.floor(cut.length / 3)], hi = cut[Math.floor((2 * cut.length) / 3)];
  for (const [n, q] of [['near targets', a.filter(x => x.size <= lo)], ['middle', a.filter(x => x.size > lo && x.size <= hi)], ['far targets', a.filter(x => x.size > hi)]] as const) console.log(`${sym} ${k} ${n} | clear: ${f(q.filter(clear))} | level: ${f(q.filter(x => x.w != null))}`);
}
