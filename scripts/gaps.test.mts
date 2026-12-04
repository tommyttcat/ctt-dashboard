/* scripts/gaps.test.mts — lib/chart/gaps: which gaps are found and where each one ends. */
import assert from 'node:assert/strict';
import { findGaps } from '../src/lib/chart/gaps';

const b = (t: number, h: number, l: number) => ({ t, h, l });

// gap up 10 → 11, partly filled at t=3, fully filled at t=4
let g = findGaps([b(1, 10, 9), b(2, 12, 11), b(3, 12, 10.5), b(4, 11, 9.8), b(5, 12, 11)]);
assert.equal(g.length, 1);
assert.deepEqual(g[0], { from: 1, to: 4, hi: 11, lo: 10, up: true, open: false });

// gap down 9 → 8, never filled: runs to the last bar
g = findGaps([b(1, 10, 9), b(2, 8, 7), b(3, 8.5, 7.5)]);
assert.deepEqual(g[0], { from: 1, to: 3, hi: 9, lo: 8, up: false, open: true });

// touching the gap edge is not a fill (the low must go to or under the old high)
g = findGaps([b(1, 10, 9), b(2, 12, 11), b(3, 12, 10.01)]);
assert.equal(g[0].open, true);
g = findGaps([b(1, 10, 9), b(2, 12, 11), b(3, 12, 10)]);
assert.equal(g[0].open, false);

// a gap under 0.1% of price is skipped; overlapping bars are no gap
assert.equal(findGaps([b(1, 100, 99), b(2, 101, 100.05)]).length, 0);
assert.equal(findGaps([b(1, 100, 99), b(2, 101, 99.5)]).length, 0);
assert.equal(findGaps([]).length, 0);
console.log('gaps: ok');

// ---- daily gaps on an intraday chart ----
import { dailyGapsOn } from '../src/lib/chart/gaps';
const day = (s: string) => Date.parse(`${s}T12:00:00Z`);
const at = (s: string, hm: string) => Date.parse(`${s}T${hm}:00Z`);
const clock = (t: number) => { const d = new Date(t); return { date: d.toISOString().slice(0, 10), mins: d.getUTCHours() * 60 + d.getUTCMinutes() }; };   // test bars are written in "ET" as UTC
const daily = [b(day('2026-12-01'), 100, 95), b(day('2026-12-02'), 106, 102), b(day('2026-12-03'), 105, 99.9)];   // gap up 100 → 102 on 2 Dec, filled 3 Dec
const intra = [
  b(at('2026-12-01', '15:00'), 100, 99), b(at('2026-12-01', '16:30'), 100.5, 99.8),   // 16:30 = post-market
  b(at('2026-12-02', '09:30'), 104, 102), b(at('2026-12-02', '15:00'), 106, 103),
  b(at('2026-12-03', '08:00'), 103, 99.5),   // pre-market dip under the gap: not a fill
  b(at('2026-12-03', '10:00'), 105, 101), b(at('2026-12-03', '11:00'), 103, 100), b(at('2026-12-03', '12:00'), 104, 101),
];
let ig = dailyGapsOn(intra, daily, clock);
assert.deepEqual(ig, [{ from: 1, to: 6, hi: 102, lo: 100, up: true, open: false }]);
// the chart starts after the fill: nothing drawn
assert.equal(dailyGapsOn(intra.slice(7).map(x => ({ ...x, t: at('2026-12-04', '10:00') })), daily, clock).length, 0);
// still open: runs to the last bar
ig = dailyGapsOn(intra.slice(0, 4), daily.slice(0, 2), clock);
assert.deepEqual(ig, [{ from: 1, to: 3, hi: 102, lo: 100, up: true, open: true }]);
console.log('daily gaps on intraday: ok');
