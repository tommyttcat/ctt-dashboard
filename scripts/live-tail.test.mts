import assert from 'node:assert/strict';
import { noteLive, joinLive, type LiveTail } from '../src/lib/chart/liveTail';
const bar = (t: number, c: number) => ({ t, o: c, h: c, l: c, c, v: 5 }), T = 1_000_000;
let tail: LiveTail | null = null;
// The reload stops at minute 60; ticks build 60, 120 and 180.
tail = noteLive(tail, 'SOXS|1m', { t: 60, o: 39, h: 39.1, l: 38.9, c: 39.05 }, T);
tail = noteLive(tail, 'SOXS|1m', { t: 120, o: 39.02, h: 39.1, l: 39.02, c: 39.1 }, T + 5_000);
tail = noteLive(tail, 'SOXS|1m', { t: 120, o: 39.02, h: 39.2, l: 39.02, c: 39.2 }, T + 60_000);
tail = noteLive(tail, 'SOXS|1m', { t: 180, o: 39.21, h: 39.26, l: 39.2, c: 39.22 }, T + 65_000);
const bars = [bar(0, 39), bar(60, 39)];
const j = joinLive(bars, tail, 'SOXS|1m', T + 66_000);
assert.deepEqual(j.map(b => b.t), [0, 60, 120, 180]);                    // the minute in between stays
assert.equal(j[2].c, 39.2); assert.equal(j[1].c, 39);                    // an old tick does not override the reload's bar
assert.equal(bars.length, 2);
// The reload catches up: its own bars win, the forming one keeps the fresh tick.
const k = joinLive([...bars, bar(120, 39.19), bar(180, 39.2)], tail, 'SOXS|1m', T + 66_000);
assert.deepEqual(k.map(b => b.t), [0, 60, 120, 180]); assert.equal(k[2].c, 39.19); assert.equal(k[3].c, 39.22); assert.equal(k[3].v, 5);
// Another ticker or timeframe never leaks in; a candle the reload never confirms goes away.
assert.equal(joinLive(bars, tail, 'SOXL|1m', T + 66_000).length, 2);
assert.equal(joinLive(bars, tail, 'SOXS|1m', T + 600_000).length, 2);
assert.equal(noteLive(tail, 'SOXL|1m', { t: 5, o: 1, h: 1, l: 1, c: 1 }, T).rows.length, 1);
console.log('live tail ok');
