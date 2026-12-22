// scripts/wbShare.test.mts — lib/broker/wbBroker wbSnapshot: several devices refreshing at once. One refused part keeps the others, a read a
// moment old is shared, and nothing from before an order or a fill is passed off as new. Fake Webull + fake KV behind fetch: no network.
import assert from 'node:assert/strict';
import { FillWatch } from '../src/lib/chart/fills.ts';
process.env.KV_REST_API_URL = 'https://kv.test'; process.env.KV_REST_API_TOKEN = 'x';
process.env.WEBULL_APP_KEY = 'k'; process.env.WEBULL_APP_SECRET = 's'; process.env.WEBULL_MAX_ORDER_USD = '100000';
const kvs = new Map<string, string>(), H: Record<string, number[]> = {};
let qty = 75, refuse: RegExp | null = null, asked = 0, refused = 0, cmds = 0, kvDown = false, orders: Record<string, string>[] = [];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const J = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof u === 'object' && 'url' in u ? u.url : String(u));
  if (url.host === 'kv.test') {
    const run = (c: string[]) => { cmds++; const [op, ...a] = c.map(String); if (kvDown && a[0] !== 'wb_trade_acct_v1') return { error: 'down' }; switch (op.toLowerCase()) {
      case 'get': return { result: kvs.get(a[0]) ?? null }; case 'mget': return { result: a.map(k => kvs.get(k) ?? null) };
      case 'set': kvs.set(a[0], a[1]); return { result: 'OK' }; case 'mset': for (let i = 0; i < a.length; i += 2) kvs.set(a[i], a[i + 1]); return { result: 'OK' }; default: throw new Error(op); } };
    const b = JSON.parse(String(init?.body));
    return Array.isArray(b[0]) ? J(b.map(run)) : (r => J(r, 'error' in r ? 400 : 200))(run(b));
  }
  assert.match(url.host, /webull/); await sleep(40);
  const p = url.pathname;
  if (/positions\/list|open-orders\/list|balances\/get/.test(p)) {
    asked++;
    const h = (H[p] ??= []), now = Date.now(); while (h.length && now - h[0] > 2000) h.shift();
    if (h.length >= 2 || refuse?.test(p)) { refused++; return J({ error_code: 'TOO_MANY_REQUESTS' }, 429); }
    h.push(now);
    if (/positions/.test(p)) return J(qty ? [{ symbol: 'SOXL', quantity: String(qty), cost_price: '37', last_price: '37.3', instrument_type: 'EQUITY' }] : []);
    return /open-orders/.test(p) ? J(orders) : J({ total_net_liquidation_value: '10000', total_cash_balance: '5000' });
  }
  if (/orders\/cancel/.test(p)) { orders = []; return J({}); }
  throw new Error(p);
}) as typeof fetch;
const log = console.log; console.log = console.warn = console.error = () => {};
const { wbSnapshot, wbCancel } = await import('../src/lib/broker/wbBroker.ts');
type Snap = Awaited<ReturnType<typeof wbSnapshot>> & { ageMs?: number };
const snap = (o = {}) => wbSnapshot(o) as Promise<Snap>;
const room = () => { for (const k of Object.keys(H)) H[k] = []; };
const reset = () => { kvs.clear(); kvs.set('wb_trade_acct_v1', JSON.stringify({ id: 'A1', tail: '0001' })); room(); qty = 75; refuse = null; asked = refused = cmds = 0; kvDown = false; orders = [{ client_order_id: 'stop00000001', symbol: 'SOXL', side: 'SELL', total_quantity: '75', filled_quantity: '0', order_type: 'STOP_LOSS', stop_price: '36', status: 'SUBMITTED' }]; };

// Three devices for 16 s: a refresh each every 4 s (four times the real pace), all at once in one round, plus three reads after an order.
reset(); let screens = 0, lost = 0;
const one = async (o = {}) => { screens++; await snap(o).catch(() => { lost++; }); };
const t0 = Date.now(), jobs: Promise<void>[] = [];
for (const [at, o] of [[0], [100], [200], [4000], [5300], [6600], [8000, { live: true }], [8400], [8800], [9200, { live: true }], [12000], [12050], [12100], [15000], [15600], [16000]] as [number, object?][]) jobs.push(sleep(at - (Date.now() - t0)).then(() => one(o)));
await Promise.all(jobs);
log(`three devices: ${screens} screen refreshes, ${asked} Webull reads, ${refused} refused by Webull, ${lost} refreshes lost, ${cmds} KV commands`);
if (process.env.ONLY_COUNT) process.exit(0);
assert.equal(lost, 0);

reset(); await snap(); await sleep(2100); refuse = /balances/; await sleep(8000);
let s = await snap({ live: true }); assert.equal(s.positions.length, 1); assert.equal(s.account.equity, 10000); log('1 balance refused: positions and orders still fresh');
reset(); refuse = /balances/; s = await snap(); assert.ok(s.account); assert.equal(s.positions[0].qty, 75); log('2 balance never read: the rest still shows');
reset(); await snap(); room(); await sleep(300); qty = 0; s = await snap({ live: true }); assert.equal(s.positions.length, 0); assert.equal(s.ageMs, 0); log('3 after a fill (live): asked anew, flat');
reset(); await snap(); await sleep(1500); qty = 0; refuse = /positions/; s = await snap({ live: true });
assert.ok((s.ageMs ?? 0) >= 1400, `age ${s.ageMs}`);
{ const w = new FillWatch(), now = Date.now(); w.all([{ symbol: 'SOXL', qty: 75 }], now - 9000); assert.ok(w.stream('SOXL', 0, now - 500)); assert.deepEqual(w.all(s.positions, now + 5000 - (s.ageMs ?? 0) - 5000), []); } log(`4 refused after a fill: marked ${s.ageMs} ms old, no false alert`);
reset(); await snap(); await wbCancel('stop00000001'); room(); refuse = /open-orders/; await assert.rejects(snap({ live: true })); log('5 just after a cancel: never the old order list');
refuse = null; room(); s = await snap(); assert.equal(s.orders.length, 0); log('6 and the next plain read does not share the one from before it');
reset(); kvDown = true; s = await snap(); assert.equal(s.positions[0].qty, 75); log('7 KV down: reads Webull as before');
log('wbShare ok'); process.exit(0);
