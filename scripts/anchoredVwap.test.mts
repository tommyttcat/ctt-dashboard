// scripts/anchoredVwap.test.mts — the chart's anchored VWAP line and the drawing kinds that carry it (lib/chart/drawings).
import assert from 'node:assert/strict';
import { anchoredVwap, cleanDrawings } from '../src/lib/chart/drawings';

const bar = (t: number, p: number, v: number) => ({ t, h: p + 1, l: p - 1, c: p, v });
const bars = [bar(1000, 10, 100), bar(1300, 20, 100), bar(1600, 30, 200), bar(9000, 40, 400)];   // a gap before the last
assert.deepEqual(anchoredVwap(bars, 1000, 300), { from: 0, values: [10, 15, 22.5, 31.25] });
assert.deepEqual(anchoredVwap(bars, 1300, 300), { from: 1, values: [20, 80 / 3, 240 / 7].map((_, i) => [20, 8000 / 300, 24000 / 700][i]) });
assert.equal(anchoredVwap(bars, 1450, 300)?.from, 1, 'inside a bar: that bar');
assert.equal(anchoredVwap(bars, 5000, 300)?.from, 3, 'in the gap: the next bar');
assert.equal(anchoredVwap(bars, 9000, 300)?.from, 3);
assert.equal(anchoredVwap(bars, 9500, 300), null, 'after the last bar');
assert.equal(anchoredVwap(bars, 900, 300), null, 'older than the bars loaded');
assert.deepEqual(anchoredVwap([bar(1, 10, 0)], 1, 300)?.values, [10], 'no volume: the price itself');
assert.equal(anchoredVwap([], 1, 300), null);

const p = { t: 1000, p: 10 };
const kinds = cleanDrawings([{ kind: 'avwap', pts: [p] }, { kind: 'hray', pts: [p] }, { kind: 'info', pts: [p, p] }, { kind: 'arrow', pts: [p, p] }, { kind: 'arrow', pts: [p] }, { kind: 'nope', pts: [p] }]).map(d => d.kind);
assert.deepEqual(kinds, ['avwap', 'hray', 'info', 'arrow']);
console.log('anchored vwap: ok');
