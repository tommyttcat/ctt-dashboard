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
