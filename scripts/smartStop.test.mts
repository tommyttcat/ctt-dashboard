// scripts/smartStop.test.mts — where a smart stop goes, and how many shares (lib/chart/smartStop).
import assert from 'node:assert/strict';
import { sharesFor, smartStop, todayVwap, type StopLevel } from '../src/lib/chart/smartStop';

const L = (p: number, name: string, w = 1): StopLevel => ({ p, name, w });
const base = { last: 100, atrD: 4, atrC: 0.3, kind: 'intraday' as const };
const get = (side: 'long' | 'short', levels: StopLevel[], more = {}) => smartStop({ ...base, side, levels, ...more });

// Just past the level: 0.16 under it (4% of the daily ATR), never at it.
let r = get('long', [L(98, 'VWAP', 1.5)]);
assert.ok(r.ok && r.stop === 97.84 && r.names[0] === 'VWAP' && Math.abs(r.atrs - 0.54) < 0.001);
// Too close (inside normal noise: 0.6 = 0.15 ATR) is passed over for the next one.
r = get('long', [L(99.7, 'swing low'), L(97, 'opening range low', 2)]);
assert.ok(r.ok && r.names[0] === 'opening range low' && r.stop === 96.84);
// Further than one day's range: no stop rather than a guess.
r = get('long', [L(94, '50-day', 2)]);
assert.ok(!r.ok && /no level/.test(r.why));
assert.ok(!get('long', []).ok); assert.ok(!get('long', [L(98, 'VWAP')], { atrD: null }).ok); assert.ok(!get('long', [L(98, 'VWAP')], { last: 0 }).ok);
// Levels close together are one zone; the stop goes past its far edge.
r = get('long', [L(98, 'VWAP', 1.5), L(97.7, 'opening range low', 2)]);
assert.ok(r.ok && r.names.length === 2 && r.stop === 97.54);
// A stronger zone just behind a weak one wins; one far behind does not.
r = get('long', [L(98.5, 'swing low', 1), L(97.5, 'opening range low', 2), L(97.4, 'yesterday’s low', 2)]);
assert.ok(r.ok && r.names.includes('opening range low') && r.stop === 97.24);
r = get('long', [L(98.5, 'swing low', 1), L(96.6, 'yesterday’s low', 5)]);
assert.ok(r.ok && r.names[0] === 'swing low');
// A ladder of levels never merges into one tall zone.
r = get('long', [98.9, 98.6, 98.3, 98, 97.7, 97.4].map((p, i) => L(p, `l${i}`, 1)));
assert.ok(r.ok && r.zone[1] - r.zone[0] <= 1.0001);
// Shorts mirror, and levels on the wrong side never count.
r = get('short', [L(102, 'VWAP', 1.5), L(98, 'opening range low', 5)]);
assert.ok(r.ok && r.stop === 102.16 && r.names[0] === 'VWAP');
assert.ok(!get('long', [L(102, 'VWAP')]).ok);
// A choppy chart: 1.5 of its bars is the floor; wider than a day's range is refused.
r = get('long', [L(99, 'a'), L(97, 'b')], { atrC: 1.2 });
assert.ok(r.ok && r.names[0] === 'b');
assert.ok(!get('long', [L(97, 'b')], { atrC: 3 }).ok);
// Daily charts use a wider band.
assert.ok(!get('long', [L(98, '10-day')], { kind: 'D' }).ok); assert.ok(get('long', [L(95, '21-day')], { kind: 'D' }).ok);
// Under a dollar keeps four decimals and stays above zero.
r = smartStop({ side: 'long', last: 0.5, atrD: 0.05, atrC: 0.005, kind: 'intraday', levels: [L(0.48, 'VWAP')] });
assert.ok(r.ok && r.stop > 0.47 && r.stop < 0.48);

assert.deepEqual(sharesFor(100, 2.16, 100, null), { qty: 46, capped: false });
assert.deepEqual(sharesFor(100, 0.5, 100, 5000), { qty: 50, capped: true });
assert.deepEqual(sharesFor(0, 1, 100, null), { qty: 0, capped: false }); assert.equal(sharesFor(100, 0, 100, null).qty, 0);

const t = Date.parse('2026-12-02T15:00:00Z'), bar = (i: number, p: number, v: number, day = 0) => ({ t: t + i * 300_000 - day * 86_400_000, o: p, h: p, l: p, c: p, v });
assert.equal(todayVwap([bar(0, 50, 1e6, 1), bar(0, 100, 100), bar(1, 110, 300)]), 107.5, 'today only');
console.log('smart stop: ok');
