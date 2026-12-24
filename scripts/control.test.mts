/* Buyers or sellers in control. Run: npx tsx scripts/control.test.mts */
import assert from 'node:assert/strict';
import { addRead, control, judge, priceRead, recent, why, type FlowRead, type PriceRead } from '../src/lib/chart/control';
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
// The word: four checks.
{ const P = (move: number, vwap: number, pct = move * 0.3) => ({ at: 0, move, vwap, pct }) as PriceRead;
  const flow = (per: number): FlowRead[] => Array.from({ length: 31 }, (_, m) => R(m, 1e6 * (1 + m * per), 1e6 * (1 + m * (1 - per))));   // `per` of each minute's dollars bought
  assert.equal(judge(flow(0.7), P(1, 1), null)!.side, 'buyers'); assert.equal(judge(flow(0.3), P(-1, -1), null)!.side, 'sellers');
  assert.equal(judge(flow(0.3), P(1, -1), null)!.side, 'even');            // SOXS, 24 Dec 2026: sold, but the price is rising
  assert.equal(judge(flow(0.3), P(1, -1), 'sellers')!.side, 'even');       // and a word already up goes
  assert.equal(judge(flow(0.3), P(1, -1, 0.05), 'sellers')!.side, 'sellers');   // a wiggle doesn't drop it
  assert.equal(judge(flow(0.7), P(1, 1), 'sellers')!.side, 'buyers'); assert.equal(judge(flow(0.5), P(1, 1), null)!.side, 'even');   // the price alone is not control
  assert.deepEqual([judge(flow(0.7), null, null)!.side, judge(flow(0.7), null, null)!.of], ['buyers', 2]); assert.equal(judge([], null, null), null);
  const t0 = Date.parse('2026-12-23T14:30:00Z'), bar = (m: number, c: number) => ({ t: t0 + m * M, o: c, h: c, l: c, c, v: 1000 });
  const up = priceRead([bar(-5, 99), ...Array.from({ length: 30 }, (_, m) => bar(m, 100 + m * 0.1))], 1)!;
  assert.deepEqual([up.move, up.vwap, up.at], [1, 1, t0 + 30 * M]); assert.ok(Math.abs(up.pct - (102.9 / 101.9 - 1) * 100) < 1e-9); assert.equal(priceRead([bar(-5, 99)], 1), null); }
// The reason line, SOXL 24 Dec 2026: price up, below VWAP.
{ const V = (side: 'buyers' | 'sellers' | 'even', flow10: number, flow30: number, move: number | null, vwap: number | null) => why({ side, flow10, flow30, move, vwap, yes: 0, of: 4 } as Parameters<typeof why>[0]);
  assert.equal(V('even', 0, 0, 1, -1), 'Bouncing, but still below VWAP'); assert.equal(V('even', 1, 1, -1, 1), 'Pulling back, but still above VWAP');
  assert.equal(V('even', -1, 0, 1, 1), 'Price is up, but there is more selling'); assert.equal(V('sellers', -1, -1, -1, -1), 'Selling is heavier and price backs it');
  assert.equal(V('buyers', 1, 1, 1, -1), 'Buyers still ahead, but weakening'); assert.equal(V('buyers', 1, 1, null, null), 'More buying than selling'); assert.equal(V('even', 0, 0, null, null), 'Buying and selling are about equal'); }
console.log('control ok');
