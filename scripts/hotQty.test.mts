/* scripts/hotQty.test.mts — hotkey shares per chart window (lib/chart/hotQty). */
import assert from 'node:assert/strict';
const m = new Map<string, string>();
Object.assign(globalThis, { window: globalThis, localStorage: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } } });
const { getQty, setQty } = await import('../src/lib/chart/hotQty');
m.set('ctt_trade_qty', '100');
assert.equal(getQty('a'), '100', 'a new window starts from the old count');
setQty('a', '250'); setQty('b', '40');
assert.equal(getQty('a'), '250'); assert.equal(getQty('b'), '40'); assert.equal(getQty('c'), '100', 'the others are untouched');
assert.equal(getQty(), '100', 'the phone keeps its own');
setQty('a', ''); assert.equal(getQty('a'), '', 'cleared stays cleared: no order without a count');
for (let i = 0; i < 200; i++) setQty(`w${i}`, '1'); assert.equal(Object.keys(JSON.parse(m.get('ctt_trade_qty_by')!)).length, 80);
m.set('ctt_trade_qty_by', '{bad'); assert.equal(getQty('a'), '100'); m.set('ctt_trade_qty_by', '{"a":"-5"}'); assert.equal(getQty('a'), '100');
console.log('hot qty: ok');
