// scripts/smartStop.test.mts — where a smart stop goes, and how many shares (lib/chart/smartStop).
import assert from 'node:assert/strict';
import { dodgeRound, sharesFor, smartStop, tightRange, todayVwap, type StopLevel } from '../src/lib/chart/smartStop';

const L = (p: number, name: string, w = 1): StopLevel => ({ p, name, w });
const base = { last: 100, atrD: 4, atrC: 0.3, kind: 'intraday' as const };
const get = (side: 'long' | 'short', levels: StopLevel[], more = {}) => smartStop({ ...base, side, levels, ...more });

// 0.20 of the daily ATR past the level (0.8 here), then off the round price: 98 - 0.8 = 97.20 -> 97.19.
let r = get('long', [L(98, 'swing low', 1.5)]);
assert.ok(r.ok && r.stop === 97.19 && r.names[0] === 'swing low' && r.past === 0.2, JSON.stringify(r));
// Early in the day: 0.25 past.
r = get('long', [L(98, 'swing low', 1.5)], { early: true });
assert.ok(r.ok && r.stop === 96.99 && r.past === 0.25);
// The nearest zone that fits; one further than a day's range gives no stop rather than a guess.
r = get('long', [L(99.7, 'swing low'), L(97, 'opening range low', 2)]);
assert.ok(r.ok && r.names[0] === 'swing low' && r.stop === 98.89);
r = get('long', [L(96.5, '50-day', 2)]);
assert.ok(!r.ok && /no level/.test(r.why));
assert.ok(!get('long', []).ok); assert.ok(!get('long', [L(98, 'VWAP')], { atrD: null }).ok); assert.ok(!get('long', [L(98, 'VWAP')], { last: 0 }).ok);
// Levels close together are one zone; the stop goes past its far edge.
r = get('long', [L(98, 'swing low', 1.5), L(97.7, 'opening range low', 2)]);
assert.ok(r.ok && r.names.length === 2 && r.stop === 96.89);
// A ladder of levels never merges into one tall zone.
r = get('long', [98.9, 98.6, 98.3, 98, 97.7, 97.4].map((p, i) => L(p, `l${i}`, 1)));
assert.ok(r.ok && r.zone[1] - r.zone[0] <= 1.0001);
// Shorts mirror, and levels on the wrong side never count.
r = get('short', [L(102, 'swing high', 1.5), L(98, 'opening range low', 5)]);
assert.ok(r.ok && r.stop === 102.81 && r.names[0] === 'swing high');
// VWAP first, 0.05 ATR (0.2 here) past it, over nearer levels and zone-mates, both sides; too close or too far → the zones.
r = get('long', [L(99, 'opening range low', 2), L(98, 'VWAP', 1.5), L(97.7, 'yesterday’s low', 2)], { early: true });
assert.ok(r.ok && r.stop === 97.79 && r.names.join() === 'VWAP' && r.past === 0.05, JSON.stringify(r));
r = get('short', [L(102, 'VWAP', 1.5), L(101, 'opening range high', 2)]);
assert.ok(r.ok && r.stop === 102.21 && r.names.join() === 'VWAP');
r = get('long', [L(99.9, 'VWAP', 1.5), L(98, 'opening range low', 2)]);
assert.ok(r.ok && r.names[0] !== 'VWAP' || r.ok && r.stop < 99.4);
r = get('long', [L(95, 'VWAP', 1.5), L(98, 'opening range low', 2)]);
assert.ok(r.ok && r.names[0] === 'opening range low');
assert.ok(get('long', [L(96.5, '21-day'), L(98.5, 'VWAP')], { kind: 'D' }).ok);
assert.ok(!get('long', [L(102, 'VWAP')]).ok);
// A choppy chart: 1.5 of its bars is the floor; wider than a day's range is refused.
r = get('long', [L(99.5, 'a'), L(97.5, 'b')], { atrC: 1.2 });
assert.ok(r.ok && r.names[0] === 'b');
assert.ok(!get('long', [L(97, 'b')], { atrC: 3 }).ok);
// Daily charts use a wider band.
assert.ok(!get('long', [L(99, '10-day')], { kind: 'D' }).ok); assert.ok(get('long', [L(95, '21-day')], { kind: 'D' }).ok);
// Under a dollar keeps four decimals and stays above zero.
r = smartStop({ side: 'long', last: 0.5, atrD: 0.05, atrC: 0.005, kind: 'intraday', levels: [L(0.48, 'VWAP')] });
assert.ok(r.ok && r.stop > 0.46 && r.stop < 0.48);

