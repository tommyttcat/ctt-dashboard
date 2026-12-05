/* scripts/gexCot.test.mts — lib/chart/gex (dealer gamma) and lib/chart/cot (COT reading). */
import assert from 'node:assert/strict';
import { bsGamma, computeGex, pickContracts, yearsTo } from '../src/lib/chart/gex';
import { cotSymbolFor, readCot } from '../src/lib/chart/cot';

const now = Date.parse('2026-12-04T15:00:00Z');

// Black-Scholes gamma: at the money, 20% vol, 30 days, spot 100 ≈ 0.0693
const g = bsGamma(100, 100, 30 / 365, 0.2);
assert.ok(Math.abs(g - 0.0693) < 0.002, `atm gamma ${g}`);
assert.equal(bsGamma(100, 100, 0, 0.2), 0);
assert.ok(yearsTo('2026-12-04', Date.parse('2026-12-04T22:00:00Z')) > 0);   // after the close: floored, not negative

// One call, one put. Calls add, puts take away; $ per 1% = gamma × OI × 100 × S² × 1%.
let r = computeGex([
  { strike: 100, call: true, exp: '2026-12-18', oi: 1000, gamma: 0.05, iv: 0.3 },
  { strike: 95, call: false, exp: '2026-12-18', oi: 400, gamma: 0.03, iv: 0.3 },
], 100, now);
assert.equal(Math.round(r.net), Math.round(0.05 * 1000 * 100 * 100 * 100 * 0.01 - 0.03 * 400 * 100 * 100 * 100 * 0.01));
assert.equal(r.callWall, 100);
assert.equal(r.putWall, 95);
assert.equal(r.through, '2026-12-18');

// Calls above, puts below: positive at spot, flips negative going down, so the flip is under spot.
r = computeGex([
  { strike: 110, call: true, exp: '2026-12-18', oi: 1000, gamma: 0, iv: 0.3 },
  { strike: 90, call: false, exp: '2026-12-18', oi: 3000, gamma: 0, iv: 0.3 },
], 103, now);
assert.ok(r.net > 0, 'net positive');
assert.ok(r.flip != null && r.flip < 103 && r.flip > 90, `flip ${r.flip}`);

// Zero OI is ignored; an empty chain reads nothing.
r = computeGex([{ strike: 100, call: true, exp: '2026-12-18', oi: 0, gamma: 0.05, iv: 0.3 }], 100, now);
assert.equal(r.n, 0); assert.equal(r.net, 0); assert.equal(r.flip, null); assert.equal(r.callWall, null);

// Picking: within the band, whole expirations nearest first, stop before the cap.
const ch = [
  ...[95, 100, 105].map(s => ({ strike: s, exp: '2026-12-11' })),
  ...[95, 100, 105].map(s => ({ strike: s, exp: '2026-12-04' })),
  ...[95, 100, 105].map(s => ({ strike: s, exp: '2026-12-18' })),
  { strike: 150, exp: '2026-12-04' },
];
const p = pickContracts(ch, 100, 0.07, 7);
assert.deepEqual([...new Set(p.map(c => c.exp))], ['2026-12-04', '2026-12-11']);
assert.equal(p.length, 6);
assert.equal(pickContracts(ch, 100, 0.07, 2).length, 2);   // even the first expiration is too big: take what fits
console.log('gex: ok');

// ---- COT ----
assert.equal(cotSymbolFor('QQQ'), 'NQ');
assert.equal(cotSymbolFor('tqqq'), 'NQ');
assert.equal(cotSymbolFor('SPY'), 'ES');
assert.equal(cotSymbolFor('GLD'), 'GC');
assert.equal(cotSymbolFor('MSTZ'), null);
const row = (date: string, fl: number, fs: number) => ({ date: `${date} 00:00:00`, name: 'Nasdaq 100 E-Mini (NQ)',
  noncommPositionsLongAll: fl, noncommPositionsShortAll: fs, commPositionsLongAll: 175204, commPositionsShortAll: 215445,
  nonreptPositionsLongAll: 52256, nonreptPositionsShortAll: 27776, openInterestAll: 311327 });
const c = readCot('NQ', [row('2026-11-24', 70000, 60000), row('2026-12-01', 75815, 60054)])!;
assert.equal(c.date, '2026-12-01');
assert.equal(c.name, 'Nasdaq 100 E-Mini');
assert.equal(c.funds.net, 15761);
assert.equal(c.funds.chg, 15761 - 10000);
assert.equal(c.hedgers.net, -40241);
assert.equal(c.small.net, 24480);
assert.equal(c.fundsPctile, null);   // under half a year of weeks: no range
assert.equal(readCot('NQ', []), null);
console.log('cot: ok');
