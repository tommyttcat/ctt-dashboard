// scripts/athi.test.mts — our ATHI / ATLO count, its storage lines, the chart buckets and MKM (lib/breadth/athi).
import assert from 'node:assert/strict';
import { countAt, encodeSample, decodeSample, encodeDaily, decodeDaily, bucketSamples, weeklyOf, mkmSeries, wallTime } from '../src/lib/breadth/athi';

// At the high, at the low, in between, flat range, no trade.
const c = countAt([
  { price: 10, high: 10, low: 9, volume: 5 },
  { price: 9, high: 10, low: 9, volume: 5 },
  { price: 9.5, high: 10, low: 9, volume: 5 },
  { price: 10, high: 10, low: 10, volume: 5 },
  { price: 10, high: 10, low: 9, volume: 0 },
]);
assert.deepEqual(c, { h: 1, l: 1, n: 4 });

assert.deepEqual(decodeSample(encodeSample({ m: 600, h: 12, l: 7, n: 900 })), { m: 600, h: 12, l: 7, n: 900 });
assert.equal(decodeSample('x,1,2'), null);
assert.deepEqual(decodeDaily(encodeDaily({ d: '2026-12-01', h: 40, l: 20 })), { d: '2026-12-01', h: 40, l: 20 });
assert.equal(decodeDaily('2026-12,1,2'), null);

// 5-minute buckets from 9:30; each takes the last sample; 16:00 joins 15:55; pre-open dropped.
const s = [565, 570, 571, 574, 575, 959, 960].map((m, i) => ({ m, h: i, l: 100 - i, n: 1 }));
const b5 = bucketSamples('2026-12-01', s, 5);
assert.equal(b5.length, 3);
assert.equal(b5[0].t, wallTime('2026-12-01', 570)); assert.equal(b5[0].h, 3);
assert.equal(b5[1].t, wallTime('2026-12-01', 575));
assert.equal(b5[2].t, wallTime('2026-12-01', 955)); assert.equal(b5[2].h, 6);
assert.equal(new Date(wallTime('2026-12-01', 570) * 1000).toISOString(), '2026-12-01T09:30:00.000Z', 'chart time reads the ET wall clock');

// Weekly: the week's last day, keyed by Monday.
const w = weeklyOf([{ d: '2026-11-30', h: 1, l: 1 }, { d: '2026-12-04', h: 5, l: 2 }, { d: '2026-12-07', h: 9, l: 9 }]);
assert.equal(w.length, 2); assert.equal(w[0].h, 5);

// MKM: nothing under 22 bars; 0-100; rising breadth reads high.
assert.ok(mkmSeries(Array.from({ length: 21 }, () => ({ h: 1, l: 1 }))).mkm.every(v => v == null));
const up = Array.from({ length: 80 }, (_, i) => ({ h: i < 40 ? 20 : 20 + (i - 40) * 3, l: 20 }));
const m = mkmSeries(up);
assert.equal(m.mkm[20], null); assert.ok(m.mkm[21] != null);
assert.ok(m.mkm.every(v => v == null || (v >= 0 && v <= 100)));
assert.ok((m.mkm[79] as number) > 50, 'highs pulling away from lows: MKM high');
console.log('athi ok');
