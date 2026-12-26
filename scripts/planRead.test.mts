import assert from 'node:assert/strict';
import { baseText, isInverse, readDay, readSwing, type PlanFacts } from '../src/lib/planRead';
import { consolidation, swingPlan, volumeVsUsual, type DBar } from '../src/lib/swingPlan';

const mk = (n: number, f: (i: number) => number, w = 0.02): DBar[] => Array.from({ length: n }, (_, i) => { const c = f(i); return { d: String(i), o: c, h: c * (1 + w), l: c * (1 - w), c, v: 1000 }; });
const wave = (i: number) => 100 * 1.001 ** i * (1 + 0.04 * Math.sin(i / 3));
const up = mk(300, wave), p = swingPlan(up, up[299].c * 1.05)!;
assert.ok(p.ok && p.agree === 3 && p.stop < p.entry && p.target - p.entry >= p.entry - p.stop - 0.02);
assert.ok(Math.abs(p.odds.target + p.odds.stop + p.odds.neither - 100) < 1e-9);
assert.equal(swingPlan(up, 50)!.ok, false); assert.equal(swingPlan(up.slice(0, 150), 100), null);

/* 60 wide days, then 12 tight ones. */
const flat = [...mk(80, i => 130 * (1 + 0.1 * Math.sin(i / 4)), 0.02), ...mk(12, () => 100, 0.004)], today = (c: number) => [...flat, { ...flat[91], c }];
assert.equal(consolidation(today(100), 100)?.at, 'inside'); assert.equal(consolidation(today(105), 105)?.at, 'above'); assert.equal(consolidation(today(95), 95)?.at, 'below');
assert.ok(consolidation(today(100), 100)!.days >= 11); assert.equal(consolidation(mk(100, i => 100 * 1.02 ** i), 700), null, 'a trend is not a base');
assert.match(baseText(consolidation(today(105), 105)), /^Broke above/); assert.match(baseText(null), /Not consolidating/);
assert.equal(volumeVsUsual(up, 650, 0.43)!.toFixed(2), '1.51'); assert.equal(volumeVsUsual(up, 0, 1), null);

const f: PlanFacts = { live: true, vol: 2, base: null, news: { text: 'x', url: null, when: '', strong: true }, scans: [{ label: 'Swing', tier: 'green' }], earnings: null, marketUp: true, inverse: false, buyout: false };
const d = { long: true, entry: 100, stop: 98, target: 103, votes: [], agree: 3 };
assert.equal(readDay(d, f).call, 'Worth a look'); assert.equal(readSwing(p, f).call, 'Worth a look');
assert.equal(readDay({ ...d, agree: 2 }, { ...f, vol: 0.5, news: null, scans: [], marketUp: false }).call, 'Pass');
assert.equal(readDay({ ...d, long: false }, { ...f, marketUp: false }).cons.length, 0, 'a short with the market down has no market con');
assert.match(readDay(d, { ...f, inverse: true }).cons.join(), /against it: QQQ is above/, 'an inverse fund bought in an up market');
for (const x of [{ inverse: true }, { buyout: true }, { earnings: { date: '2027-01-05', sessions: 2 } }]) assert.equal(readSwing(p, { ...f, ...x }).call, 'Pass');
assert.equal(readSwing({ ...p, ok: false, agree: 1 }, f).call, 'Pass'); assert.equal(readDay(d, { ...f, buyout: true }).call, 'Pass');

for (const n of ['Direxion Daily Semiconductor Bear 3X Shares', 'ProShares UltraShort QQQ', 'ProShares Short S&P500 ETF']) assert.ok(isInverse(n), n);
for (const n of ['Direxion Daily Semiconductor Bull 3X Shares', 'Vanguard Short-Term Bond ETF', 'NVIDIA Corporation', 'iShares Short Treasury Bond ETF', 'Bear Creek Mining Corporation']) assert.ok(!isInverse(n), n);
console.log('plan a trade ok');
