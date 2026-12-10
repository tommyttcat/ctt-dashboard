// scripts/wbEvents.test.mts — Webull trade events → panel position messages (lib/broker/wbEvents).
import assert from 'node:assert/strict';
import { WbBook, orderEvent } from '../src/lib/broker/wbEvents.ts';

const frame = (p: object) => JSON.stringify({ eventType: 1024, subscribeType: 1, contentType: 'application/json', payload: JSON.stringify(p) });
const ev = (o: object) => orderEvent(frame(o))!;

// the frame's payload is decoded a second time; other event types are skipped
assert.deepEqual(orderEvent(frame({ symbol: 'AAPL' })), { symbol: 'AAPL' });
assert.equal(orderEvent(JSON.stringify({ eventType: 1028, payload: '{}' })), null);
assert.equal(orderEvent('not json'), null);

// a long from flat, then a stop that sells it all
const b = new WbBook();
assert.deepEqual(b.apply(ev({ symbol: 'SOXL', side: 'BUY', qty: '2.00', filled_qty: '2.00', filled_price: '32.21', scene_type: 'FINAL_FILLED', client_order_id: 'a' })), { symbol: 'SOXL', qty: 2, last: 32.21, pl: null, avg: 32.21 });
// the same event again changes nothing
assert.equal(b.apply(ev({ symbol: 'SOXL', side: 'BUY', qty: '2.00', filled_qty: '2.00', filled_price: '32.21', scene_type: 'FINAL_FILLED', client_order_id: 'a' })), null);
assert.deepEqual(b.apply(ev({ symbol: 'SOXL', side: 'SELL', qty: '2.00', filled_qty: '2.00', filled_price: '32.08', scene_type: 'FINAL_FILLED', client_order_id: 's' })), { symbol: 'SOXL', qty: 0, last: 32.08, pl: null, gone: true });

// a part fill then the rest: running totals, applied once each
const c = new WbBook([{ symbol: 'NVDA', qty: 10, avg: 100 }]);
assert.equal(c.apply(ev({ symbol: 'NVDA', side: 'SELL', qty: '10', filled_qty: '4', filled_price: '101', scene_type: 'FILLED', client_order_id: 'x' }))?.qty, 6);
const last = c.apply(ev({ symbol: 'NVDA', side: 'SELL', qty: '10', filled_qty: '10', filled_price: '101', scene_type: 'FINAL_FILLED', client_order_id: 'x' }));
assert.equal(last?.gone, true);

// adding blends the average; a short from flat is negative
const d = new WbBook([{ symbol: 'TSLA', qty: 10, avg: 100 }]);
assert.equal(d.apply(ev({ symbol: 'TSLA', side: 'BUY', qty: '10', filled_qty: '10', filled_price: '110', scene_type: 'FINAL_FILLED', client_order_id: 'y' }))?.avg, 105);
assert.equal(new WbBook().apply(ev({ symbol: 'QQQ', side: 'SHORT', qty: '5', filled_qty: '5', filled_price: '500', scene_type: 'FINAL_FILLED', client_order_id: 'z' }))?.qty, -5);

// cancels and refusals ask for a read; a plain placed event says nothing
assert.equal(d.apply(ev({ symbol: 'TSLA', scene_type: 'CANCEL_SUCCESS', client_order_id: 'q' }))?.refresh, true);
assert.equal(d.apply(ev({ symbol: 'TSLA', scene_type: 'PLACE_FAILED' }))?.refresh, true);
assert.equal(d.apply(ev({ symbol: 'TSLA', scene_type: 'SOMETHING', order_status: 'SUBMITTED' })), null);
console.log('wbEvents: ok');
