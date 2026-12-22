// scripts/wbFlatten.test.mts — lib/broker/wbBroker: Flatten and peels with a stop working. Quick when Webull confirms the stop was cancelled
// unfilled; never more shares than are held, never sent twice without a refusal. Fake Webull + fake KV behind fetch: no network.
import assert from 'node:assert/strict';
const RealDate = Date, at = (iso: string) => { const off = RealDate.parse(iso) - RealDate.now(); globalThis.Date = class extends RealDate { constructor(...a: unknown[]) { if (a.length) super(...(a as [string])); else super(RealDate.now() + off); } static now() { return RealDate.now() + off; } } as DateConstructor; };
at('2026-12-22T15:00:00Z');   // 10:00 ET on a trading day: market orders
process.env.KV_REST_API_URL = 'https://kv.test'; process.env.KV_REST_API_TOKEN = 'x';
process.env.WEBULL_APP_KEY = 'k'; process.env.WEBULL_APP_SECRET = 's'; process.env.WEBULL_MAX_ORDER_USD = '100000';
const kvs = new Map<string, string>();
type O = { client_order_id: string; symbol: string; side: string; total_quantity: string; filled_quantity: string; order_type: string; stop_price?: string; limit_price?: string; status: string };
type Sent = { side: string; quantity: string; order_type: string; stop_price?: string };
const H: Record<string, number[]> = {};
let pos: Record<string, number> = {}, book: O[] = [], sent: Sent[] = [], n = 0;
let cancelMs = 60, freeMs = 0, onCancel: ((o: O) => void) | null = null, detail = true, fillMs = 80, placeFails: 'hang' | 500 | null = null, held = 0;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const J = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { 'Content-Type': 'application/json' } });
const live = (o: O) => !['CANCELLED', 'FILLED', 'FAILED'].includes(o.status);
globalThis.fetch = (async (u: string | URL | Request, init?: RequestInit) => {
  const url = new URL(typeof u === 'object' && 'url' in u ? u.url : String(u));
  if (url.host === 'kv.test') {
    const run = (c: string[]) => { const [op, ...a] = c.map(String); switch (op.toLowerCase()) {
      case 'get': return kvs.get(a[0]) ?? null; case 'mget': return a.map(k => kvs.get(k) ?? null);
      case 'set': kvs.set(a[0], a[1]); return 'OK'; case 'mset': for (let i = 0; i < a.length; i += 2) kvs.set(a[i], a[i + 1]); return 'OK'; default: throw new Error(op); } };
    const b = JSON.parse(String(init?.body));
    return Array.isArray(b[0]) ? J(b.map((c: string[]) => ({ result: run(c) }))) : J({ result: run(b) });
  }
  assert.match(url.host, /webull/, 'nothing but the fakes');
  await sleep(40);
  const p = url.pathname, body = init?.body ? JSON.parse(String(init.body)) : null;
  if (/positions\/list|open-orders\/list|balances\/get/.test(p)) {
    const h = (H[p] ??= []), now = Date.now(); while (h.length && now - h[0] > 2000) h.shift();
    if (h.length >= 2) return J({ error_code: 'TOO_MANY_REQUESTS' }, 429);
    h.push(now);
    if (/positions/.test(p)) return J(Object.entries(pos).filter(([, q]) => q).map(([symbol, q]) => ({ symbol, quantity: String(q), cost_price: '37', last_price: '37.3', instrument_type: 'EQUITY' })));
    return /open-orders/.test(p) ? J(book.filter(live).map(o => ({ ...o }))) : J({ total_net_liquidation_value: '10000' });
  }
  if (/snapshots/.test(p)) return J([{ symbol: 'SOXL', price: '37.3', extend_hour_last_price: '37.3', pre_close: '44' }]);
  if (/orders\/get/.test(p)) { const o = book.find(x => x.client_order_id === url.searchParams.get('client_order_id')); return detail && o ? J({ client_order_id: o.client_order_id, combo_type: 'NORMAL', orders: [{ ...o }] }) : J({ error_code: 'TOO_MANY_REQUESTS' }, 429); }
  if (/orders\/cancel/.test(p)) { const o = book.find(x => x.client_order_id === body.client_order_id)!; held = Number(o.total_quantity); setTimeout(() => { if (onCancel) onCancel(o); else o.status = 'CANCELLED'; setTimeout(() => { held = 0; }, freeMs); }, cancelMs); return J({}); }
  if (/orders\/place/.test(p)) {
    const o = body.new_orders[0] as Sent & { symbol: string }, q = Number(o.quantity), have = pos[o.symbol] ?? 0;
    if (placeFails) { sent.push(o); if (placeFails === 500) return J({ message: 'oops' }, 500); throw new Error('no answer'); }
    if (o.side === 'SELL' && q > have - held) return J({ message: 'Insufficient shares', error_code: 'NO_SHARES' }, 417);
    sent.push(o);
    if (o.order_type.startsWith('STOP')) book.push({ client_order_id: `new${++n}`, symbol: o.symbol, side: o.side, total_quantity: String(q), filled_quantity: '0', order_type: o.order_type, stop_price: o.stop_price, status: 'SUBMITTED' });
    else setTimeout(() => { pos[o.symbol] = (pos[o.symbol] ?? 0) + (o.side === 'BUY' ? q : -q); }, fillMs);
    return J({ client_order_id: `c${n}` });
  }
  throw new Error(`unexpected ${p}`);
}) as typeof fetch;
const log = console.log; console.log = console.warn = console.error = () => {};
const { wbHotkey } = await import('../src/lib/broker/wbBroker.ts');
const ORD = (side: string, q: number, id = 'stop1'): O => ({ client_order_id: id, symbol: 'SOXL', side, total_quantity: String(q), filled_quantity: '0', order_type: 'STOP_LOSS', stop_price: side === 'SELL' ? '36' : '39', status: 'SUBMITTED' });
const reset = async (q: number, o: O[]) => { await sleep(200); pos = q ? { SOXL: q } : {}; book = o; sent = []; held = 0; cancelMs = 60; freeMs = 0; onCancel = null; detail = true; fillMs = 80; placeFails = null; for (const k of Object.keys(H)) H[k] = []; kvs.clear(); kvs.set('wb_trade_acct_v1', JSON.stringify({ id: 'A1', tail: '0001' })); };
const press = async (b: Record<string, unknown>) => { const t = Date.now(); const r = await wbHotkey({ symbol: 'SOXL', price: 37.3, ...b }); return { r, ms: Date.now() - t }; };
const FLAT = { intent: 'flatten' }, P50 = { intent: 'peel', pct: 50 };
const only = process.env.ONLY_TIME;   // the before / after comparison
let x: Awaited<ReturnType<typeof press>>;

