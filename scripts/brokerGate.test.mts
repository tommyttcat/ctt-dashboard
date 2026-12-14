// scripts/brokerGate.test.mts — lib/chart/brokerSel brokerFetch: Webull reads wait for orders, stay 2 s apart, share an answer.
import assert from 'node:assert/strict';
const calls: { url: string; method: string; at: number }[] = [];
const t0 = Date.now();
globalThis.fetch = (async (url: string, init?: RequestInit) => {
  calls.push({ url, method: init?.method ?? 'GET', at: Date.now() - t0 });
  await new Promise(r => setTimeout(r, init?.method === 'POST' ? 600 : 50));
  return new Response(JSON.stringify({ ok: 1 }), { status: 200 });
}) as typeof fetch;
const { brokerFetch } = await import('../src/lib/chart/brokerSel.ts');
const R = '/api/admin/broker?b=wb', H = '/api/admin/broker/hotkey?b=wb';
// TradeStation passes straight through.
await brokerFetch('/api/admin/broker');
// Read, then two more reads at once (share one), then an order with a read behind it.
const a = brokerFetch(R);
await new Promise(r => setTimeout(r, 100));
const [b, c] = [brokerFetch(R), brokerFetch(R)];   // 0.1 s after a: wait for 2 s, share one read
const o = brokerFetch(H, { method: 'POST', body: '{}' });
const d = brokerFetch(R + '&x=1');
const rs = await Promise.all([a, b, c, o, d]);
for (const r of rs) assert.deepEqual(await r.json(), { ok: 1 });   // every caller can read its own body
const wb = calls.filter(x => x.url.includes('b=wb'));
const reads = wb.filter(x => x.method === 'GET'), order = wb.find(x => x.method === 'POST')!;
console.log(wb.map(x => `${x.method} ${x.url.replace('/api/admin/broker', '')} @${x.at}ms`).join('\n'));
assert.equal(reads.length, 3, 'b and c share one read');
assert.ok(order.at < 200, 'order goes at once (sent at ~100 ms)');
for (let i = 1; i < reads.length; i++) assert.ok(reads[i].at - reads[i - 1].at >= 1990, 'reads 2 s apart');
assert.ok(reads[1].at >= order.at + 600, 'no read while the order is out');
// Nothing left waiting: a later read is a new one.
await new Promise(r => setTimeout(r, 2100)); await brokerFetch(R);
assert.equal(calls.filter(x => x.url === R).length, 3, 'a later read goes out again');
console.log('brokerGate ok');
