import assert from 'node:assert/strict';
import { valueArea, STUDIES } from '../src/lib/chart/studies.ts';
const rows = [5, 10, 40, 100, 30, 10, 5].map((vol, k) => ({ lo: k, hi: k + 1, vol }));   // total 200, 70% = 140
assert.deepEqual(valueArea(rows, 3), { vah: 4, val: 2 });   // 100 + 40 (bigger neighbour) = 140 ≥ 140 → rows 2–3
assert.equal(valueArea([], 0), null);
console.log('valueArea ok', typeof STUDIES);
const vp = STUDIES.find(s => s.id === 'vp')!;
const bars = [{ t: 1, o: 10, h: 11, l: 10, c: 11, v: 1000 }, { t: 2, o: 11, h: 11.2, l: 10.8, c: 10.9, v: 5000 }, { t: 3, o: 10.9, h: 12, l: 10.9, c: 12, v: 500 }];
const out = vp.compute(bars as never, { range: 'Today', bins: 20, va: true });
assert.ok(out.poc! > 10.8 && out.poc! < 11.2, String(out.poc));
assert.ok(out.val! <= out.poc! && out.vah! >= out.poc!);
console.log('vp ok', out.poc?.toFixed(2), out.val?.toFixed(2), out.vah?.toFixed(2));
