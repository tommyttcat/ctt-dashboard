import assert from 'node:assert/strict';
import { expectedMove, emCell } from '../src/lib/chart/expectedMove.ts';
// The video's example: VIX closed 23.3, S&P 7223 → ±1.456%, ~105 pts.
const pc = 7223, vix = 23.3;
const q = { SPY: { price: pc * 1.01, pct: 1 }, VIX: { price: vix * 0.9, pct: -10 } };
const em = expectedMove('SPY', q)!;
assert.equal(em.pc, 7223); assert.equal(em.vix, 23.3);
assert.ok(Math.abs(em.pts - 105.2) < 0.1, String(em.pts));
assert.ok(Math.abs(em.used - 72.23 / 105.18) < 0.01);
assert.equal(emCell(em).text, '↑69%'); assert.equal(emCell(em).tone, 'neutral');
assert.equal(expectedMove('AAPL', q), null);
assert.equal(expectedMove('SPY', { SPY: q.SPY }), null);
const dn = expectedMove('qqq', { QQQ: { price: 98, pct: -2 }, VIX: { price: 16, pct: 0 } })!;   // pc 100, EM ±1 → −200%
assert.equal(emCell(dn).text, '↓200%'); assert.equal(emCell(dn).tone, 'brightDown');
console.log('expectedMove ok');
