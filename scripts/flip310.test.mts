/* npx tsx scripts/flip310.test.mts — the flip prices against the real 3/10 study. */
import assert from 'node:assert/strict';
import { flip310 } from '../src/lib/chart/flip310.ts';
import { studyById } from '../src/lib/chart/studies.ts';

const study = studyById('ctt-310')!;
const hist = (cs: number[]) => { const o = study.compute(cs.map((c, i) => ({ t: i * 60000, o: c, h: c, l: c, c, v: 1 })), {}); return { v: o.series.hist, col: o.colors!.hist! }; };
const COL = { green: '34,197,94', blue: '41,98,255', yellow: '234,179,8', red: '239,68,68' };
let x = 100, seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
const seen = new Set<string>();
for (let k = 0; k < 400; k++) {
  const cs = Array.from({ length: 40 }, () => (x = Math.max(20, x + rnd())));
  const f = flip310(cs)!, base = cs.slice(0, -1), i = cs.length - 1, e = 0.001;
  const up = hist([...base, f.turn + e]), dn = hist([...base, f.turn - e]);
  assert.ok(up.v[i]! > up.v[i - 1]! && dn.v[i]! < dn.v[i - 1]!);                       // the bars turn exactly at that close
  if (Math.abs(up.v[i - 1]!) > 0.01) assert.ok((f.dir === 'up' ? up : dn).col[i]!.includes(COL[f.to]), f.to);   // into the colour it names
  assert.ok(hist([...base, f.zero + e]).v[i]! > 0 && hist([...base, f.zero - e]).v[i]! < 0);
  assert.equal(f.dir === 'up', hist(cs).v[i - 1]! <= hist(cs).v[i - 2]!);
  assert.equal(f.turned, f.dir === 'up' ? cs[i] > f.turn : cs[i] <= f.turn);
  seen.add(f.to);
}
assert.equal(seen.size, 4);
assert.equal(flip310([1, 2, 3]), null);
assert.equal(flip310(Array(30).fill(5), 10, 3), null);
console.log('flip310 ok');