await reset(75, [ORD('SELL', 75)]); x = await press(FLAT);
log(`1 flatten with a stop: ${x.ms} ms · ${x.r.message}`); assert.ok(x.r.ok); assert.deepEqual(sent.map(o => [o.side, o.quantity]), [['SELL', '75']]);
await reset(75, [ORD('SELL', 75)]); const y = await press(P50);
log(`2 peel 50% with a stop: ${y.ms} ms · ${y.r.message}`); assert.ok(y.r.ok); assert.deepEqual(sent.map(o => [o.side, o.quantity, o.stop_price ?? '']), [['SELL', '40', ''], ['SELL', '35', '36.00']]);
if (only) process.exit(0);
assert.ok(x.ms < 700, `flatten ${x.ms}`); assert.ok(y.ms < 900, `peel ${y.ms}`);

await reset(75, [ORD('SELL', 75)]); onCancel = o => { o.status = 'FILLED'; o.filled_quantity = '75'; pos = {}; };
x = await press(FLAT); assert.ok(x.r.ok); assert.equal(sent.length, 0); log(`3 stop filled as it was cancelled: nothing sent · ${x.r.message}`);
await reset(75, [ORD('SELL', 75)]); onCancel = o => { o.status = 'CANCELLED'; o.filled_quantity = '25'; pos = { SOXL: 50 }; };
x = await press(FLAT); assert.deepEqual(sent.map(o => o.quantity), ['50']); log('4 stop part-filled: sells the 50 left');
await reset(75, [ORD('SELL', 75)]); detail = false; x = await press(FLAT); assert.ok(x.r.ok); assert.deepEqual(sent.map(o => o.quantity), ['75']); log(`5 no status answer: the old way, ${x.ms} ms`);
await reset(75, [ORD('SELL', 75)]); freeMs = 500; x = await press(FLAT); assert.ok(x.r.ok, x.r.message); assert.deepEqual(sent.map(o => o.quantity), ['75']); log(`6 shares freed 0.5 s late: refused once, then sold, ${x.ms} ms`);
await reset(75, [ORD('SELL', 75)]); freeMs = 500; x = await press(P50); assert.ok(x.r.ok, x.r.message); assert.deepEqual(sent.map(o => o.quantity), ['40', '35']); log(`7 same for a peel, ${x.ms} ms`);
await reset(-75, [ORD('BUY', 75)]); x = await press(FLAT); assert.deepEqual(sent.map(o => [o.side, o.quantity]), [['BUY', '75']]); log(`8 short: covers 75, ${x.ms} ms`);
await reset(-75, [ORD('BUY', 75)]); onCancel = o => { o.status = 'FILLED'; o.filled_quantity = '75'; pos = {}; };
x = await press(FLAT); assert.equal(sent.length, 0, 'a BUY here would open a position'); log('9 short whose stop filled: nothing sent');
await reset(75, [ORD('SELL', 75)]); fillMs = 700; await press({ intent: 'buy', qty: 75 }); sent = []; x = await press(FLAT);
assert.deepEqual(sent.map(o => o.quantity), ['150']); log(`10 flatten right after adding: sells all 150, ${x.ms} ms`);
await reset(75, [ORD('SELL', 40), ORD('SELL', 35, 'stop2')]); onCancel = o => { if (o.client_order_id === 'stop2') { o.status = 'FILLED'; o.filled_quantity = '35'; pos = { SOXL: 40 }; } else o.status = 'CANCELLED'; };
x = await press(FLAT); assert.deepEqual(sent.map(o => o.quantity), ['40']); log('11 two stops, one filled: sells the 40 left');
await reset(75, [ORD('SELL', 75)]); onCancel = o => { o.status = 'FILLED'; o.filled_quantity = '75'; pos = {}; };
x = await press(P50); assert.equal(x.r.ok, false); assert.equal(sent.length, 0); log(`12 peel, stop filled: ${x.r.message}`);
for (const f of ['hang', 500] as const) { await reset(75, [ORD('SELL', 75)]); placeFails = f; x = await press(FLAT); assert.equal(x.r.ok, false); assert.equal(sent.length, 1, 'never twice without a refusal'); }
log('13 no answer / server error: sent once, said so');
await reset(75, []); x = await press(FLAT); assert.deepEqual(sent.map(o => o.quantity), ['75']); log(`14 no stop working: ${x.ms} ms`);
await reset(0, []); x = await press(FLAT); assert.ok(x.r.ok); assert.equal(sent.length, 0); log(`15 nothing held: ${x.r.message}`);
log('wbFlatten ok'); process.exit(0);
