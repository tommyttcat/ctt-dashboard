// scripts/trail.test.mts — ⇧T's trailing stop and ⇧P's walk by candles (lib/chart/trail, smartStop candleStops).
import assert from 'node:assert/strict';
import { candleKey, decide, finishedBars, type Trail } from '../src/lib/chart/trail';
import { breakEvenStep, candleStops, nextCandleStop, withForming } from '../src/lib/chart/smartStop';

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
// … then the candle it is on, and only then no further
const full = withForming(steps, bars[23], 0.4, 'long', 46.6);
assert.equal(full[full.length - 1].n, 0); assert.ok(full[full.length - 1].stop < 46.3 && full[full.length - 1].stop > steps[steps.length - 1].stop);
let at = 45; const walk: number[] = [];
for (let k = 0; k < 6; k++) { const v = nextCandleStop(full, at, 'long'); if (!v) break; assert.ok(v.stop > at); walk.push(v.n); at = v.stop; }
assert.deepEqual(walk, [2, 1, 0]);
assert.deepEqual(withForming(steps, { ...bars[23], l: 45 }, 0.4, 'long', 46.6), steps, 'a forming candle that has dipped below the last one adds nothing');
assert.equal(withForming([], { ...bars[23], l: 46.59 }, 0.4, 'long', 46.6)[0].stop, 46.53, 'just under the current candle’s low, off the round price');
assert.deepEqual(withForming([], { ...bars[23], l: 469.99 }, 0.04, 'long', 470), [], 'within 0.1% of the price: too close');
const dn = withForming(candleStops(fall.slice(0, 23), 0.4, 'short', 43.8), fall[23], 0.4, 'short', 43.8);
assert.ok(dn[dn.length - 1].n === 0 && dn[dn.length - 1].stop > 43.8);
assert.deepEqual(candleStops([], 0.4, 'long', 46), []); assert.deepEqual(candleStops(bars, null, 'long', 46), []);
assert.ok(candleStops(bars.slice(0, 23), 0.4, 'long', 45).every(v => v.stop < 45), 'never at or above the price');
// ⇧P stops at break-even when it lies between the working stop and the next step
assert.equal(breakEvenStep(43, 44.23, 43.612, 'long'), 43.61, 'to the nearest cent, never past it (24 Dec 2026; was rounded up)');
assert.equal(breakEvenStep(43, 44.23, 43.5, 'long'), 43.49, 'off a round price, one cent short');
assert.equal(breakEvenStep(43.48, 44.23, 43.5, 'long'), 43.49, 'two cents short is not there yet'); assert.equal(breakEvenStep(43.49, 44.23, 43.5, 'long'), null, 'already there: the next press walks on');
assert.equal(breakEvenStep(43.62, 44.23, 43.612, 'long'), null);
assert.equal(breakEvenStep(43.7, 44.23, 43.612, 'long'), null, 'the stop is past it');
assert.equal(breakEvenStep(43, 43.5, 43.612, 'long'), null, 'the next step is not up to it yet');
assert.equal(breakEvenStep(45, 44.2, 44.518, 'short'), 44.52); assert.equal(breakEvenStep(45, 44.2, 44.5, 'short'), 44.51); assert.equal(breakEvenStep(44.3, 44.2, 44.5, 'short'), null);
assert.equal(breakEvenStep(43, 44.23, null, 'long'), null); assert.equal(breakEvenStep(43, 44.23, 0, 'long'), null);
{ // a whole walk: long from 46.07, stop 45, the candles' steps from above
  let hadBe = 45; const seen: number[] = [];
  for (let k = 0; k < 8; k++) { const v = nextCandleStop(full, hadBe, 'long'); if (!v) break; const t = breakEvenStep(hadBe, v.stop, full[full.length - 1].stop - 0.04, 'long') ?? v.stop; assert.ok(t > hadBe); seen.push(t); hadBe = t; }
  assert.equal(seen.length, 4, JSON.stringify(seen)); assert.equal(seen[3], full[full.length - 1].stop);
}
console.log('trail: ok');
