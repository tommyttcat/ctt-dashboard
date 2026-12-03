// scripts/countdown.test.mts — time left in the forming candle (lib/chart/resample).
import assert from 'node:assert/strict';
import { bucketEnd, bucketStart, clockText, secondsLeft } from '../src/lib/chart/resample';

for (const n of [3, 5, 15, 45, 65]) for (let m = 240; m < 1200; m++) {
  const s = bucketStart(m, n), e = bucketEnd(m, n);
  assert.ok(s <= m && m < e && e - s <= n, `${n} ${m} ${s} ${e}`);
  assert.equal(bucketEnd(s, n), e); if (e < 1200 && e !== 570 && e !== 960) assert.equal(bucketStart(e, n), e, `${n} ${m}`);
}
const at = (hm: string, d = '2026-12-03') => Date.parse(`${d}T${hm}-05:00`), us = { crypto: false, ext: true, trading: true };
assert.equal(secondsLeft(at('10:46:30'), 3, us), 90);
assert.equal(secondsLeft(at('15:59:59'), 65, us), 1, 'the last 65-minute bar is cut at the close');
assert.equal(secondsLeft(at('09:29:10'), 5, us), 50);
assert.equal(secondsLeft(at('10:00:00'), 0, us), 6 * 3600);
assert.equal(secondsLeft(at('17:00:00'), 0, us), null, 'daily: regular hours only');
assert.equal(secondsLeft(at('17:00:00'), 5, { ...us, ext: false }), null);
assert.equal(secondsLeft(at('21:00:00'), 5, us), null); assert.equal(secondsLeft(at('10:00:00'), 5, { ...us, trading: false }), null);
assert.equal(secondsLeft(at('12:58:00', '2026-11-27'), 15, { ...us, close: 780 }), 120, 'early close');
assert.equal(secondsLeft(Date.UTC(2026, 11, 5, 3, 4, 30), 5, { crypto: true, ext: true, trading: false }), 30);
assert.equal(clockText(59), '00:59'); assert.equal(clockText(3725), '1:02:05');
console.log('countdown: ok');
