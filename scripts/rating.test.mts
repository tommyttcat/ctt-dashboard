// scripts/rating.test.mts — the side panel's CTT read (lib/chart/rating).
import assert from 'node:assert/strict';
import { cttRead } from '../src/lib/chart/rating';

const green = (label: string, fail: string[] = []) => ({ label, tier: 'green', checks: [['Up today', true], ...fail.map(f => [f, false]), ['Neglected before today (info)', false]] as [string, boolean | null][] });

// The owner's screenshot: green on three scans, RS 81, Stage 3B, TREND ↑ → 2 + 1 + 1 − 1 + 1 = 4.
const r = cttRead({ hits: [green('Stocks in Play'), green('EP9M'), green('Daily')], rs: 81, stage: '3B', regime: 'TRD↑', rme: 40 });
assert.equal(r.score, 4); assert.equal(r.grade, 'Strong');
assert.ok(r.cons.some(c => c.startsWith('Stage 3B')), 'stage 3 is listed as a weakness');
assert.ok(!r.cons.some(c => /Neglected/.test(c)), '(info) checks never count');

// Nothing lines up.
const w = cttRead({ hits: [], rs: 35, stage: '4A', regime: 'TRD↓', rme: -20 });
assert.equal(w.grade, 'Weak'); assert.equal(w.score, -4);
assert.ok(w.cons[0].startsWith('Not on any scan'));

// Middle ground + failed checks surface.
const m = cttRead({ hits: [{ label: 'VCP', tier: 'yellow', checks: [['Above the open', false]] }], rs: 72, stage: '2A', regime: 'STR↑', rme: 75 });
assert.equal(m.score, 1 + 0.5 + 1 - 0.5 - 0.5); assert.equal(m.grade, 'Mixed');
assert.ok(m.cons.includes('Above the open'));
// Standouts: 3x+ volume pace and 90%+ of the range add ½ each, best reading across scans, passed checks only.
const day = (pace: string, hold: string, ok = true) => ({ label: 'SIP', tier: 'green', checks: [[`Volume pace 1.5x+ usual (${pace}x)`, ok], [`Holding — top half of today's range (${hold}%)`, ok]] as [string, boolean | null][] });
assert.equal(cttRead({ hits: [day('2.8', '84')], rs: null, stage: null, regime: null, rme: null }).score, 2);
const s3 = cttRead({ hits: [day('2.8', '84'), { ...day('3.4', '93'), label: 'EP9M' }], rs: null, stage: null, regime: null, rme: null });
assert.equal(s3.score, 2 + 1 + 0.5 + 0.5);
assert.ok(s3.pros.some(p => p.startsWith('Volume pace 3.4x')));
assert.equal(cttRead({ hits: [day('4.0', '95', false)], rs: null, stage: null, regime: null, rme: null }).score, 2, 'a failed check earns no standout');
console.log('rating ok');
