// scripts/brokerStream.test.mts — reading TradeStation's position stream (lib/broker/streamParse).
import assert from 'node:assert/strict';
import { JsonObjects, slimPosition } from '../src/lib/broker/streamParse';

const j = new JsonObjects();
assert.deepEqual(j.push('{"a":1}{"b":'), [{ a: 1 }]); assert.deepEqual(j.push('"}{"}\n{"c":{"d":2}}'), [{ b: '}{' }, { c: { d: 2 } }]);
assert.deepEqual(j.push('  \r\n'), []); assert.deepEqual(j.push('{"e":"x\\"}"}'), [{ e: 'x"}' }]);
assert.deepEqual(slimPosition({ Symbol: 'soxl', Quantity: '100', LongShort: 'Long', Last: '48.26', UnrealizedProfitLoss: '39.5' }), { symbol: 'SOXL', qty: 100, last: 48.26, pl: 39.5 });
assert.equal(slimPosition({ Symbol: 'SOXL', Quantity: '100', LongShort: 'Short' })!.qty, -100);
assert.equal(slimPosition({ Heartbeat: 1 }), null); assert.equal(slimPosition({ StreamStatus: 'EndSnapshot' }), null); assert.equal(slimPosition({ Error: 'GoAway' }), null);
assert.equal(slimPosition({ Symbol: 'SOXL', Deleted: true })!.gone, true);
console.log('broker stream: ok');
