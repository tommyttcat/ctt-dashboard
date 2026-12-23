/* Bought against sold per option contract. Run: npx tsx scripts/optSides.test.mts */
import assert from 'node:assert/strict';
import { lean, occ, tally } from '../src/lib/chart/optSides';
assert.equal(occ('SOXL', '2027-02-19', false, 30), 'SOXL270219P00030000');
assert.equal(occ('CRML', '2027-01-15', true, 2.5), 'CRML270115C00002500');
assert.equal(occ('BRK.B', '2027-01-15', true, 512.5), 'BRKB270115C00512500');
// Real trades from the SOXL 2/19 30 put, 23 Dec 2026, and one from the day before.
const T = (volume: string, time: string, side: string) => ({ volume, time, side });
const ticks = [T('5', '1798044268566', 'NB'), T('1199', '1798039295469', 'B'), T('1200', '1798039261354', 'S'), T('1000', '1798036619290', 'NS'), T('138', '1798036542993', 'N'), T('3', '1797971390160', 'S')];
const s = tally(ticks, '2026-12-23');
assert.deepEqual(s, { bought: 1204, sold: 2200, all: 3542, full: true });
assert.deepEqual([lean(s, false, 3542)!.to, lean(s, true, 3542)!.to, Math.round(lean(s, false, 3542)!.pct * 100)], ['up', 'down', 35]);   // puts sold lean up
assert.equal(lean(s, false, 28_652)!.part, true);                              // a small part of the day's volume
assert.equal(lean({ bought: 520, sold: 480, all: 1000, full: true }, true, 1000)!.to, 'even');
assert.equal(lean({ bought: 20, sold: 10, all: 30, full: true }, true, 30), null);
assert.equal(lean(undefined, true, 100), null);
assert.deepEqual(tally(null, '2026-12-23').all, 0);
console.log('optSides ok');
