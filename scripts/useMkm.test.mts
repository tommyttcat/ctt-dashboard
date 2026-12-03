// scripts/useMkm.test.mts — MKM on the QQQ chart from our own ATHI / ATLO counts (components/chart/useMkm mkmOf).
import assert from 'node:assert/strict';
import { mkmOf } from '../src/components/chart/useMkm';

const day = (f: (m: number) => [number, number]) => Array.from({ length: 391 }, (_, i) => { const m = 570 + i, [h, l] = f(m); return { m, h, l, n: 9000 }; });
const up = { '2026-12-02': day(() => [200, 200]), '2026-12-03': day(m => (m < 900 ? [200, 200] : [200 + 5 * (m - 900), Math.max(5, 200 - 3 * (m - 900))])) };
const dn = { '2026-12-02': day(() => [200, 200]), '2026-12-03': day(m => (m < 900 ? [200, 200] : [Math.max(5, 200 - 3 * (m - 900)), 200 + 5 * (m - 900)])) };
for (const min of [3, 5, 15]) {
  const a = mkmOf(up, min)!, b = mkmOf(dn, min)!;
  assert.ok(a && a.bar === min && a.mkm! >= 0 && a.mkm! <= 100, `${min}`); assert.ok(a.mkm! > b.mkm!, 'more new highs read higher');
  assert.ok(['green', 'amber', 'red', 'slate'].includes(a.mkmTone!), String(a.mkmTone));
}
assert.equal(mkmOf(up, 65)!.bar, 15); assert.equal(mkmOf(up, 0)!.bar, 15, 'daily reads 15-minute bars');
assert.equal(mkmOf({}, 5), null); assert.equal(mkmOf({ '2026-12-03': day(() => [1, 1]).slice(0, 20) }, 5), null, 'too few bars');
console.log('useMkm: ok');
