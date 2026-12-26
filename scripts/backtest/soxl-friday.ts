// scripts/backtest/soxl-friday.ts — "on Fridays, follow the first 30 minutes", on SOXL and SOXS themselves.
//
// Run from trade-dash:  npx tsx scripts/backtest/soxl-friday.ts <SOXL_5.json> <SOXS_5.json>
//
// RULES — fixed 26 Dec 2026 BEFORE running. The idea came from SOXX (12 Dec), one of about 75 slices; SOXL was not looked at.
//   At 10:00 ET: SOXL up from its open -> buy SOXL; down -> buy SOXS. Sell at the last regular 5-minute close. 0.10% costs.
//   Both funds need the full first half hour. Luck check: shuffle the weekday labels 5,000 times within each year and
//   count how often the BEST of five weekdays averages as much as Friday (Friday was picked out of five).
//   PASS: average above zero after costs in 2012-17, 2018-22 AND 2023-26, median above zero, and luck 5% or less.

import { readFileSync } from 'node:fs';

type B = [string, number, number, number, number];
const load = (p: string) => { const m = new Map<string, B[]>(); for (const b of JSON.parse(readFileSync(p, 'utf8')) as B[]) { const t = b[0].slice(11, 16); if (t >= '09:30' && t < '16:00') { const d = b[0].slice(0, 10); (m.get(d) ?? m.set(d, []).get(d)!).push(b); } } return m; };
const L = load(process.argv[2]), X = load(process.argv[3]);
const day = (a?: B[]) => { if (!a || a.length < 40) return null; a.sort((x, y) => x[0].localeCompare(y[0])); return a[5]?.[0].slice(11, 16) === '09:55' && a[0][0].slice(11, 16) === '09:30' ? { o: a[0][1], ten: a[5][4], c: a[a.length - 1][4] } : null; };
const T: { d: string; w: number; r: number }[] = [];
for (const d of [...L.keys()].sort()) {
  const l = day(L.get(d)), x = day(X.get(d)); if (!l || !x || l.ten === l.o) continue;
  const b = l.ten > l.o ? l : x, r = (b.c / b.ten - 1) * 100 - 0.1; if (Math.abs(r) < 60) T.push({ d, w: new Date(d + 'T12:00:00Z').getUTCDay(), r });
}
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length, med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;
console.log(`${T.length} days ${T[0].d} to ${T[T.length - 1].d}`);
const say = (n: string, a: number[]) => `${n} ${f(mean(a))} median ${f(med(a))} win ${Math.round(100 * a.filter(x => x > 0).length / a.length)}% n ${a.length}`;
for (const [w, n] of [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri']] as const) {
  const a = T.filter(x => x.w === w);
  console.log(say(n, a.map(x => x.r)), '|', [['2012', '2018'], ['2018', '2023'], ['2023', '2027'], ['2026', '2027']].map(([p, q]) => { const z = a.filter(x => x.d >= p && x.d < q).map(x => x.r); return `${p}-: ${f(mean(z))}`; }).join('  '));
}
const fri = mean(T.filter(x => x.w === 5).map(x => x.r)); let hit = 0; const K = 5000;
const yrs = [...new Set(T.map(x => x.d.slice(0, 4)))].map(y => T.filter(x => x.d.startsWith(y))).map(a => ({ r: a.map(x => x.r), w: a.map(x => x.w) }));
for (let k = 0; k < K; k++) { const s = [0, 0, 0, 0, 0, 0], n = [0, 0, 0, 0, 0, 0]; for (const y of yrs) { const w = y.w; for (let i = w.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const z = w[i]; w[i] = w[j]; w[j] = z; } y.r.forEach((r, i) => { s[w[i]] += r; n[w[i]]++; }); } if (Math.max(...[1, 2, 3, 4, 5].map(w => s[w] / n[w])) >= fri) hit++; }
console.log(`luck: best of five shuffled weekdays does as well ${(100 * hit / K).toFixed(1)}% of the time`);
