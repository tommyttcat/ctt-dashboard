/* npx tsx scripts/timeMachine.test.mts [bars.json entry stop target startBar before] — lib/timeMachine. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planWarnings, sizePlan } from '../src/lib/tradePlan';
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
const p8 = sizePlan(364.18, 358.32, 370.04, 50);
assert.deepEqual([p8.shares, +p8.loss.toFixed(2), +p8.ratio.toFixed(2), p8.long], [8, 46.88, 1, true], "the skill's own TSLA example: 8 shares, $46.88");
assert.equal(sizePlan(10, 9.9, 10.1, 10).shares, 100, 'no share lost to rounding');
assert.equal(planWarnings({ entry: 364.18, plan: p8, minute: 615 }).length, 0);
assert.match(planWarnings({ entry: 100, plan: sizePlan(100, 90, 105, 5), minute: 935 }).join(' '), /no shares.*risk more.*30 minutes/);
console.log('time machine ok');
if (process.argv[2]) {
  const [f, e, s, t, b, before] = process.argv.slice(2);
  const rows = JSON.parse(readFileSync(f, 'utf8')).map((x: [string, number, number, number, number]) => ({ date: x[0], open: x[1], high: x[2], low: x[3], close: x[4] }));
  const t0 = performance.now(); console.log(replay({ sessions: fullSessions(rows, before), entry: +e, stop: +s, target: +t, startBar: +b }), Math.round(performance.now() - t0), 'ms');
}
