import assert from 'node:assert/strict';
import { earningsMapOf, slimEarnings } from '../src/lib/scans/scanEarnings';
const rows = slimEarnings([
  { symbol: 'AAA', date: '2026-12-28', epsActual: null, epsEstimated: 1 },
  { symbol: 'BBB', date: '2026-12-28', epsActual: 1.2, epsEstimated: 1, revenueActual: 5, revenueEstimated: 4 },
  { symbol: 'CCC', date: '2026-12-30', epsEstimated: -0.5 }, { symbol: 'CCC', date: '2026-12-27', epsActual: -0.25, epsEstimated: -0.5 },
  { symbol: 'BRK-B', date: '2026-12-29' }, { symbol: 'VOD.L', date: '2026-12-29' }, { symbol: 'ZERO', date: '2026-12-27', epsActual: 1, epsEstimated: 0 },
]);
const m = earningsMapOf(rows, '2026-12-28');
assert.equal(m.get('AAA')!.reported, false);            // today, no result yet
assert.equal(m.get('BBB')!.reported, true);
assert.equal(m.get('BBB')!.epsSurprisePct, 20);
assert.equal(m.get('CCC')!.date, '2026-12-27');         // earliest wins
assert.equal(m.get('CCC')!.epsSurprisePct, 50);
assert.equal(m.get('ZERO')!.epsSurprisePct, null);      // no divide by zero
assert.ok(m.has('BRK.B') && !m.has('VOD.L') && !m.has('VOD'));
console.log('scanEarnings ok');
