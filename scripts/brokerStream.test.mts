// scripts/brokerStream.test.mts — reading TradeStation's position stream (lib/broker/streamParse).
import assert from 'node:assert/strict';
import { JsonObjects, PositionNames, slimBar, slimPosition } from '../src/lib/broker/streamParse';

const j = new JsonObjects();
assert.deepEqual(j.push('{"a":1}{"b":'), [{ a: 1 }]); assert.deepEqual(j.push('"}{"}\n{"c":{"d":2}}'), [{ b: '}{' }, { c: { d: 2 } }]);
assert.deepEqual(j.push('  \r\n'), []); assert.deepEqual(j.push('{"e":"x\\"}"}'), [{ e: 'x"}' }]);
assert.deepEqual(slimPosition({ Symbol: 'soxl', Quantity: '100', LongShort: 'Long', Last: '48.26', UnrealizedProfitLoss: '39.5', AveragePrice: '48.1' }), { symbol: 'SOXL', qty: 100, last: 48.26, pl: 39.5, avg: 48.1 });
assert.equal(slimPosition({ Symbol: 'SOXL', Quantity: '100', LongShort: 'Short' })!.qty, -100);
assert.equal(slimPosition({ Heartbeat: 1 }), null); assert.equal(slimPosition({ StreamStatus: 'EndSnapshot' }), null); assert.equal(slimPosition({ Error: 'GoAway' }), null);
assert.equal(slimPosition({ Symbol: 'SOXL', Deleted: true })!.gone, true);
// A closed position arrives as its PositionID alone: the ticker comes from the earlier messages (stops hitting, 10 Dec 2026).
{
  const n = new PositionNames();
  n.fill({ PositionID: '77', Symbol: 'SOXL', Quantity: '100' });
  assert.deepEqual(slimPosition(n.fill({ PositionID: '77', Deleted: true })), { symbol: 'SOXL', qty: 0, last: null, pl: null, gone: true });
  assert.equal(slimPosition(n.fill({ PositionID: '99', Deleted: true })), null);   // never seen: still nameless, ignored
}
const end = 1_796_000_060_000, bar = { BarStatus: 'Open', Close: '46.44', Epoch: end };
assert.deepEqual(slimBar(bar, end - 10_000), { p: 46.44, t: end - 10_000 });
assert.equal(slimBar(bar, end + 700)!.t, end - 1, 'late in: still its own minute'); assert.equal(slimBar(bar, end - 61_000)!.t, end - 60_000, 'a fast clock: not the minute before');
assert.equal(slimBar({ ...bar, BarStatus: 'Closed' }, end), null); assert.equal(slimBar({ Heartbeat: 4 }, end), null); assert.equal(slimBar({ Symbol: 'X', Error: 'GoAway' }, end), null);
assert.equal(slimBar(bar, end + 15 * 60_000), null, 'delayed or halted'); assert.equal(slimBar({ ...bar, Close: '0' }, end), null);
console.log('broker stream: ok');
