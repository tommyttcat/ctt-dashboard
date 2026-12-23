/* Buyers or sellers in control. Run: npx tsx scripts/control.test.mts */
import assert from 'node:assert/strict';
import { addRead, control, recent, type FlowRead } from '../src/lib/chart/control';
// Real reads, 23 Dec 2026 about 11:52 ET: SOXS near even, QQQ sold.
assert.equal(control(100_718_780, 108_750_549)!.side, 'even');
assert.equal(control(559_847_723, 988_073_227)!.side, 'sellers');
assert.equal(control(55, 45), null);                       // too little traded to say
assert.equal(control(550_000, 450_000)!.side, 'buyers');
const M = 60_000, R = (m: number, i: number, o: number, date = '20261223'): FlowRead => ({ at: m * M, date, in: i, out: o, bigIn: 0, bigOut: 0 });
let l: FlowRead[] = [];
for (let m = 0; m <= 3; m++) l = addRead(l, R(m, 1e6 + m * 9e4, 1e6 + m * 1e4));
assert.equal(recent(l), null);                              // under 4 minutes held
for (let m = 4; m <= 14; m++) l = addRead(l, R(m, 1e6 + m * 9e4, 1e6 + m * 1e4));
assert.deepEqual([recent(l)!.side, recent(l)!.min, Math.round(recent(l)!.share * 100)], ['buyers', 10, 90]);
assert.equal(recent(addRead(l, R(15, 1e5, 1e5, '20261224'))), null);   // a new session starts over
assert.equal(recent([R(0, 5e6, 5e6), R(10, 4e6, 6e6)]), null);          // Webull revised the day down: no read
console.log('control ok');
