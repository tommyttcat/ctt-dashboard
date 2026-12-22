// scripts/turning.test.mts — blue Chg% on reversing tickers (lib/chart/turning). npx tsx scripts/turning.test.mts
import assert from 'node:assert/strict';
import { turning } from '../src/lib/chart/turning';
const q = (price: number, hi?: number, lo?: number, x = {}) => ({ price, pct: +(price - 100).toFixed(2), prevClose: 100, hi, lo, ...x });
assert.equal(turning('A', q(96, 100, 94)), 'up');      // -6% low, back to -4%: a third
assert.equal(turning('A', q(95, 100, 94)), null);
assert.equal(turning('A', q(104, 106, 100)), 'down');  // +6% high, back to +4%
assert.equal(turning('A', q(105, 106, 100)), null);
assert.equal(turning('A', q(99.5, 100, 98.5)), null);  // never 2% down
assert.equal(turning('QQQ', q(99.5, 100, 98.5)), 'up');
assert.equal(turning('A', q(93, 100, 94)), null);      // a new low the 30 s high / low has not caught
assert.equal(turning('A', q(96)), null); assert.equal(turning('A', undefined), null);
assert.equal(turning('A', q(96, 100, 94, { dayPct: -1 })), null);
assert.equal(turning('A', q(100, 106, 94)), null);
console.log('turning: all pass');
