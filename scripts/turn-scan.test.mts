import assert from 'node:assert/strict';
import { turnScan } from '../src/lib/chart/turnScan';
import { isCharted, markCharted, setTurnFavs, turnFavs, turnsNow } from '../src/lib/chart/turnWatch';
// A long slide, then a sharp turn up: one confirmed reversal up, no dot-only events, and nothing once the bar is old news.
const M = 300_000, t0 = Date.UTC(2026, 11, 28, 14, 30), px = (i: number) => (i < 100 ? 200 + Math.sin(i / 5) * 2 : i < 125 ? 200 - (i - 100) * 0.8 : 180 + (i - 125) * 1.1);
const bars = Array.from({ length: 140 }, (_, i) => { const o = px(i), c = px(i + 1); return { t: t0 + i * M, o, c, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, v: 1000 }; });
const got = [];
for (let n = 101; n <= 140; n++) { const e = turnScan('AAA', bars.slice(0, n), bars[n - 1].t + 60_000); if (e) got.push(e); }
assert.ok(got.length >= 1, 'found the turn');
assert.ok(got.every(e => e.step === 'cross' && e.tf === '5m'), 'only confirmed turns');
assert.ok(got.some(e => e.up && e.t > bars[120].t), 'the turn up after the slide');
assert.equal(turnScan('AAA', bars.slice(0, 140), bars[139].t + 6 * 60_000), null);
assert.equal(turnScan('AAA', bars.slice(0, 20), Date.now()), null);
assert.deepEqual(turnsNow('A', '5m', 5, [], [], { up: -1, down: -1 }, 0), []);
setTurnFavs(['NVDA', 'BTCUSD', 'BRK.B', ...Array.from({ length: 40 }, (_, i) => `T${i}`)]);
assert.equal(turnFavs().length, 30); assert.ok(!turnFavs().includes('BTCUSD'));
markCharted('NVDA', '15m'); assert.equal(isCharted('NVDA'), false);
markCharted('NVDA', '5m'); assert.equal(isCharted('NVDA'), true);
console.log('turn-scan ok');
