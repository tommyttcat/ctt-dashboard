/* scripts/broker.test.mts — what the Trade panel and hotkeys send to TradeStation (lib/broker/tsBroker), against a stand-in
 * broker. Nothing leaves this machine: every fetch is answered here, and an unknown address fails the test. */
import assert from 'node:assert/strict';

Object.assign(process.env, { KV_REST_API_URL: 'https://kv.test', KV_REST_API_TOKEN: 'x', TS_CLIENT_ID: 'id', TS_CLIENT_SECRET: 'secret' });
delete process.env.TS_ENV; delete process.env.TS_MAX_ORDER_USD;

const eq: (a: unknown, b: unknown) => void = assert.deepEqual;

// ---- the stand-in broker
type Row = Record<string, any>;
let held = 0, last = 50, orders: Row[] = [], sent: Row[] = [], hosts = new Set<string>(), refuse = '', refusePut = '', stickyCancel = 0, nextId = 1000;
const kvStore = new Map<string, unknown>();
const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
globalThis.fetch = (async (input: any, init: any = {}) => {
  const u = new URL(String(input?.url ?? input)), m = init.method ?? 'GET', body = init.body ? (() => { try { return JSON.parse(init.body); } catch { return init.body; } })() : null;
  if (u.host === 'kv.test') {
    const run = (c: any[]) => { const [cmd, k, v] = c; if (/get/i.test(cmd)) { const x = kvStore.get(k); return x == null ? null : Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64'); } if (/set/i.test(cmd)) kvStore.set(k, v); return 'OK'; };
    return json(Array.isArray(body?.[0]) ? body.map((c: any[]) => ({ result: run(c) })) : { result: run(body) });
  }
  if (u.host === 'signin.tradestation.com') return json({ access_token: 'a', expires_in: 1200 });
  if (!/tradestation\.com$/.test(u.host)) throw new Error(`unexpected address ${u}`);
  hosts.add(u.host);
  const p = u.pathname.replace('/v3', '');
  if (p === '/brokerage/accounts') return json({ Accounts: [{ AccountID: 'F1', AccountType: 'Futures' }, { AccountID: u.host.startsWith('sim') ? 'SIM1' : 'LIVE1', AccountType: 'Margin' }] });
  if (/\/positions$/.test(p)) return json({ Positions: held ? [{ Symbol: 'ABC', Quantity: String(held), LongShort: held > 0 ? 'Long' : 'Short', AveragePrice: '48', Last: String(last), MarketValue: '1', UnrealizedProfitLoss: '20', UnrealizedProfitLossPercent: '4', TodaysProfitLoss: '5' }] : [] });
  if (/\/balances$/.test(p)) return json({ Balances: [{ Equity: '10100', BuyingPower: '40000', CashBalance: '5000', TodaysProfitLoss: '100' }] });
  if (/\/bodbalances$/.test(p)) return json({ BODBalances: [{ BalanceDetail: { Equity: '10000' } }] });
  if (/\/orders$/.test(p) && m === 'GET') return json({ Orders: orders });
  if (p.startsWith('/marketdata/quotes/')) return json({ Quotes: [{ Last: String(last), Bid: String(last - 0.01), Ask: String(last + 0.01) }] });
  if (m === 'DELETE') { const id = p.split('/').pop(); if (stickyCancel-- > 0) return json({ OrderID: id }); orders = orders.filter(o => o.OrderID !== id); sent.push({ cancel: id }); return json({ OrderID: id }); }
  if (m === 'PUT' && refusePut) return json({ Error: 'FAILED', Message: refusePut }, 400);
  if (m === 'PUT') { sent.push({ replace: p.split('/').pop(), ...body }); return json({ OrderID: '1' }); }
  if (refuse) return json({ Errors: [{ Error: 'FAILED', Message: refuse }] });
  if (p === '/orderexecution/orders') { sent.push(body); return json({ Orders: [{ OrderID: String(nextId++), Message: 'ok' }] }); }
  if (p === '/orderexecution/ordergroups') { sent.push(body); return json({ Orders: body.Orders.map(() => ({ OrderID: String(nextId++) })) }); }
  throw new Error(`unexpected call ${m} ${p}`);
}) as any;

// ---- a fixed clock: Wednesday 2 Dec 2026
const RealDate = Date; let nowMs = 0;
class FakeDate extends RealDate { constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(nowMs); } static now() { return nowMs; } }
globalThis.Date = FakeDate as any;
const at = (etHour: number, min = 0) => { nowMs = RealDate.UTC(2026, 11, 2, etHour + 5, min); };
at(11);

kvStore.set('ts_auth_v1', JSON.stringify({ refresh: 'r' }));
const T = await import('../src/lib/broker/tsBroker');
const key = async (b: Row) => { sent = []; return T.tsHotkey({ symbol: 'ABC', price: last, qty: 10, ...b }); };
const order = (o: Row) => ({ OrderID: '77', Status: 'ACK', OrderType: 'Limit', LimitPrice: '55', Duration: 'GTC', Legs: [{ Symbol: 'ABC', BuyOrSell: 'Sell', QuantityOrdered: '100', ExecQuantity: '0' }], ...o });
const reset = () => { held = 0; last = 50; orders = []; refuse = ''; stickyCancel = 0; delete process.env.TS_ENV; delete process.env.TS_MAX_ORDER_USD; at(11); };

// ---- rules
eq(T.actionFor('buy', 0, 5), { action: 'BUY', opening: true });
eq(T.actionFor('sell', 10, 10), { action: 'SELL', opening: false });
eq(T.actionFor('buy', -10, 4), { action: 'BUYTOCOVER', opening: false });
eq(T.actionFor('sell', 0, 5), { action: 'SELLSHORT', opening: true });
assert.ok('error' in T.actionFor('sell', 10, 11) && 'error' in T.actionFor('buy', -10, 11));   // never flips through flat
assert.equal(T.capProblem('sim', null, true, 1000, 500), null);
assert.match(T.capProblem('live', null, true, 1, 1)!, /off until/);
assert.match(T.capProblem('live', 5000, true, 101, 50)!, /over your/);
assert.equal(T.capProblem('live', 5000, true, 100, 50), null);
assert.equal(T.capProblem('live', null, false, 9999, 500), null);                               // closing is never capped
assert.match(T.capProblem('live', 5000, true, 1, null)!, /No price/);
assert.equal(T.statusOf('FLL'), null); assert.equal(T.statusOf('ACK'), 'new'); assert.equal(T.statusOf('UCN'), 'pending_cancel'); assert.equal(T.statusOf('ZZZ'), 'accepted');
const d = 86_400_000, N = 100 * d;
eq(T.thinHistory([[N - 20 * d, 1], [N - 20 * d + 60_000, 2], [N - 1000, 3], [N, 4]], N).map(x => x[1]), [2, 3, 4]);

// ---- hotkeys, regular hours
let r = await key({ intent: 'buy' });
assert.ok(r.ok && r.message.startsWith('SIM · Buy 10 ABC at market'), r.message);
eq(sent, [{ AccountID: 'SIM1', Symbol: 'ABC', Quantity: '10', OrderType: 'Market', TradeAction: 'BUY', TimeInForce: { Duration: 'DAY' }, Route: 'Intelligent' }]);
await key({ intent: 'buy', limit: true }); assert.equal(sent[0].LimitPrice, '50.10'); assert.equal(sent[0].OrderType, 'Limit');   // buys reach 0.2% past the last price (owner, 15 Dec 2026)
held = 100; await key({ intent: 'sell', limit: true }); assert.equal(sent[0].LimitPrice, '49.97'); held = 0;                       // sells stay at 0.05%
held = 100; await key({ intent: 'sell' }); assert.equal(sent[0].TradeAction, 'SELL');
r = await key({ intent: 'sell', qty: 101 }); assert.ok(!r.ok && !sent.length);
held = -20; await key({ intent: 'buy' }); assert.equal(sent[0].TradeAction, 'BUYTOCOVER');
reset(); r = await key({ intent: 'buy', price: 45 }); assert.ok(!r.ok && /≠ TradeStation/.test(r.message) && !sent.length);   // stale chart price
r = await key({ intent: 'buy', price: undefined }); assert.ok(!r.ok && !sent.length);
r = await key({ intent: 'buy', qty: 0 }); assert.ok(!r.ok && !sent.length);
refuse = 'Not enough buying power'; r = await key({ intent: 'buy' }); assert.ok(!r.ok && r.message === 'Not enough buying power');

// ---- before the open / closed
reset(); at(8); await key({ intent: 'buy' }); assert.equal(sent[0].OrderType, 'Limit'); assert.equal(sent[0].TimeInForce.Duration, 'DYP');
at(21); r = await key({ intent: 'buy' }); assert.ok(!r.ok && /closed/i.test(r.message) && !sent.length);
r = await key({ intent: 'flatten' }); assert.ok(!r.ok && !sent.length);

// ---- flatten
reset(); held = 100; orders = [order({}), order({ OrderID: '78', Legs: [{ Symbol: 'XYZ', BuyOrSell: 'Buy', QuantityOrdered: '1' }] })];
r = await key({ intent: 'flatten', price: undefined });   // needs no chart price in hours
assert.ok(r.ok, r.message); eq(sent[0], { cancel: '77' }); assert.equal(sent[1].OrderType, 'Market'); assert.equal(sent[1].Quantity, '100'); assert.equal(orders.length, 1);   // XYZ untouched
held = -30; orders = []; await key({ intent: 'flatten' }); assert.equal(sent[0].TradeAction, 'BUYTOCOVER'); assert.equal(sent[0].Quantity, '30');
held = 0; r = await key({ intent: 'flatten' }); assert.ok(r.ok && /No ABC position/.test(r.message) && !sent.length);

// a stop that fills while the close is being sent is never sold twice
reset(); held = 100; orders = [order({ OrderType: 'StopMarket', StopPrice: '49' })];
{ const real = globalThis.fetch; globalThis.fetch = (async (i: any, init: any = {}) => { const res = await real(i, init); if ((init.method ?? 'GET') === 'DELETE') held = 0; return res; }) as any;
  r = await key({ intent: 'flatten' }); globalThis.fetch = real; assert.ok(/No ABC position/.test(r.message)); eq(sent, [{ cancel: '77' }]); }
// the 20-minute token is kept for the next server instance
assert.match(JSON.stringify(kvStore.get('ts_auth_v1')), /access/);

// ---- stop loss / take profit
reset(); held = 100;
// a stop placed or dragged by hand stays where it is put, round prices included (owner, 24 Dec 2026); ⇧P and ⇧X still step off them
await key({ intent: 'sl', at: 45 }); assert.equal(sent[0].OrderType, 'StopMarket'); assert.equal(sent[0].StopPrice, '45.00'); assert.equal(sent[0].TimeInForce.Duration, 'GTC');
r = await key({ intent: 'sl', at: 55 }); assert.ok(!r.ok && /below/.test(r.message) && !sent.length);
r = await key({ intent: 'tp', at: 45 }); assert.ok(!r.ok && /above/.test(r.message));
orders = [order({})]; r = await key({ intent: 'sl', at: 45 });
eq(sent[0], { cancel: '77' }); assert.equal(sent[1].Type, 'OCO'); eq(sent[1].Orders.map((o: Row) => [o.TradeAction, o.LimitPrice ?? o.StopPrice, o.Quantity]), [['SELL', '55.00', '100'], ['SELL', '45.00', '100']]);
orders = [order({})]; refuse = 'Rejected'; r = await key({ intent: 'sl', at: 45 }); assert.ok(!r.ok && /NO exit order/.test(r.message), r.message);   // says the position is unprotected
// ---- smart stop (chart ⇧P)
const smart = { side: 'long', names: ['VWAP'] };
reset(); held = 100; r = await key({ intent: 'sl', at: 45, smart }); assert.ok(r.ok, r.message); assert.equal(sent[0].StopPrice, '44.98');
r = await key({ intent: 'sl', at: 45, smart: { side: 'short' } }); assert.ok(!r.ok && /changed/.test(r.message));
reset(); held = 100; orders = [order({ OrderType: 'StopMarket', LimitPrice: undefined, StopPrice: '46' })];
r = await key({ intent: 'sl', at: 45, smart }); assert.ok(!r.ok && /already/.test(r.message) && !sent.length, r.message);   // looser: the old stop is not touched
r = await key({ intent: 'sl', at: 47, smart }); assert.ok(r.ok, r.message); eq(sent, [{ replace: '77', StopPrice: '46.98' }]);   // tighter: the same order, moved in one call
refusePut = 'no'; r = await key({ intent: 'sl', at: 47, smart }); refusePut = ''; assert.ok(r.ok, r.message); eq(sent[0], { cancel: '77' }); assert.equal(sent[1].OrderType, 'StopMarket'); assert.equal(sent[1].StopPrice, '46.98'); assert.equal(sent[1].Quantity, '100'); assert.equal(sent.length, 2);   // refused: the old way
// not the whole position, or a target beside it: cancelled and sent again for all of it
reset(); held = 150; orders = [order({ OrderType: 'StopMarket', LimitPrice: undefined, StopPrice: '46' })]; r = await key({ intent: 'sl', at: 47, smart }); eq(sent[0], { cancel: '77' }); assert.equal(sent[1].Quantity, '150');
// ⇧P with the stop on 100 of 150 shares: only the shares change, the price stays at 46 (owner, 24 Dec 2026); the next press moves it. A dragged line still moves.
assert.equal(sent[1].StopPrice, '46.00'); assert.equal(r.fixed, true); assert.ok(/shares only \(was 100\)/.test(r.message), r.message);
reset(); held = 150; orders = [order({ OrderType: 'StopMarket', LimitPrice: undefined, StopPrice: '46' })]; r = await key({ intent: 'sl', at: 46, smart }); assert.ok(r.ok && sent[1].Quantity === '150' && sent[1].StopPrice === '46.00', r.message);
reset(); held = 150; orders = [order({ OrderType: 'StopMarket', LimitPrice: undefined, StopPrice: '46' })]; r = await key({ intent: 'sl', at: 47 }); assert.ok(r.ok && !r.fixed && sent[1].Quantity === '150' && sent[1].StopPrice === '47.00', r.message);
reset(); held = 100; orders = [order({ OrderType: 'StopMarket', LimitPrice: undefined, StopPrice: '46' }), order({ OrderID: '78' })]; r = await key({ intent: 'sl', at: 47, smart }); assert.equal(sent.filter(x => x.cancel).length, 2); assert.equal(sent[2].Type, 'OCO');

reset(); held = 100; await key({ intent: 'stop', stop: 47 }); assert.equal(sent[0].TradeAction, 'SELL'); assert.equal(sent[0].Quantity, '100');
reset(); await key({ intent: 'stop', stop: 52 }); assert.equal(sent[0].TradeAction, 'BUY'); assert.equal(sent[0].Quantity, '10');

// ---- ticket, move, cancel
reset(); await (async () => { sent = []; await T.tsPlace({ symbol: 'ABC', side: 'buy', qty: 5, type: 'stop_limit', limit: 52, stop: 51.5, tif: 'gtc' }); })();
eq([sent[0].OrderType, sent[0].LimitPrice, sent[0].StopPrice, sent[0].TimeInForce.Duration], ['StopLimit', '52.00', '51.50', 'GTC']);
await assert.rejects(T.tsPlace({ symbol: 'ABC', side: 'buy', qty: 1.5, type: 'market' }));
sent = []; await T.tsReplace('77', { limit: 54.5 }); eq(sent, [{ replace: '77', LimitPrice: '54.50' }]);

// ---- the panel
reset(); held = 100; orders = [order({}), order({ OrderID: '79', Status: 'FLL' })];
const snap = await T.tsSnapshot();
assert.equal(snap.env, 'sim'); assert.equal(snap.account.equity, 10100); assert.equal(snap.account.lastEquity, 10000); assert.equal(snap.positions[0].qty, 100);
eq(snap.orders.map(o => [o.id, o.side, o.type, o.limit, o.tif]), [['77', 'sell', 'limit', 55, 'gtc']]);
eq([...hosts], ['sim-api.tradestation.com']);   // not one call to the live address so far

// ---- live
process.env.TS_ENV = 'live'; held = 0; orders = [];
r = await key({ intent: 'buy' }); assert.ok(!r.ok && /TS_MAX_ORDER_USD/.test(r.message) && !sent.length);
process.env.TS_MAX_ORDER_USD = '$400'; r = await key({ intent: 'buy' }); assert.ok(!r.ok && /over your \$400/.test(r.message) && !sent.length);
process.env.TS_MAX_ORDER_USD = '600'; r = await key({ intent: 'buy' }); assert.ok(r.ok && r.message.startsWith('LIVE · ')); assert.equal(sent[0].AccountID, 'LIVE1');   // its own account, not SIM1
r = await key({ intent: 'stop', stop: 70 }); assert.ok(!r.ok && !sent.length);
await assert.rejects(T.tsPlace({ symbol: 'ABC', side: 'buy', qty: 100, type: 'market' }), /order limit/);
held = 1000; r = await key({ intent: 'flatten' }); assert.ok(r.ok && sent[0].Quantity === '1000');   // getting out is never capped
// A smart stop on the live account: a stop on what is held, never capped, never an entry.
held = 100; orders = []; r = await key({ intent: 'sl', at: 45, smart }); assert.ok(r.ok && r.message.startsWith('LIVE · '), r.message);
assert.equal(sent[0].StopPrice, '44.98'); assert.equal(sent[0].TradeAction, 'SELL'); assert.equal(sent[0].AccountID, 'LIVE1');
orders = [order({ OrderType: 'StopMarket', LimitPrice: undefined, StopPrice: '46' })]; r = await key({ intent: 'sl', at: 45, smart }); assert.ok(!r.ok && /already/.test(r.message) && !sent.length);
orders = []; held = 0; r = await key({ intent: 'sl', at: 45, smart }); assert.ok(!r.ok && !sent.length);
held = 0; r = await key({ intent: 'buy', qty: 1, smart }); assert.ok(!r.ok && !sent.length);
// A fresh buy fill TradeStation's positions list hasn't posted yet is shown from the fill (pendingLongs); exits and old buys never.
{
  const now = Date.parse('2026-12-09T20:48:50Z');
  const f = (act: string, q: number, p: number, at: string, st = 'FLL') => ({ Status: st, FilledPrice: String(p), ClosedDateTime: at, Legs: [{ Symbol: 'SOXL', BuyOrSell: act, ExecQuantity: String(q) }] });
  eq(T.pendingLongs([f('Buy', 200, 33.7, '2026-12-09T20:48:47Z')], new Set(), now), [{ symbol: 'SOXL', qty: 200, avg: 33.7, ageMs: 3000 }]);
  eq(T.pendingLongs([f('Buy', 200, 33.7, '2026-12-09T20:48:47Z')], new Set(['SOXL']), now), []);   // the list has it: nothing added
  eq(T.pendingLongs([f('Buy', 200, 33.7, '2026-12-09T20:48:47Z'), f('Sell', 200, 33.9, '2026-12-09T20:48:49Z')], new Set(), now), []);   // in and out
  eq(T.pendingLongs([f('Buy', 200, 33.7, '2026-12-09T20:47:00Z')], new Set(), now), []);   // too old to be a lag: no guess
  eq(T.pendingLongs([f('Buy', 200, 33.7, '2026-12-09T20:47:00Z'), f('Sell', 200, 33.9, '2026-12-09T20:47:30Z'), f('Buy', 100, 34, '2026-12-09T20:48:45Z'), f('Buy', 100, 34.2, '2026-12-09T20:48:48Z')], new Set(), now), [{ symbol: 'SOXL', qty: 200, avg: 34.1, ageMs: 2000 }]);
  eq(T.pendingLongs([f('SellShort', 200, 33.7, '2026-12-09T20:48:47Z'), f('Buy', 200, 33.7, '2026-12-09T20:48:47Z', 'ACK')], new Set(), now), []);   // shorts and working orders: never
}
// A stop pressed before TradeStation's positions list posts a fresh buy: placed on the fill's shares (10 Dec 2026). Exits only.
{
  const fill = (act: string, q: number, agoMs: number) => ({ OrderID: String(500 + q), Status: 'FLL', OrderType: 'Limit', FilledPrice: '49.9', ClosedDateTime: new RealDate(Date.now() - agoMs).toISOString(), Legs: [{ Symbol: 'ABC', BuyOrSell: act, QuantityOrdered: String(q), ExecQuantity: String(q) }] });
  held = 0; orders = [fill('Buy', 100, 5_000)];
  r = await key({ intent: 'sl', at: 45 }); assert.ok(r.ok && /posting the fill/.test(r.message), r.message);
  eq([sent[0].TradeAction, sent[0].Quantity, sent[0].OrderType], ['SELL', '100', 'StopMarket']);
  r = await key({ intent: 'sl', at: 45, smart }); assert.ok(r.ok, r.message);
  orders = [fill('Buy', 100, 9_000), fill('Sell', 60, 3_000)]; r = await key({ intent: 'sl', at: 45 }); assert.ok(!r.ok && /No ABC position/.test(r.message) && !sent.length);   // sold since: no guess
  orders = [fill('Buy', 100, 120_000)]; r = await key({ intent: 'sl', at: 45 }); assert.ok(!r.ok && !sent.length);   // too old to be a lag
  orders = [fill('Buy', 100, 5_000)]; r = await key({ intent: 'flatten' }); assert.ok(/No ABC position/.test(r.message) && !sent.length);   // flatten still reads TradeStation's positions only
  orders = []; held = 0;
}
// Fills for the panel's exit-lag correction: last 60 s only, buy-to-cover counts as a buy, working orders never.
{
  const now = Date.now(), f = (id: string, act: string, agoMs: number, st = 'FLL') => ({ OrderID: id, Status: st, ClosedDateTime: new RealDate(now - agoMs).toISOString(), Legs: [{ Symbol: 'ABC', BuyOrSell: act, ExecQuantity: '100' }] });
  eq(T.recentFills([f('1', 'Sell', 2_000), f('2', 'BuyToCover', 3_000), f('3', 'Sell', 90_000), f('4', 'Sell', 1_000, 'ACK')], now).map(x => [x.id, x.side]), [['1', 'sell'], ['2', 'buy']]);
}
console.log('broker: ok');
process.exit(0);
