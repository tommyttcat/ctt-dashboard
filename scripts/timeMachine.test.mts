/* npx tsx scripts/timeMachine.test.mts [bars.json entry stop target startBar before] — lib/timeMachine. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { leadOf, pairOf } from '../src/lib/fundPairs';
import { suggest } from '../src/lib/tradePlan';
import { fullSessions, planProblem, replay } from '../src/lib/timeMachine';
const clock = (b: number) => `${String(Math.floor((570 + b * 5) / 60)).padStart(2, '0')}:${String((570 + b * 5) % 60).padStart(2, '0')}:00`;
const day = (d: number, step: number, bars = 78) => Array.from({ length: bars }, (_, b) => { const o = 100 * (1 + step) ** b, c = o * (1 + step); return { date: `2026-${String(1 + Math.floor(d / 28)).padStart(2, '0')}-${String(1 + (d % 28)).padStart(2, '0')} ${clock(b)}`, open: o, close: c, high: Math.max(o, c), low: Math.min(o, c) }; });
const up = fullSessions(Array.from({ length: 30 }, (_, d) => day(d, 0.001)).flat(), '2027-01-01');
assert.equal(up.size, 30);
assert.equal(fullSessions([...day(0, 0.001), ...day(1, 0.001, 42)], '2027-01-01').size, 1, 'a half day is left out');
assert.equal(fullSessions(day(5, 0.001), '2026-01-06').size, 0, 'today is left out');
const r = replay({ sessions: up, entry: 50, stop: 49, target: 51, startBar: 9 })!;
assert.deepEqual([r.target, r.stop, r.real.target, r.verdict], [100, 0, 30, 'Strongly toward the target.']);
assert.equal(replay({ sessions: up, entry: 50, stop: 51, target: 49, startBar: 9 })!.stop, 100, 'a short is the mirror');
assert.equal(replay({ sessions: up, entry: 50, stop: 49, target: 60, startBar: 70 })!.verdict, 'Most likely to reach neither level by the close.');
assert.equal(replay({ sessions: new Map([...up].slice(0, 19)), entry: 50, stop: 49, target: 51, startBar: 9 }), null, 'too little history');
assert.match(planProblem(50, 49, 48)!, /opposite/); assert.equal(planProblem(50, 51, 48), null);
/* The owner's SOXL plan (26 Dec 2026): 4% target first where 6% was needed read "close to break-even". */
const wob = fullSessions(Array.from({ length: 30 }, (_, d) => day(d, d % 2 ? 0.0004 : -0.0004)).flat(), '2027-01-01');
assert.match(replay({ sessions: wob, entry: 100, stop: 99.9, target: 104, startBar: 9 })!.verdict, /toward the stop/);
const sg = suggest({ sessions: up, price: 200, open: 150, startBar: 6, endBar: 78 })!;
assert.deepEqual([sg.long, sg.agree, sg.stop < 200, sg.target > 200], [true, 3, true, true]);
const dn = suggest({ sessions: up, price: 50, open: 60, startBar: 6, endBar: 78 })!;
assert.deepEqual([dn.long, dn.agree, dn.stop > 50, dn.target < 50], [false, 3, true, true]);
assert.equal(suggest({ sessions: up, price: 109, open: 150, startBar: 6, endBar: 78 })!.agree, 2, 'a split vote still answers');
assert.equal(suggest({ sessions: up, price: 200, open: 150, prevClose: 210, startBar: 6, endBar: 78 })!.votes[1].text, 'Below the prior close, $210.00');
assert.ok(sg.target - 200 >= 200 - sg.stop - 0.02, 'the target is never closer than the stop');
assert.equal(suggest({ sessions: new Map([...up].slice(0, 19)), price: 50, open: 60, startBar: 6, endBar: 78 }), null);
/* SOXL and SOXS must never get the same side (owner, 28 Dec 2026: "PLAT wants me to short both SOXL and SOXS"). */
const daily = Array.from({ length: 25 }, (_, i) => ({ date: `2026-11-${String(i + 1).padStart(2, '0')}`, open: 40, close: 40 }));
for (const price of [30, 38, 39, 41, 45]) for (const live of [true, false]) {
  const lq = { price, open: 39.5, previousClose: 38 };
  const two = ['SOXL', 'SOXS'].map(f => suggest({ sessions: up, price: 50, open: 60, startBar: 6, endBar: 78, lead: leadOf(pairOf(f)!, lq, daily, '2026-12-01', live)! })!);
  assert.notEqual(two[0].long, two[1].long, `one side each at ${price}`);
  assert.equal(two[0].agree, two[1].agree);
}
assert.equal(pairOf('NVDA'), null);
assert.equal(leadOf(pairOf('SOXS')!, undefined, daily, '2026-12-01', true), null, 'no up-fund price, no side');
console.log('time machine ok');
if (process.argv[2]) {
  const [f, e, s, t, b, before] = process.argv.slice(2);
  const rows = JSON.parse(readFileSync(f, 'utf8')).map((x: [string, number, number, number, number]) => ({ date: x[0], open: x[1], high: x[2], low: x[3], close: x[4] }));
  const t0 = performance.now(); console.log(replay({ sessions: fullSessions(rows, before), entry: +e, stop: +s, target: +t, startBar: +b }), Math.round(performance.now() - t0), 'ms');
}
