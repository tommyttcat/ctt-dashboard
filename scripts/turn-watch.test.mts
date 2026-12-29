import assert from 'node:assert/strict';
import { makeTurnGate, noteTurns, onTurn, turnsNow } from '../src/lib/chart/turnWatch';
const M = 300_000, bars = Array.from({ length: 12 }, (_, i) => ({ t: i * M, c: 100 + i })), none = { up: -1, down: -1 };
const dot = (i: number, kind: 'BD' | 'RD' = 'BD', visible = true) => ({ t: i * M, kind, price: 99, visible });
const at = (i: number) => i * M + M + 5_000;   // five seconds after bar i closes
const run = (d: ReturnType<typeof dot>[], c: { up: number; down: number }, now: number) => turnsNow('SOXL', '5m', 5, bars, d, c, now);
assert.equal(run([dot(10)], none, at(10))[0].step, 'dot');
assert.deepEqual(run([dot(11)], none, at(10)), []);                    // still forming
assert.deepEqual(run([dot(10)], none, at(10) + 100_000), []);          // stale: the chart was opened later
assert.deepEqual(run([dot(10, 'BD', false)], none, at(10)), []);       // not on the chart
assert.equal(run([dot(6)], { up: 10, down: -1 }, at(10))[0].step, 'cross');
assert.deepEqual(run([dot(2)], { up: 10, down: -1 }, at(10)), []);     // dot too old
assert.deepEqual(run([], { up: 10, down: -1 }, at(10)), []);           // + alone
assert.deepEqual(run([dot(6), dot(8, 'RD')], { up: 10, down: -1 }, at(10)), []);   // a newer dot the other way
assert.equal(run([dot(7, 'RD')], { up: -1, down: 10 }, at(10))[0].up, false);
const g = makeTurnGate(), e = run([dot(10)], none, at(10))[0];
assert.equal(g(e, 1e9), true);
assert.equal(g(e, 1e9 + 3e6), false);
assert.equal(g({ ...e, id: 'other chart' }, 1e9 + 60_000), false);
assert.equal(g({ ...e, id: 'later' }, 1e9 + 700_000), true);
let got = 0;
const off = onTurn(() => { got++; });
noteTurns([e, e]); assert.equal(got, 1);
off(); noteTurns([{ ...e, id: 'x', s: 'SOXS' }]); assert.equal(got, 1);
console.log('turn-watch ok');
