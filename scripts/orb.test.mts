// scripts/orb.test.mts — ORB & Targets (lib/chart/orb). npx tsx scripts/orb.test.mts
import assert from 'node:assert/strict';
import { orbDays } from '../src/lib/chart/orb';

const T0 = Date.parse('2026-12-22T14:30:00Z');   // Tuesday 9:30 ET
/* Six 5-minute bars make a 10-12 range (middle 11), then one bar per [high, low, close]. */
const day = (after: [number, number, number][], from = 0) => [
  ...Array.from({ length: 6 }, () => [12, 10, 11] as [number, number, number]), ...after,
].map(([h, l, c], i) => ({ t: T0 + i * 300_000, o: 11, h, l, c, v: 1 })).slice(from);

let d = orbDays(day([[12.5, 11, 11.9]]), 5);
assert.deepEqual([d[0].hi, d[0].lo, d[0].mid, d[0].breaks.length], [12, 10, 11, 0], 'a wick outside is not a break');
assert.equal(orbDays(day([]), 5).length, 0, 'nothing before 10:00');
assert.equal(orbDays(day([[13, 11, 12.5]], 1), 5).length, 0, 'no range when the chart starts after 9:30');
assert.equal(orbDays(day([[13, 11, 12.5]]), 45).length, 0, '45m cannot hold a 30-minute range');

/* Break up at 12.5; targets 13, 14, 15; a wick to 14.2 takes two; a close at 10.9 ends it; 9.5 breaks down. */
d = orbDays(day([[12.6, 11.5, 12.5], [14.2, 12.4, 13], [13, 10.8, 10.9], [11, 9.4, 9.5]]), 5);
const [a, b] = d[0].breaks;
assert.deepEqual([a.up, a.t, a.end], [true, T0 + 6 * 300_000, T0 + 8 * 300_000]);
assert.deepEqual(a.targets.map(x => [x.price, x.hit != null]), [[13, true], [14, true], [15, false]]);
assert.deepEqual([b.up, b.targets[0].price, b.end], [false, 9, null]);
assert.match(a.tip, /Targets reached: 2 · then closed back/);

/* The breaking bar's own wick is not a target, and targets it closed past are skipped. */
assert.deepEqual(orbDays(day([[14.5, 11, 13.2]]), 5)[0].breaks[0].targets.map(x => [x.n, x.price, x.hit]), [[2, 14, null]]);

/* A forming bar decides nothing, but can reach a target. */
assert.equal(orbDays(day([[13, 11, 12.5]]), 5, true)[0].breaks.length, 0);
assert.equal(orbDays(day([[12.6, 11, 12.5], [13.1, 10, 10.5]]), 5, true)[0].breaks[0].targets[0].hit != null, true);
assert.equal(orbDays(day([[12.6, 11, 12.5], [13.1, 10, 10.5]]), 5, true)[0].breaks[0].end, null);
console.log('orb: all pass');
