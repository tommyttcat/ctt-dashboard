/* scripts/fills.test.mts — spotting a fill from the share counts (lib/chart/fills). */
import assert from 'node:assert/strict';
import { FillWatch, StopWatch } from '../src/lib/chart/fills';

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
const s = new StopWatch(), st = (stop: number, o = {}) => ({ symbol: 'SOXL', side: 'sell', type: 'stop', stop, status: 'new', ...o });
assert.deepEqual(s.all([p('SOXL', 100)], []), []); assert.deepEqual(s.all([p('SOXL', 100)], [st(46.23)]), [], 'the first stop is not a move');
assert.deepEqual(s.all([p('SOXL', 100)], [st(46.23)]), []); assert.equal(s.all([p('SOXL', 100)], [st(46.43)])[0].symbol, 'SOXL', 'moved');
assert.deepEqual(s.all([p('SOXL', 100)], []), [], 'cancelled for a moment'); assert.deepEqual(s.all([p('SOXL', 100)], [st(46.43, { status: 'pending_cancel' })]), []);
assert.equal(s.all([p('SOXL', 100)], [st(46.53)]).length, 1, 'replaced at a new price'); assert.deepEqual(s.all([p('SOXL', 100)], [st(46.53), st(50, { type: 'limit' })]), [], 'a target is not a stop');
assert.deepEqual(s.all([], []), []); assert.deepEqual(s.all([p('SOXL', 100)], [st(45)]), [], 'a new trade starts over');
assert.equal((s.all([p('X', -5)], [{ ...st(10), symbol: 'X', side: 'buy' }]), s.all([p('X', -5)], [{ ...st(9.5), symbol: 'X', side: 'buy' }])).length, 1, 'a short');
console.log('fills: ok');
