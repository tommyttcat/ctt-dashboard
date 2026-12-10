/* scripts/wbBroker.test.mts — the Webull broker's pure rules (lib/broker/wbBroker): sides, order bodies, Webull's answers → panel rows. */
import assert from 'node:assert/strict';
import { cid, wbError, wbOrder, wbOrders, wbPositions, wbSideFor, wbStatus } from '../src/lib/broker/wbBroker';

// Sides: covering is BUY, opening short is SHORT, never through flat.
assert.deepEqual(wbSideFor('buy', 0, 10), { side: 'BUY', opening: true });
assert.deepEqual(wbSideFor('sell', 0, 10), { side: 'SHORT', opening: true });
assert.deepEqual(wbSideFor('sell', 100, 40), { side: 'SELL', opening: false });
assert.deepEqual(wbSideFor('buy', -50, 50), { side: 'BUY', opening: false });
assert.ok('error' in wbSideFor('sell', 100, 101));
assert.ok('error' in wbSideFor('buy', -50, 60));
assert.deepEqual(wbSideFor('buy', 100, 10), { side: 'BUY', opening: true });   // adding

// Ids fit Webull's 32 characters.
assert.equal(cid().length, 32);
assert.notEqual(cid(), cid());

// Order bodies, in Webull's field names.
const lim = wbOrder('SOXL', 'BUY', 100, { type: 'limit', limit: 41.234, tif: 'DAY', ext: true }, 'NORMAL', 'x');
assert.deepEqual(lim, { combo_type: 'NORMAL', client_order_id: 'x', symbol: 'SOXL', instrument_type: 'EQUITY', market: 'US', order_type: 'LIMIT', quantity: '100', support_trading_session: 'ALL', side: 'BUY', time_in_force: 'DAY', entrust_type: 'QTY', limit_price: '41.23' });
const mkt = wbOrder('SOXL', 'SELL', 5, { type: 'market', tif: 'DAY' }, 'NORMAL', 'y');
assert.equal(mkt.order_type, 'MARKET'); assert.equal(mkt.support_trading_session, 'CORE'); assert.ok(!('limit_price' in mkt) && !('stop_price' in mkt));
const stp = wbOrder('ABC', 'SELL', 5, { type: 'stop', stop: 0.51234, limit: 9, tif: 'GTC' }, 'STOP_LOSS', 'z');
assert.equal(stp.order_type, 'STOP_LOSS'); assert.equal(stp.stop_price, '0.5123'); assert.ok(!('limit_price' in stp)); assert.equal(stp.combo_type, 'STOP_LOSS'); assert.equal(stp.time_in_force, 'GTC');
assert.equal(wbOrder('ABC', 'SHORT', 1, { type: 'stop_limit', stop: 10, limit: 9.9, tif: 'DAY' }).order_type, 'STOP_LOSS_LIMIT');

// Status words.
assert.equal(wbStatus('FILLED'), null); assert.equal(wbStatus('CANCELLED'), null); assert.equal(wbStatus('FAILED'), null);
assert.equal(wbStatus('PARTIAL_FILLED'), 'partially_filled'); assert.equal(wbStatus('PENDING'), 'new'); assert.equal(wbStatus('SUBMITTED'), 'accepted'); assert.equal(wbStatus('WHATEVER'), 'accepted');

// Open orders: the documented { data: [{ orders: [...] }] } shape, a combo pair, finished ones dropped.
const open = wbOrders({ data: [
  { client_order_id: 'a', combo_type: 'NORMAL', orders: [{ client_order_id: 'a', symbol: 'soxl', side: 'BUY', status: 'SUBMITTED', order_type: 'LIMIT', support_trading_session: 'ALL', time_in_force: 'DAY', total_quantity: '100', filled_quantity: '0', limit_price: '41.2', place_time: '1726745361658' }] },
  { client_combo_order_id: 'c', orders: [
    { client_order_id: 'tp', symbol: 'SOXL', side: 'SELL', status: 'SUBMITTED', order_type: 'LIMIT', time_in_force: 'GTC', total_quantity: '100', limit_price: '45' },
    { client_order_id: 'sl', symbol: 'SOXL', side: 'SELL', status: 'SUBMITTED', order_type: 'STOP_LOSS', time_in_force: 'GTC', total_quantity: '100', stop_price: '39.87' } ] },
  { orders: [{ client_order_id: 'done', symbol: 'SOXL', side: 'BUY', status: 'FILLED', order_type: 'MARKET' }] },
] });
assert.equal(open.length, 3);
assert.deepEqual(open[0], { id: 'a', symbol: 'SOXL', side: 'buy', qty: 100, filled: 0, type: 'limit', limit: 41.2, stop: null, tif: 'day', ext: true, status: 'accepted', at: new Date(1726745361658).toISOString() });
assert.equal(open[1].type, 'limit'); assert.equal(open[1].tif, 'gtc'); assert.equal(open[1].side, 'sell');
assert.equal(open[2].type, 'stop'); assert.equal(open[2].stop, 39.87); assert.equal(open[2].ext, false);
assert.equal(wbOrders([]).length, 0); assert.equal(wbOrders(null).length, 0);
// SHORT is a sell for the chart's lines.
assert.equal(wbOrders([{ client_order_id: 's', symbol: 'X', side: 'SHORT', status: 'PENDING', order_type: 'MARKET' }])[0].side, 'sell');

// Positions: documented fields; a short from a negative quantity or a side field; options skipped.
const pos = wbPositions([
  { position_id: '1', symbol: 'SOXL', quantity: '100', cost_price: '40', last_price: '41', unrealized_profit_loss: '100', instrument_type: 'EQUITY' },
  { position_id: '2', symbol: 'TSLA', quantity: '-10', cost_price: '400', last_price: '390', unrealized_profit_loss: '100', instrument_type: 'EQUITY' },
  { position_id: '3', symbol: 'NVDA', quantity: '5', position_side: 'SHORT', cost_price: '100', last_price: '100', instrument_type: 'EQUITY' },
  { position_id: '4', symbol: 'AAPL', quantity: '1', instrument_type: 'OPTION' },
  { position_id: '5', symbol: 'ZERO', quantity: '0', instrument_type: 'EQUITY' },
]);
assert.deepEqual(pos.map(p => [p.symbol, p.qty, p.side]), [['SOXL', 100, 'long'], ['TSLA', -10, 'short'], ['NVDA', -5, 'short']]);
assert.equal(pos[0].value, 4100); assert.equal(pos[0].plPct, 2.5); assert.equal(pos[1].value, -3900);

// Refusals read plainly.
assert.equal(wbError({ status: 417, data: { error_code: 'INSUFFICIENT_BUYING_POWER', message: 'Insufficient buying power' }, text: '' }), 'Webull: Insufficient buying power (INSUFFICIENT_BUYING_POWER)');
assert.equal(wbError({ status: 500, data: null, text: 'oops' }), 'Webull refused it (500)');

console.log('wbBroker: ok');
