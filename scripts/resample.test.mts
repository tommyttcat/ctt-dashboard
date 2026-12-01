// scripts/resample.test.mts — 3m / 45m / 65m chart bars start at 9:30 ET and never straddle the open or close.
import assert from 'node:assert/strict';
import { resampleIntraday, bucketStart, dropBadTicks } from '../src/lib/chart/resample';
import { etClock } from '../src/lib/chart/indicators';

const day = Date.UTC(2026, 10, 30, 9, 0);   // 4:00 ET on a winter (EST) day
const m5 = [] as { t: number; o: number; h: number; l: number; c: number; v: number }[];
for (let m = 0; m < 960; m += 5) m5.push({ t: day + m * 60000, o: m, h: m + 1, l: m - 1, c: m + 0.5, v: 1 });
const hhmm = (t: number) => { const { mins } = etClock(t); return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`; };

const r65 = resampleIntraday(m5, 65).map(b => hhmm(b.t));
for (const t of ['9:30', '10:35', '11:40', '12:45', '13:50', '14:55', '16:00', '8:25']) assert.ok(r65.includes(t), `65m has ${t}`);
assert.ok(!r65.includes('9:25'), '65m: no bar straddles the open');
const r45 = resampleIntraday(m5, 45).map(b => hhmm(b.t));
for (const t of ['9:30', '10:15', '15:30', '16:00', '8:45']) assert.ok(r45.includes(t), `45m has ${t}`);

assert.ok(!r45.includes('16:15'), '45m: last regular bar is 15:30-16:00, cut at the close');
const b = resampleIntraday(m5, 65).find(x => hhmm(x.t) === '9:30')!;
assert.equal(b.o, 330); assert.equal(b.c, 390.5); assert.equal(b.h, 391); assert.equal(b.l, 329); assert.equal(b.v, 13);

assert.equal(bucketStart(569, 3), 567); assert.equal(bucketStart(570, 3), 570);
assert.equal(bucketStart(959, 65), 895); assert.equal(bucketStart(960, 65), 960);
assert.equal(bucketStart(241, 65), 240);   // never before 4:00
// Bad ticks: an isolated spike bar goes, a wild wick is clipped, a real gap stays.
const mk = (cs: number[], hs?: Record<number, number>) => cs.map((c, i) => ({ t: i, o: c, h: hs?.[i] ?? c + 0.5, l: c - 0.5, c, v: 1 }));
const spike = dropBadTicks(mk([100, 101, 100, 340, 101, 100, 102]));
assert.equal(spike.length, 6); assert.ok(spike.every(b => b.c < 200));
const wick = dropBadTicks(mk([100, 101, 100, 101, 100, 101], { 2: 340 }));
assert.equal(wick[2].h, 100);
const gap = dropBadTicks(mk([10, 10, 10, 16, 16, 16, 16]));
assert.equal(gap.length, 7);
const first = dropBadTicks(mk([340, 104, 105, 104, 106, 105]));   // a bad first print (the new-listing case)
assert.equal(first.length, 5); assert.equal(first[0].c, 104);
console.log('resample: ok');
