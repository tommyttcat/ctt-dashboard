// scripts/trendSpan.test.mts — a trend line's label counts from the last bar to the line's end (components/chart/drawLayer).
import assert from 'node:assert/strict';
import { trendSpan } from '../src/components/chart/drawLayer';
assert.equal(trendSpan(92, 108, 99, 3), '9 bars left · 27m');      // the owner's 16-bar line on a 3-minute chart
assert.equal(trendSpan(108, 92, 99, 3), '9 bars left · 27m');      // drawn right to left
assert.equal(trendSpan(92, 108, 107, 3), '1 bar left · 3m');
assert.equal(trendSpan(92, 108, 108, 3), '16 bars · 48m');         // price has reached the end: the whole length again
assert.equal(trendSpan(60, 80, 99, 3), '20 bars · 1h');            // all in the past
assert.equal(trendSpan(103, 110, 99, 3), '7 bars · 21m');          // all in the future
assert.equal(trendSpan(90, 104, 99, 'D'), '5 bars left · 5d');
assert.equal(trendSpan(99, 99, 99, 3), '');
console.log('trendSpan ok');
