// scripts/turning.test.mts — blue rows on tickers reversing up (lib/chart/turning). npx tsx scripts/turning.test.mts
import assert from 'node:assert/strict';
import { turning } from '../src/lib/chart/turning';
const q = (price: number, hi?: number, lo?: number, x = {}) => ({ price, pct: +(price - 100).toFixed(2), prevClose: 100, hi, lo, ...x });
assert.equal(turning('A', q(96, 100, 94)), true);      // -6% low, back to -4%: a third
assert.equal(turning('A', q(95, 100, 94)), false);
assert.equal(turning('A', q(104, 106, 100)), false);   // +6% high, back to +4%: a fade, not marked
assert.equal(turning('A', q(105, 106, 100)), false);
assert.equal(turning('A', q(99.5, 100, 98.5)), false);  // never 2% down
assert.equal(turning('QQQ', q(99.5, 100, 98.5)), true);
assert.equal(turning('A', q(93, 100, 94)), false);      // a new low the 30 s high / low has not caught
assert.equal(turning('A', q(96)), false); assert.equal(turning('A', undefined), false);
assert.equal(turning('A', q(96, 100, 94, { dayPct: -1 })), false);
assert.equal(turning('A', q(101, 101.5, 94)), true);   // red to green: stays blue
assert.equal(turning('A', q(106, 106, 97)), true);
assert.equal(turning('A', q(103, 106, 97)), false);    // ... until it gives back a third of the gain
assert.equal(turning('A', q(100, 106, 94)), false);
assert.equal(turning('A', q(106, 106, 99)), false);    // never down 2%: just a green stock
console.log('turning: all pass');