// Never a round price, and always moved away from the market.
for (let c = 2000; c < 2200; c++) {
  const s = Math.round(dodgeRound(c / 100, 'long') * 100), b = Math.round(dodgeRound(c / 100, 'short') * 100);
  assert.ok(s % 5 === 4 && s <= c && c - s < 5, `${c} ${s}`); assert.ok(b % 5 === 1 && b >= c && b - c < 5, `${c} ${b}`);
}
assert.equal(dodgeRound(50, 'long'), 49.99); assert.equal(dodgeRound(50, 'short'), 50.01); assert.equal(dodgeRound(20.1, 'long'), 20.09);
assert.equal(dodgeRound(3.5, 'long'), 3.49); assert.equal(dodgeRound(3.47, 'long'), 3.47); assert.equal(dodgeRound(0.5, 'long'), 0.5);

assert.deepEqual(sharesFor(100, 2.16, 100, null), { qty: 46, capped: false });
assert.deepEqual(sharesFor(100, 0.5, 100, 5000), { qty: 50, capped: true });
assert.deepEqual(sharesFor(0, 1, 100, null), { qty: 0, capped: false }); assert.equal(sharesFor(100, 0, 100, null).qty, 0);

const t = Date.parse('2026-12-02T15:00:00Z'), bar = (i: number, p: number, v: number, day = 0) => ({ t: t + i * 300_000 - day * 86_400_000, o: p, h: p, l: p, c: p, v });
assert.equal(todayVwap([bar(0, 50, 1e6, 1), bar(0, 100, 100), bar(1, 110, 300)]), 107.5, 'today only');
// The owner's SOXL 3-minute chart, 3 Dec 2026 10:07 ET (Webull): the last three finished candles are the range, not the breakout.
const t0 = Date.parse('2026-12-03T14:30:00Z');
const soxl = [[42.69, 43.46], [43.28, 44.09], [43.63, 44.41], [43.62, 44.72], [43.93, 44.66], [43.5, 44.27], [43.58, 44.4], [43.95, 44.53], [43.95, 44.89], [44.43, 45.14], [44.44, 44.9], [44.4, 44.87], [44.55, 44.86]]
  .map(([l, h], i) => ({ t: t0 + i * 180_000, o: l, h, l, c: (l + h) / 2, v: 1 }));
const tr = tightRange(soxl, 0.6);
assert.deepEqual(tr, { lo: 44.4, hi: 45.14, n: 3 });
r = smartStop({ side: 'long', last: 44.6, atrD: 3, atrC: 0.6, kind: 'intraday', levels: [L(43.6, 'VWAP', 1.5), L(42.69, 'opening range low', 2)], range: tr });
assert.ok(r.ok && r.stop === 44.34 && /3-candle range/.test(r.names[0]), JSON.stringify(r));
r = smartStop({ side: 'short', last: 44.6, atrD: 3, atrC: 0.6, kind: 'intraday', levels: [], range: tr });
assert.ok(r.ok && r.stop === 45.21, JSON.stringify(r));
// The forming candle falls out of it → no range, VWAP again.
assert.equal(tightRange([...soxl.slice(0, -1), { ...soxl[12], l: 44.2 }], 0.6), null);
assert.equal(tightRange(soxl.slice(0, 9), 0.4), null, 'a trending chart has none');
assert.equal(tightRange(soxl.slice(0, 3), 0.6), null); assert.equal(tightRange(soxl, null), null);
assert.ok(tightRange([...soxl, ...soxl.slice(9)].map((b, i) => ({ ...b, t: b.t + (i > 12 ? 86_400_000 : 0) })), 0.6)!.n === 3, 'today only');
console.log('smart stop: ok');
