import assert from 'node:assert/strict';
import { flow, nearZones, FLOW } from '../src/lib/chart/flow';
import type { Bar } from '../src/lib/chart/indicators';
// A seeded walk with swings, trending up then down.
let s = 11; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
const bars: Bar[] = []; let p = 100;
for (let i = 0; i < 900; i++) { const o = p; p = Math.max(5, p + (rnd() - 0.5) * 1.6 + Math.sin(i / 45) * 0.25); bars.push({ t: i * 300000, o, c: p, h: Math.max(o, p) + rnd() * 0.5, l: Math.min(o, p) - rnd() * 0.5, v: 1 }); }
const r = flow(bars, false);
assert.ok(r.shifts.length > 5 && r.breaks.length > 3 && r.zones.length === r.breaks.length, 'finds shifts, breaks and zones');
r.shifts.forEach((x, i) => { assert.notEqual(r.dir[x.i], r.dir[x.i - 1]); if (i) assert.notEqual(x.up, r.shifts[i - 1].up); });
for (let i = 1; i < bars.length; i++) if (r.line[i] != null && r.line[i - 1] != null && r.dir[i] === r.dir[i - 1]) {
  assert.ok(r.dir[i] > 0 ? r.line[i]! >= r.line[i - 1]! : r.line[i]! <= r.line[i - 1]!, 'the line only moves with the trend');
  assert.ok(r.dir[i] > 0 ? bars[i].c >= r.line[i]! : bars[i].c <= r.line[i]!, 'no close through the line without a flip');
}
for (const b of r.breaks) assert.ok(b.at >= b.from + FLOW.swing && (b.up ? bars[b.at].c > b.p : bars[b.at].c < b.p), 'a break closes past a confirmed swing');
for (const z of r.zones) assert.ok(z.hi > z.lo && z.origin <= z.known && (z.end == null || z.end > z.known));
// Nothing repaints: cutting the history at any bar gives the same past.
for (let n = 20; n <= bars.length; n += 7) {
  const c = flow(bars.slice(0, n), false);
  assert.deepEqual(c.shifts, r.shifts.filter(x => x.i < n)); assert.deepEqual(c.breaks, r.breaks.filter(x => x.at < n)); assert.deepEqual(c.line, r.line.slice(0, n));
}
// A forming candle can't flip anything, however far it runs.
const last = bars.length - 1, wild = [...bars.slice(0, last), { ...bars[last], c: 1, l: 1 }], f = flow(wild);
assert.equal(f.shifts.length, flow(bars.slice(0, last), false).shifts.length); assert.equal(f.dir[last], f.dir[last - 1]);
// A wick through the line is not a shift.
const up = r.dir.findIndex((d, i) => i > 50 && d > 0 && r.dir[i - 1] > 0), wick = bars.slice(0, up + 1).map((b, i) => (i === up ? { ...b, l: 1 } : b));
assert.equal(flow(wick, false).dir[up], 1);
assert.ok(nearZones(r, bars[last].c).length <= 2);
assert.deepEqual(flow([]).line, []); flow(bars.slice(0, 3));
console.log('flow: ok', r.shifts.length, 'shifts', r.breaks.length, 'breaks');
