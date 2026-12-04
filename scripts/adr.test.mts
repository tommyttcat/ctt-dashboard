/* scripts/adr.test.mts — lib/chart/adr: ADR% over the last 20 completed days. */
import assert from 'node:assert/strict';
import { adrPct } from '../src/lib/chart/adr';

const day = (i: number) => Date.UTC(2026, 10, 1 + i, 12);
const dateOf = (t: number) => new Date(t).toISOString().slice(0, 10);
// 25 days: the first 5 with a 10% range, the last 20 with a 5% range (h/l = 1.05)
const bars = Array.from({ length: 25 }, (_, i) => ({ t: day(i), h: i < 5 ? 110 : 105, l: 100 }));
assert.equal(adrPct(bars, '2026-12-31', dateOf)!.toFixed(4), '5.0000', 'last 20 days only');
// today's forming bar (tiny range) is left out: still the same 20 completed days
const withToday = [...bars, { t: day(25), h: 100.1, l: 100 }];
assert.equal(adrPct(withToday, dateOf(day(25)), dateOf)!.toFixed(4), '5.0000', "today's bar left out");
// the same bar on a later day counts as completed
assert.equal(adrPct(withToday, '2027-01-05', dateOf)!.toFixed(4), ((19 * 0.05 + 0.001) / 20 * 100).toFixed(4));
// too short
assert.equal(adrPct(bars.slice(0, 19), '2027-01-01', dateOf), null);
console.log('adr: ok');
