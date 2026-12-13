import assert from 'node:assert/strict';
import { amdDays } from '../src/lib/chart/amd.ts';
// Fake clock: t = minutes since midnight of day "2026-12-14"; daily bars on earlier dates.
const clock = (ms: number) => ms < 0 ? { date: '2026-12-0' + (10 + ms), mins: 0 } : { date: '2026-12-14', mins: ms };
const bar = (t: number, o: number, h: number, l: number, c: number) => ({ t, o, h, l, c });
const daily = [-9, -8, -7, -6, -5].map(t => bar(t, 100, 102, 98, 100));   // ATR 4 → poke 0.4
const pm = Array.from({ length: 10 }, (_, i) => bar(240 + i * 30, 100, 101, 99, 100));   // box 99–101
// RTH: poke to 101.8, back inside next bar, drift, then close below 99.
const rth = [bar(570, 100, 101.2, 100, 101), bar(571, 101, 101.8, 100.9, 101.5), bar(572, 101.5, 101.6, 100.5, 100.8), bar(573, 100.8, 100.9, 99.5, 99.8), bar(574, 99.8, 99.9, 98.6, 98.7)];
const [d] = amdDays([...pm, ...rth], daily, clock);
assert.equal(d.hi, 101); assert.equal(d.lo, 99);
assert.equal(d.m?.side, 'up'); assert.equal(d.m?.t, 571); assert.equal(d.m?.p, 101.8);
assert.equal(d.d?.side, 'down'); assert.equal(d.d?.t, 574);
// Poke too small (101.2 < 101.4) → no M.
const [e] = amdDays([...pm, bar(570, 100, 101.3, 100, 101.1), bar(571, 101, 101.3, 100, 100.5)], daily, clock);
assert.equal(e.m, null); assert.equal(e.d, null);
// Breaks out and stays out for 3 bars → accepted, no M.
const out = [bar(570, 101, 102, 101, 101.9), bar(571, 101.9, 102.2, 101.6, 102), bar(572, 102, 102.4, 101.8, 102.3), bar(573, 102.3, 102.4, 100.5, 100.6)];
assert.equal(amdDays([...pm, ...out], daily, clock)[0].m, null);
// Too few pre-market bars → no day.
assert.equal(amdDays([...pm.slice(0, 3), ...rth], daily, clock).length, 0);
console.log('amd ok');
