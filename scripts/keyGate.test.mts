// scripts/keyGate.test.mts — hotkeys off on News / Trading Desk, and the Desk plan kept for the chart. npx tsx scripts/keyGate.test.mts
import assert from 'node:assert/strict';
import { gateKey, type KeyLike } from '../src/lib/chart/keyGate';
import { livePlans } from '../src/lib/chart/deskPlan';

const body = { tagName: 'BODY', dataset: {} }, input = { tagName: 'INPUT', dataset: {} }, trade = { tagName: 'INPUT', dataset: { hotkeys: 'pass' } };
const k = (key: string, o: Partial<Record<'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey', boolean>> & { code?: string; on?: object } = {}) =>
  gateKey({ key, code: o.code ?? '', shiftKey: !!o.shiftKey, ctrlKey: !!o.ctrlKey, metaKey: !!o.metaKey, altKey: !!o.altKey, target: (o.on ?? body) as unknown as KeyLike['target'] });

/* Every order key is stopped, from the page and from the Trade panel's own boxes. */
for (const key of ['B', 'S', 'F', 'X', 'L', 'P', 'T', 'Q', 'b']) for (const on of [body, trade]) assert.equal(k(key, { shiftKey: true, on }), 'trade', key);
for (const on of [body, trade]) assert.equal(k('!', { shiftKey: true, code: 'Digit1', on }), 'trade', 'peel');
for (const on of [body, trade, input]) assert.equal(k('2', { ctrlKey: true, code: 'Digit2', on }), 'trade', 'broker switch');
/* Chart keys too: ticker search, timeframe digits, arrows, delete, ⌥ tools. */
for (const key of ['a', '5', 'ArrowUp', 'ArrowLeft', 'Backspace', '/']) assert.equal(k(key), 'block', key);
assert.equal(k('†', { altKey: true, code: 'KeyT' }), 'block');
/* Still working: typing a ticker (capitals included), a share count, moving between tabs, closing things. */
assert.equal(k('S', { shiftKey: true, on: input }), 'pass'); assert.equal(k('5', { on: trade }), 'pass');
assert.equal(k('ArrowUp', { shiftKey: true }), 'pass'); assert.equal(k('Escape'), 'pass'); assert.equal(k('Enter'), 'pass');

const p = { day: '2026-12-28', long: true, entry: 36.97, stop: 35.54, target: 38.58 };
const raw = JSON.stringify({ SOXS: p, OLD: { ...p, day: '2026-12-24' }, BAD: { ...p, stop: 'x' } });
assert.deepEqual(Object.keys(livePlans(raw, '2026-12-26')), ['SOXS'], 'past and broken plans drop out');
assert.deepEqual(livePlans(raw, '2026-12-29'), {}); assert.deepEqual(livePlans('nonsense', '2026-12-26'), {}); assert.deepEqual(livePlans(null, '2026-12-26'), {});
console.log('key gate and desk plan: all pass');
