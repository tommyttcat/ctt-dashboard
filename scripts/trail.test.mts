// scripts/trail.test.mts — ⇧T's trailing stop and ⇧P's walk by candles (lib/chart/trail, smartStop candleStops).
import assert from 'node:assert/strict';
import { candleKey, decide, finishedBars, type Trail } from '../src/lib/chart/trail';
import { candleStops, nextCandleStop } from '../src/lib/chart/smartStop';

const t0 = Date.parse('2026-12-03T14:30:00Z'), M = 60_000;
// 24 rising 3-minute candles, 0.10 a candle, 0.40 tall: lows 44.00, 44.10 … 46.30
const bars = Array.from({ length: 24 }, (_, i) => ({ t: t0 + i * 3 * M, o: 44.1 + i * 0.1, h: 44.4 + i * 0.1, l: 44 + i * 0.1, c: 44.3 + i * 0.1, v: 1000 }));
const now = t0 + 23 * 3 * M + 30_000;                        // the 24th is forming: candles 22 and 23 (lows 46.10, 46.20) are the last two
const trail: Trail = { s: 'SOXL', tf: '3m', min: 3, side: 'long', env: 'live', since: 0 };
const ord = (over = {}) => ({ id: '7', symbol: 'SOXL', side: 'sell', qty: 100, filled: 0, type: 'stop', stop: 45, status: 'new', ...over });
const go = (over = {}) => decide({ trail, now, env: 'live', pos: { qty: 100, last: 46.6 }, orders: [ord()], bars, ...over });

assert.equal(finishedBars(bars, now, 3).length, 23); assert.equal(finishedBars(bars, t0 + 24 * 3 * M + 1, 3).length, 24);
assert.notEqual(candleKey(now, 3), candleKey(now + 3 * M, 3)); assert.equal(candleKey(now, 3), candleKey(now + M, 3));

let d = go();
assert.ok(d.do === 'move' && d.id === '7' && d.stop === 46.08, JSON.stringify(d));     // under 46.10, two cents past the dime
assert.ok(Math.round(46.08 * 100) % 5 === 3);
assert.deepEqual(go({ orders: [ord({ stop: 46.08 })] }), { do: 'none', why: '' }, 'already there');
assert.deepEqual(go({ orders: [ord({ stop: 46.3 })] }), { do: 'none', why: '' }, 'never moves down');
d = go({ orders: [] }); assert.ok(d.do === 'place' && d.stop === 46.08);
d = go({ orders: [ord({ side: 'buy' }), ord({ type: 'limit' }), ord({ symbol: 'QQQ' }), ord({ status: 'pending_cancel' })] }); assert.equal(d.do, 'place', 'only a working stop on this side counts');
// When it must do nothing, or stop
assert.equal(go({ pos: null }).do, 'off'); assert.equal(go({ pos: { qty: -100, last: 46.6 } }).do, 'off'); assert.equal(go({ env: 'sim' }).do, 'off');
for (const over of [{ now: now + 20 * M }, { pos: { qty: 100, last: 48 } }, { pos: { qty: 100, last: null } }, { orders: [ord(), ord({ id: '8' })] }, { orders: [ord({ qty: 50 })] }, { bars: bars.slice(0, 10) }, { pos: { qty: 100, last: 46.2 }, bars: bars.map((b, i) => (i === 23 ? { ...b, c: 46.2 } : b)), orders: [ord({ stop: 46.15 })] }])
  assert.equal(go(over).do, 'none', JSON.stringify(Object.keys(over)));
// A short mirrors it
const fall = bars.map((b, i) => ({ ...b, o: 46.3 - i * 0.1, h: 46.4 - i * 0.1, l: 46 - i * 0.1, c: 46.1 - i * 0.1 }));
d = decide({ trail: { ...trail, side: 'short' }, now, env: 'live', pos: { qty: -100, last: 43.8 }, orders: [ord({ side: 'buy', stop: 46 })], bars: fall });
assert.ok(d.do === 'move' && d.stop > 44.3 && Math.round(d.stop * 100) % 5 === 2, JSON.stringify(d));

// ⇧P by candles: under the last 2, then the last 1, then no further
const steps = candleStops(bars.slice(0, 23), 0.4, 'long', 46.6);
assert.ok(steps.every((v, i) => i === 0 || v.stop > steps[i - 1].stop)); assert.equal(steps[steps.length - 1].n, 1);
let n = nextCandleStop(steps, 45, 'long')!; assert.equal(n.n, 2);
n = nextCandleStop(steps, n.stop, 'long')!; assert.equal(n.n, 1);
assert.equal(nextCandleStop(steps, n.stop, 'long'), null);
assert.deepEqual(candleStops([], 0.4, 'long', 46), []); assert.deepEqual(candleStops(bars, null, 'long', 46), []);
assert.ok(candleStops(bars.slice(0, 23), 0.4, 'long', 45).every(v => v.stop < 45), 'never at or above the price');
console.log('trail: ok');
