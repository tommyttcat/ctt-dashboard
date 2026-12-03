/* scripts/fills.test.mts — spotting a fill from the share counts (lib/chart/fills). */
import assert from 'node:assert/strict';
import { FillWatch } from '../src/lib/chart/fills';

const p = (symbol: string, qty: number) => ({ symbol, qty });
const w = new FillWatch();
assert.equal(w.stream('SOXL', 100, 0), null, 'nothing before the first read');
assert.deepEqual(w.all([p('SOXL', 100)], 10_000), [], 'the first read is silent');
assert.deepEqual(w.all([p('SOXL', 100)], 25_000), [], 'no change');
assert.deepEqual(w.all([p('SOXL', 100), p('QQQ', 5)], 40_000), [{ symbol: 'QQQ', dir: 'buy' }], 'a limit order filled');
assert.deepEqual(w.stream('SOXL', 150, 41_000), { symbol: 'SOXL', dir: 'buy' }, 'added, from the stream');
assert.deepEqual(w.all([p('SOXL', 100), p('QQQ', 5)], 42_000), [], 'a late read does not ring it back');
assert.deepEqual(w.all([p('SOXL', 150), p('QQQ', 5)], 57_000), [], 'and the next read agrees');
assert.deepEqual(w.stream('SOXL', 0, 58_000), { symbol: 'SOXL', dir: 'sell' }, 'stopped out, from the stream');
assert.deepEqual(w.all([p('QQQ', 5)], 73_000), [], 'already rung');
assert.deepEqual(w.all([], 88_000), [], 'one empty answer does not ring');
assert.deepEqual(w.all([p('QQQ', 5)], 103_000), [], 'it was a bad answer');
assert.deepEqual(w.all([], 118_000), []);
assert.deepEqual(w.all([], 133_000), [{ symbol: 'QQQ', dir: 'sell' }], 'two in a row is a sale');
assert.deepEqual(w.all([p('LAES', -200)], 148_000), [{ symbol: 'LAES', dir: 'sell' }], 'a short opened');
assert.deepEqual(w.all([p('LAES', -50)], 163_000), [{ symbol: 'LAES', dir: 'buy' }], 'partly covered');
console.log('fills: ok');
