/* scripts/brokerSel.test.mts — broker URLs per tab (lib/chart/brokerSel). */
import assert from 'node:assert/strict';
import { bq, getBroker, setBroker, subscribeBroker } from '../src/lib/chart/brokerSel';

assert.equal(getBroker(), 'ts');
assert.equal(bq('/api/admin/broker'), '/api/admin/broker');
assert.equal(bq('/api/admin/broker?id=1', 'wb'), '/api/admin/broker?id=1&b=wb');
let n = 0; const off = subscribeBroker(() => n++);
setBroker('wb'); setBroker('wb');
assert.equal(n, 1); assert.equal(bq('/api/admin/broker/hotkey'), '/api/admin/broker/hotkey?b=wb'); assert.equal(bq('/x', 'ts'), '/x');
off(); setBroker('ts'); assert.equal(n, 1);
console.log('brokerSel: ok');
