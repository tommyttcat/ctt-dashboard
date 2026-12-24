// scripts/wbStopSpeed.test.mts — lib/broker/wbBroker: a stop right after a buy reuses the read just made instead of waiting on Webull's
// 2-reads-per-2-s limit, and never sizes itself from a read that misses new shares. Fake Webull + fake KV behind fetch: no network.
import assert from 'node:assert/strict';
process.env.KV_REST_API_URL = 'https://kv.test'; process.env.KV_REST_API_TOKEN = 'x';
process.env.WEBULL_APP_KEY = 'k'; process.env.WEBULL_APP_SECRET = 's'; process.env.WEBULL_MAX_ORDER_USD = '100000';
const kvs = new Map<string, string>([['wb_trade_acct_v1', JSON.stringify({ id: 'A1', tail: '0001' })]]);
const hits: Record<string, number[]> = {};
type O = { client_order_id: string; symbol: string; side: string; total_quantity: string; filled_quantity: string; order_type: string; stop_price?: string; limit_price?: string; status: string };
let pos: Record<string, number> = {}, orders: O[] = [], placed: Record<string, string>[] = [], moved: Record<string, string>[] = [], reads = 0, refused = 0, n = 0;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const J = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof u === 'object' && 'url' in u ? u.url : String(u));
  if (url.host === 'kv.test') {
    const run = (c: string[]) => { const [op, ...a] = c.map(String); switch (op.toLowerCase()) {
      case 'get': return kvs.get(a[0]) ?? null; case 'mget': return a.map(k => kvs.get(k) ?? null);
      case 'set': { const old = kvs.get(a[0]) ?? null; kvs.set(a[0], a[1]); return a.slice(2).some(z => z.toLowerCase() === 'get') ? old : 'OK'; } case 'mset': for (let i = 0; i < a.length; i += 2) kvs.set(a[i], a[i + 1]); return 'OK'; default: throw new Error(op); } };
    const b = JSON.parse(String(init?.body));
    return Array.isArray(b[0]) ? J(b.map((c: string[]) => ({ result: run(c) }))) : J({ result: run(b) });
  }
  assert.match(url.host, /webull/, 'nothing but the fakes');
  await sleep(40);
  const p = url.pathname, body = init?.body ? JSON.parse(String(init.body)) : null;
  if (/positions\/list|open-orders\/list|balances\/get/.test(p)) {
    const h = (hits[p] ??= []), now = Date.now();
    while (h.length && now - h[0] > 2000) h.shift();
    if (h.length >= 2) { refused++; return J({ error_code: 'TOO_MANY_REQUESTS' }, 429); }
    h.push(now); reads++;
    if (/positions/.test(p)) return J(Object.entries(pos).filter(([, q]) => q).map(([symbol, q]) => ({ symbol, quantity: String(q), cost_price: '37', last_price: '37.3', instrument_type: 'EQUITY' })));
    if (/open-orders/.test(p)) return J(orders);
    return J({ total_net_liquidation_value: '10000' });
  }
  if (/snapshots/.test(p)) return J([{ symbol: 'SOXL', price: '37.3', extend_hour_last_price: '37.3', pre_close: '44' }]);
  if (/orders\/place/.test(p)) {
    if (broke && body.new_orders[0].side === 'BUY') return J({ message: 'Buying power is insufficient' }, 417);
    for (const o of body.new_orders) {
      placed.push(o);
      if (String(o.order_type).startsWith('STOP')) orders.push({ client_order_id: `ord${String(++n).padStart(8, '0')}`, symbol: o.symbol, side: o.side, total_quantity: String(o.quantity), filled_quantity: '0', order_type: o.order_type, stop_price: o.stop_price, status: 'SUBMITTED' });
      else if (o.side === 'BUY') { const s = o.symbol, q = Number(o.quantity); setTimeout(() => { pos[s] = (pos[s] ?? 0) + q; }, fillMs); }
    }
    return J({ client_order_id: `ord${n}` });
  }
  if (/orders\/replace/.test(p)) { const m = body.modify_orders[0]; moved.push(m); const o = orders.find(x => x.client_order_id === m.client_order_id); if (!o) return J({ message: 'gone' }, 417); o.stop_price = m.stop_price; return J({}); }
  if (/orders\/cancel/.test(p)) { gone.push(body.client_order_id); orders = orders.filter(x => x.client_order_id !== body.client_order_id); return J({}); }
  if (/orders\/get/.test(p)) { const id = url.searchParams.get('client_order_id')!; return J(gone.includes(id) ? { client_order_id: id, status: 'CANCELLED', filled_quantity: '0' } : {}); }
  throw new Error(`unexpected ${p}`);
}) as typeof fetch;
const gone: string[] = [];
let fillMs = 150, broke = false;
const quiet = console.warn; console.warn = () => {}; console.error = () => {}; const log = console.log; console.log = () => {};
const { wbHotkey, wbSnapshot, wbReplace, wbOrders } = await import('../src/lib/broker/wbBroker.ts');
const reset = async (p: Record<string, number> = {}) => { await sleep(300); pos = p; orders = []; placed = []; moved = []; reads = refused = 0; for (const k of Object.keys(hits)) hits[k] = []; for (const k of [...kvs.keys()]) if (k !== 'wb_trade_acct_v1') kvs.delete(k); };
const buy = (qty: number) => wbHotkey({ symbol: 'SOXL', intent: 'buy', qty, price: 37.3, limit: true });
/** What the page does on Stop: its own read, then the order. */
const stopPress = async (at: number) => { const t = Date.now(); await wbSnapshot({ fast: true }).catch(() => null); const r = await wbHotkey({ symbol: 'SOXL', intent: 'sl', at, price: 37.3 }); return { r, ms: Date.now() - t }; };
const shares = () => Number(placed.at(-1)!.quantity);
void quiet;

