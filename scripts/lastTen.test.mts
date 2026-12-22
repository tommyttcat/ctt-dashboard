// scripts/lastTen.test.mts — the last-ten-minutes strip (lib/chart/lastTen). npx tsx scripts/lastTen.test.mts
import assert from 'node:assert/strict';
import { lastTenLine, lastTenPop, readBars, toBell, pctFrom } from '../src/lib/chart/lastTen';

const at = (hms: string) => Date.parse(`2026-12-21T${hms}-05:00`);
// SOXL 21 Dec 2026, Webull 1-minute bars 15:40-15:59 [open, close, volume].
const D: [number, number, number][] = [[42.5185, 42.58, 313158], [42.5789, 42.5866, 483862], [42.585, 42.5713, 240891], [42.575, 42.525, 231620], [42.5351, 42.535, 113873], [42.545, 42.54, 111409], [42.545, 42.635, 125520], [42.635, 42.57, 102531], [42.57, 42.565, 138232], [42.5677, 42.58, 141344],
  [42.57, 42.295, 841708], [42.3, 42.43, 208694], [42.45, 42.41, 203622], [42.4, 42.485, 143414], [42.45, 42.325, 261718], [42.33, 42.8899, 1874534], [42.89, 43.645, 1724936], [43.64, 44.135, 1446142], [44.1345, 44.365, 2461926], [44.37, 44.24, 3684427]];
const bars = D.map(([o, c, v], i) => ({ t: at('15:40:00') + i * 60_000, o, c, v }));
const upTo = (hms: string) => readBars(bars.filter(b => b.t <= at(hms)), at(hms));

let r = upTo('15:50:05');
assert.equal(r.from, 42.57); assert.equal(r.vol, null); assert.equal(r.m355, null);
r = upTo('15:51:05'); assert.ok(Math.abs(r.vol! - 4.2) < 0.05);
r = upTo('15:55:30'); assert.equal(r.m355, null, 'a minute still forming is not finished');
r = upTo('15:56:05'); assert.ok(Math.abs(r.vol! - 9.4) < 0.05); assert.ok(Math.abs(r.m355! - 1.32) < 0.01); assert.equal(r.close, null);
r = upTo('16:00:05'); assert.equal(r.close, 44.24); assert.ok(Math.abs(pctFrom(r.from, r.close)! - 3.92) < 0.01); assert.ok(Math.abs(r.vol! - 18.4) < 0.05);
// Yesterday's bars never count as today's.
assert.equal(readBars(bars, Date.parse('2026-12-22T15:50:05-05:00')).from, null);

const S = (h: number, m: number, s = 0) => h * 3600 + m * 60 + s;
const up = { s: 'SOXL', pct: 1.32, from: 42.33, to: 42.89, at: 0 }, soxsUp = { ...up, s: 'SOXS' };
assert.match(lastTenLine(S(15, 51), null, null, null, 0).text, /First burst/);
assert.match(lastTenLine(S(15, 55, 30), null, 0.8, null, 0).text, /so far: SOXL ↑0.8%/);
assert.equal(lastTenLine(S(15, 57), up, null, 1.32, 1).lean, 'up');
assert.equal(lastTenLine(S(15, 57), soxsUp, null, null, 1).lean, 'down');
assert.equal(lastTenLine(S(15, 57), up, null, 1.32, 1).call, 'POSSIBLE GO: SOXL');
assert.equal(lastTenLine(S(15, 57), soxsUp, null, null, 1).call, 'POSSIBLE GO: SOXS');
assert.equal(lastTenLine(S(15, 57), { ...up, pct: -1.9 }, null, -1.9, -2).call, 'POSSIBLE GO: SOXS');
assert.match(lastTenLine(S(15, 55, 30), null, -0.8, null, 0).text, /GO building for SOXS/);
assert.match(lastTenLine(S(15, 55, 30), null, 0.2, null, 0).text, /Needs 0.5%/);
assert.equal(lastTenLine(S(15, 57), null, null, -0.1, 1).call, 'NO GO');
const late = lastTenLine(S(15, 58), null, null, 1.32, 1); assert.equal(late.lean, undefined); assert.equal(late.call, 'TOO LATE');
assert.match(lastTenLine(S(16, 0, 5), up, null, 1.32, 3.92).text, /↑3.9%/);
assert.equal(lastTenLine(S(16, 1), null, null, null, 0.4).small, undefined);
assert.equal(toBell(S(15, 50)), '10:00'); assert.equal(toBell(S(15, 59, 55)), '0:05');
// The pop-up: 3:50, then the call; a GO until 3:59, a NO GO for a minute, nothing in between or after.
assert.equal(lastTenPop(S(15, 49, 59), null, null), null);
assert.equal(lastTenPop(S(15, 50, 1), null, null)!.id, 'start'); assert.equal(lastTenPop(S(15, 51), null, null), null);
assert.equal(lastTenPop(S(15, 55, 59), null, null), null);
assert.deepEqual([lastTenPop(S(15, 56), up, null)!.call, lastTenPop(S(15, 58, 59), up, 1.32)!.id], ['POSSIBLE GO: SOXL', 'go']);
assert.equal(lastTenPop(S(15, 59), up, 1.32), null);
assert.equal(lastTenPop(S(15, 56, 5), null, 0.1)!.id, 'nogo'); assert.equal(lastTenPop(S(15, 57), null, 0.1), null);
assert.equal(lastTenPop(S(15, 56, 30), null, 1.3), null);
console.log('lastTen: all pass');
