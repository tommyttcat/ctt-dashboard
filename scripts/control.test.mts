/* Buyers or sellers in control. Run: npx tsx scripts/control.test.mts */
import assert from 'node:assert/strict';
import { addRead, control, judge, priceRead, recent, type FlowRead, type PriceRead } from '../src/lib/chart/control';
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
{ const P = (move: number, vwap: number, pct = move * 0.3, fast = 0) => ({ at: 0, move, vwap, pct, fast }) as PriceRead;
  const flow = (per: number): FlowRead[] => Array.from({ length: 31 }, (_, m) => R(m, 1e6 * (1 + m * per), 1e6 * (1 + m * (1 - per))));   // `per` of each minute's dollars bought
  assert.equal(judge(flow(0.7), P(1, 1), null)!.side, 'buyers'); assert.equal(judge(flow(0.3), P(-1, -1), null)!.side, 'sellers');
  assert.equal(judge(flow(0.3), P(1, -1), null)!.side, 'even');            // SOXS, 24 Dec 2026: sold, but the price is rising
  assert.equal(judge(flow(0.3), P(1, -1), 'sellers')!.side, 'even');       // and a word already up goes
  assert.equal(judge(flow(0.3), P(1, -1, 0.05), 'sellers')!.side, 'sellers');   // a wiggle doesn't drop it
  assert.equal(judge(flow(0.7), P(1, 1), 'sellers')!.side, 'buyers'); assert.equal(judge(flow(0.5), P(1, 1), null)!.side, 'even');   // the price alone is not control
  assert.equal(judge(flow(0.7), null, null), null); assert.equal(judge([], P(1, 1), null), null);   // no price, no word
  // MSTZ, 24 Dec 2026 10:29: 84% bought, up on 10 minutes, but falling now, below VWAP and big orders sold.
  const mstz = flow(0.84).map(r => ({ ...r, bigIn: 1_770_288, bigOut: 2_946_231 })), m = judge(mstz, P(1, -1, 0.3, -0.5), 'buyers')!;
  assert.deepEqual([m.side, m.no], ['even', ['price is falling', 'below VWAP', 'big orders are selling']]);
  for (const was of [null, 'buyers', 'sellers'] as const) for (const per of [0.2, 0.5, 0.8]) for (const mv of [-1, 0, 1]) for (const vw of [-1, 0, 1]) for (const f of [-0.5, 0, 0.5]) for (const bg of [0.3, 0.5, 0.7]) {
    const x = judge(flow(per).map(r => ({ ...r, bigIn: 2e6 * bg, bigOut: 2e6 * (1 - bg) })), P(mv, vw, mv * 0.3, f), was)!, k = x.side === 'buyers' ? 1 : x.side === 'sellers' ? -1 : 0;
    if (k) assert.ok(mv !== -k && vw !== -k && Math.sign(f) !== -k && x.big !== -k, JSON.stringify([was, per, mv, vw, f, bg, x]));   // never against price, VWAP or big orders
  }
  const t0 = Date.parse('2026-12-23T14:30:00Z'), bar = (m: number, c: number) => ({ t: t0 + m * M, o: c, h: c, l: c, c, v: 1000 });
  const up = priceRead([bar(-5, 99), ...Array.from({ length: 30 }, (_, m) => bar(m, 100 + m * 0.1))], 1)!;
  assert.deepEqual([up.move, up.vwap, up.at], [1, 1, t0 + 30 * M]); assert.ok(Math.abs(up.pct - (102.9 / 101.9 - 1) * 100) < 1e-9); assert.equal(priceRead([bar(-5, 99)], 1), null); }
console.log('control ok');
