/* scripts/cot.test.mts — lib/chart/cot (the COT reading on TapeDeck's toolbar). */
import assert from 'node:assert/strict';
import { cotSymbolFor, readCot } from '../src/lib/chart/cot';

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
