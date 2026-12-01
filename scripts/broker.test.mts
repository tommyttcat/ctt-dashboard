// scripts/broker.test.mts — what a buy / sell / flatten key press sends (lib/broker/tradestation planOrder).
import assert from 'node:assert/strict';
import { planOrder } from '../src/lib/broker/tradestation';

const q = { bid: 100, ask: 100.05 };
assert.deepEqual(planOrder('buy', 0, 100, q), { action: 'BUY', qty: 100, limit: 100.05 });          // flat → buy at the ask
assert.deepEqual(planOrder('buy', 200, 100, q), { action: 'BUY', qty: 100, limit: 100.05 });        // long → add
assert.deepEqual(planOrder('buy', -50, 100, q), { action: 'BUYTOCOVER', qty: 50, limit: 100.05 });  // short → cover only, no flip
assert.deepEqual(planOrder('sell', 0, 100, q), { action: 'SELLSHORT', qty: 100, limit: 100 });      // flat → short at the bid
assert.deepEqual(planOrder('sell', 30, 100, q), { action: 'SELL', qty: 30, limit: 100 });           // long → sell only, no flip
assert.deepEqual(planOrder('sell', -10, 100, q), { action: 'SELLSHORT', qty: 100, limit: 100 });    // short → add
const fl = planOrder('flatten', 300, 0, q)!;
assert.equal(fl.action, 'SELL'); assert.equal(fl.qty, 300); assert.ok(Math.abs(fl.limit - 99.9) < 1e-9);   // marketable: bid − 0.1%
const fs = planOrder('flatten', -40, 0, { bid: 2, ask: 2.01 })!;
assert.equal(fs.action, 'BUYTOCOVER'); assert.equal(fs.qty, 40); assert.ok(Math.abs(fs.limit - 2.02) < 1e-9);   // ask + max(1¢, 0.1%)
assert.equal(planOrder('flatten', 0, 0, q), null);
assert.equal(planOrder('buy', 0, 100, { bid: null, ask: null }), null);
assert.equal(planOrder('buy', 0, 0, q), null);
console.log('broker: ok');