// 1. Buy, the panel's read 2.5 s later, stop at once: no waiting, right size.
await reset(); await buy(75); await sleep(2500); await wbSnapshot(); await sleep(100);
let x = await stopPress(36.48);
assert.ok(x.r.ok, x.r.message); assert.equal(shares(), 75); assert.equal(placed.at(-1)!.side, 'SELL');
assert.ok(x.ms < 400, `stop after buy took ${x.ms} ms`); assert.equal(refused, 0);
log(`1 stop after a buy: ${x.ms} ms, ${refused} refused`);
// 2. The allowance is already used up (two other screens just read): still quick, from the read a moment old.
await reset({ SOXL: 75 }); await Promise.all([wbSnapshot(), wbSnapshot()]);
x = await stopPress(36.48); assert.ok(x.r.ok, x.r.message); assert.equal(shares(), 75); assert.ok(x.ms < 400, `crowded: ${x.ms} ms`);
log(`2 crowded out by two screens: ${x.ms} ms`);
// 3. Adding to 75 when the last read still says 75: the stop must cover 150, not 75.
await reset({ SOXL: 75 }); await wbSnapshot(); fillMs = 700; await buy(75); await sleep(300); await wbSnapshot({ fast: true }).catch(() => null); await sleep(500);
x = await stopPress(36.48); assert.ok(x.r.ok, x.r.message); assert.equal(shares(), 150, 'covers the added shares'); fillMs = 150;
log(`3 stop after an add covers ${shares()}`);
// 4. A resting add that fills between the read and the stop: live read, all shares.
await reset({ SOXL: 75 }); orders = [{ client_order_id: 'rest00000001', symbol: 'SOXL', side: 'BUY', total_quantity: '50', filled_quantity: '0', order_type: 'LIMIT', limit_price: '37', status: 'SUBMITTED' }];
await wbSnapshot(); pos = { SOXL: 125 }; orders = [];
x = await stopPress(36.48); assert.ok(x.r.ok, x.r.message); assert.equal(shares(), 125, 'covers the resting add');
log(`4 resting add filled: covers ${shares()}`);
// 5. Position closed since the read (its stop filled): the lone stop's move is refused and nothing new is sent.
await reset({ SOXL: 75 }); orders = [{ client_order_id: 'stop00000001', symbol: 'SOXL', side: 'SELL', total_quantity: '75', filled_quantity: '0', order_type: 'STOP_LOSS', stop_price: '36', status: 'SUBMITTED' }];
await wbSnapshot(); pos = {}; orders = [];
x = await stopPress(36.6); assert.equal(x.r.ok, false); assert.equal(placed.length, 0, 'no order on a flat account');
log(`5 already flat: ${x.r.message}`);
// 6. A short is never sized from an earlier read (a BUY stop on a closed short would open a position).
await reset({ SOXL: -75 }); await wbSnapshot(); pos = {};
x = await stopPress(38); assert.equal(x.r.ok, false); assert.equal(placed.length, 0);
log(`6 closed short: ${x.r.message}`);
// 7. An existing stop is moved, not doubled; a dragged line needs no read at all.
await reset({ SOXL: 75 }); orders = [{ client_order_id: 'stop00000001', symbol: 'SOXL', side: 'SELL', total_quantity: '75', filled_quantity: '0', order_type: 'STOP_LOSS', stop_price: '36', status: 'SUBMITTED' }];
await wbSnapshot(); x = await stopPress(36.6); assert.ok(x.r.ok, x.r.message); assert.equal(moved.length, 1); assert.equal(placed.length, 0);
const before = reads; const id = wbOrders(orders)[0].id; let t = Date.now(); await wbReplace(id, { stop: 36.83 }); t = Date.now() - t; await wbReplace(id, { stop: 36.93 });
assert.equal(reads, before, 'drags read nothing'); assert.equal(moved.length, 3); assert.equal(moved.at(-1)!.quantity, '75'); assert.ok(t < 200, `drag ${t} ms`);
log(`7 moved in ${x.ms} ms, a drag in ${t} ms`);
// 7b. A dragged stop stays exactly where it is dropped, nickels and dimes too (owner, 24 Dec 2026: MSTX dropped on 2.55 went to 2.53); ⇧P still avoids them.
await wbReplace(id, { stop: 36.95 }); assert.equal(Number(moved.at(-1)!.stop_price), 36.95); await wbReplace(id, { stop: 37 }); assert.equal(Number(moved.at(-1)!.stop_price), 37);
await sleep(2100); { const r = await wbHotkey({ symbol: 'SOXL', intent: 'sl', at: 37.1, price: 37.3, smart: { side: 'long' } }); assert.ok(r.ok, r.message); assert.equal(Number(moved.at(-1)!.stop_price), 37.08); }
log('7b dragged to 36.95 and 37.00: stayed there');
// 10. ⇧P with the stop on 40 of 75 shares: the shares change, the price doesn't; pressed again, the price moves (owner, 24 Dec 2026).
await reset({ SOXL: 75 }); orders = [{ client_order_id: 'stop00000010', symbol: 'SOXL', side: 'SELL', total_quantity: '40', filled_quantity: '0', order_type: 'STOP_LOSS', stop_price: '36', status: 'SUBMITTED' }];
let f = await wbHotkey({ symbol: 'SOXL', intent: 'sl', at: 36.6, price: 37.3, smart: { side: 'long' } });
assert.ok(f.ok && f.fixed, f.message); assert.deepEqual(gone, ['stop00000010']); assert.equal(placed.length, 1); assert.equal(shares(), 75); assert.equal(Number(placed[0].stop_price), 36);
await sleep(2100); f = await wbHotkey({ symbol: 'SOXL', intent: 'sl', at: 36.6, price: 37.3, smart: { side: 'long' } });
assert.ok(f.ok && !f.fixed, f.message); assert.equal(placed.length, 1); assert.equal(Number(moved.at(-1)!.stop_price), 36.58);
log('10 shares first, then the price');
// 9. Two quick buys: the first has filled, the second not yet, and only positions were re-read. The stop must cover both.
await reset(); await wbSnapshot(); fillMs = 500; await buy(75); fillMs = 1500; await buy(75); await sleep(700);
for (const k of Object.keys(hits)) hits[k] = [];   // room for this read, or the fake refuses it and the case never happens
await wbSnapshot({ orders: false }); await sleep(1100);
x = await stopPress(36.48); assert.ok(x.r.ok, x.r.message); assert.equal(shares(), 150, 'covers both buys'); fillMs = 150;
log(`9 two quick buys: covers ${shares()} in ${x.ms} ms`);
// 11. A buy Webull refuses, then a stop with the reads used up (24 Dec 2026: 0.8-1.5 s): quick, right size.
await reset({ SOXL: 75 }); orders = [{ client_order_id: 'stop00000011', symbol: 'SOXL', side: 'SELL', total_quantity: '75', filled_quantity: '0', order_type: 'STOP_LOSS', stop_price: '36', status: 'SUBMITTED' }];
await wbSnapshot(); broke = true; f = await buy(75); broke = false; assert.equal(f.ok, false); await wbSnapshot({ live: true });
x = await stopPress(36.58); assert.ok(x.r.ok, x.r.message); assert.equal(moved.length, 1); assert.equal(moved[0].quantity, '75'); assert.ok(x.ms < 400, `after a refused buy: ${x.ms} ms`);
log(`11 stop after a refused buy: ${x.ms} ms`);
// 12. Pressed again 2 s later with another screen reading: quick, and it knows the stop's new price (never moved back).
await sleep(300); await Promise.all([wbSnapshot({ live: true }).catch(() => null), wbSnapshot({ live: true }).catch(() => null)]);
const y = await wbSnapshot({ fast: true }); assert.equal(y.orders[0].stop, 36.58);
f = await wbHotkey({ symbol: 'SOXL', intent: 'sl', at: 36.5, price: 37.3, smart: { side: 'long' } }); assert.equal(f.ok, false, 'looser: left alone'); assert.match(f.message, /36\.58/);
x = await stopPress(36.83); assert.ok(x.r.ok, x.r.message); assert.equal(moved.length, 2); assert.ok(x.ms < 400, `second press: ${x.ms} ms`);
log(`12 second press: ${x.ms} ms`);
// 13. Bought 75 more, then a refused buy: the first buy's shares are still waited for.
await reset({ SOXL: 75 }); await wbSnapshot(); fillMs = 700; await buy(75); broke = true; await buy(75); broke = false; await sleep(800);
x = await stopPress(36.48); assert.ok(x.r.ok, x.r.message); assert.equal(shares(), 150, 'covers the add before the refused one'); fillMs = 150;
log(`13 add, refused add, stop: covers ${shares()}`);
// 14. A move Webull refuses is not believed: the next read is live.
await reset({ SOXL: 75 }); orders = [{ client_order_id: 'stop00000014', symbol: 'SOXL', side: 'SELL', total_quantity: '75', filled_quantity: '0', order_type: 'STOP_LOSS', stop_price: '36', status: 'SUBMITTED' }];
await wbSnapshot(); const keep = orders; orders = []; await wbReplace('stop00000014', { stop: 36.9 }).then(() => assert.fail('refused'), () => {}); orders = keep; for (const k of Object.keys(hits)) hits[k] = [];
assert.equal((await wbSnapshot({ fast: true })).orders[0].stop, 36);
log('14 a refused move is not believed');
// 8. KV down: exactly the old way (live reads, retried).
await reset({ SOXL: 75 }); const real = globalThis.fetch; globalThis.fetch = (async (u: string, i?: RequestInit) => (String(u).includes('kv.test') && !String(i?.body).includes('wb_trade_acct') ? J({ error: 'down' }, 500) : real(u, i))) as typeof fetch;
x = { r: await wbHotkey({ symbol: 'SOXL', intent: 'sl', at: 36.48, price: 37.3 }), ms: 0 }; assert.ok(x.r.ok, x.r.message); assert.equal(shares(), 75);
log('8 KV down: still sent, 75 shares');
log('wbStopSpeed ok'); process.exit(0);
