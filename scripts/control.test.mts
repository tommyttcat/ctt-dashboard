/* Buyers or sellers in control. Run: npx tsx scripts/control.test.mts */
import assert from 'node:assert/strict';
import { addRead, control, judge, losesIt, priceRead, recent, takesOver, why, type FlowRead, type PriceRead } from '../src/lib/chart/control';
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
// What would flip it, checked against judge() itself: do everything listed and the side is in control; do any one of the losing ones and the word goes.
{ let n = 0, lost = 0, seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const flow = (s30: number, s10: number): FlowRead[] => { const a = (3 * s30 - s10) / 2; let i = 5e6, o = 5e6; return Array.from({ length: 31 }, (_, m) => { if (m) { const x = m > 20 ? s10 : a; i += 1e6 * x; o += 1e6 * (1 - x); } return R(m, i, o); }); };
  const at = (c: number, ref: number | null, vw: number): PriceRead => ({ at: 0, ref, vw, pct: ref ? (c / ref - 1) * 100 : 0, move: (ref == null ? 0 : Math.sign(c - ref)) as 0, vwap: Math.sign(c - vw) as 0 });
  for (let k = 0; k < 4000; k++) {
    const s10 = 0.35 + rnd() * 0.3, s30 = 0.42 + rnd() * 0.16, c = 99 + rnd() * 2, ref = rnd() < 0.15 ? null : 99 + rnd() * 2, vw = 99 + rnd() * 2, px = rnd() < 0.1 ? null : at(c, ref, vw), was = (['buyers', 'sellers', null] as const)[Math.floor(rnd() * 3)];
    const v = judge(flow(s30, s10), px, was)!;
    const move = (l: ReturnType<typeof losesIt>, p: number) => { let a = s10, b = s30, y = c; for (const f of l) { if (f.kind === 'price') y = f.level + p * 0.001; else { const x = f.need + 0.001, t = p > 0 ? x : 1 - x; if (f.kind === 'money') a = t; else b = t; } } return judge(flow(b, a), px && at(y, ref, vw), v.side)!.side; };
    for (const side of ['buyers', 'sellers'] as const) if (v.side !== side) { const l = takesOver(v, side); assert.ok(l.length > 0); assert.equal(move(l, side === 'buyers' ? 1 : -1), side, JSON.stringify({ v, l })); n++; }
    for (const f of losesIt(v)) { assert.notEqual(move([f], v.side === 'buyers' ? -1 : 1), v.side, JSON.stringify({ v, f })); lost++; }
  }
  assert.ok(n > 5000 && lost > 1000); }
console.log('control ok');
