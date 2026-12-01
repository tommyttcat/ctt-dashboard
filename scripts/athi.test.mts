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

// 5-minute buckets anchored on 9:30; each takes the last sample; 16:00 joins 15:55; pre-market from 7:00 kept, before dropped.
const s = [400, 565, 570, 571, 574, 575, 959, 960].map((m, i) => ({ m, h: i, l: 100 - i, n: 1 }));
const b5 = bucketSamples('2026-12-01', s, 5);
assert.equal(b5.length, 4);
assert.equal(b5[0].t, wallTime('2026-12-01', 565)); assert.equal(b5[0].h, 1);
assert.equal(b5[1].t, wallTime('2026-12-01', 570)); assert.equal(b5[1].h, 4);
assert.equal(b5[2].t, wallTime('2026-12-01', 575));
assert.equal(b5[3].t, wallTime('2026-12-01', 955)); assert.equal(b5[3].h, 7);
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

// Adv Breadth Mom (the owner's "Market Breadth Analyzer"): Net mode, EMA 10 − 21, signal 9, dots at ±50.
import { breadthMomentum, BREADTH_MOM_COLORS } from '../src/lib/breadth/athi';
const flat = breadthMomentum(Array.from({ length: 30 }, () => ({ h: 10, l: 10 })));
assert.ok(flat.val.every(v => Math.abs(v) < 1e-9), 'no spread, no momentum');
const surge = breadthMomentum([...Array.from({ length: 30 }, () => ({ h: 10, l: 10 })), ...Array.from({ length: 10 }, () => ({ h: 400, l: 10 })), ...Array.from({ length: 40 }, () => ({ h: 10, l: 10 }))]);
assert.ok(surge.val[34] > 0 && surge.color[34] === BREADTH_MOM_COLORS.upRising, 'highs surging: dark blue column');
assert.ok(surge.ob.length === 1 && surge.ob[0] > 39, 'red dot once, as it rolls back under +50');
assert.ok(surge.val[79] < 0 && surge.color[79] === BREADTH_MOM_COLORS.dnRising, 'after: below zero, recovering');
// First EMA value is the first raw value (Pine seeding): momentum starts at 0, not blank.
assert.equal(breadthMomentum([{ h: 5, l: 1 }]).val[0], 0);
console.log('breadth momentum ok');
