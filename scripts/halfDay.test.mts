/* Half days: after hours is 1-5 pm ET. Run: npx tsx scripts/halfDay.test.mts */
import assert from 'node:assert/strict';
import { getMarketSession } from '../src/lib/indicators/marketScorecard';
const at = (d: string, t: string, z = '-05:00') => getMarketSession(new Date(`${d}T${t}:00${z}`));
for (const [t, want] of [['03:59', 'Closed'], ['04:00', 'Pre-Market'], ['09:30', 'Open'], ['12:59', 'Open'], ['13:00', 'Post-Market'], ['16:59', 'Post-Market'], ['17:00', 'Closed']] as const) {
  assert.equal(at('2026-12-24', t), want, `24 Dec ${t}`); assert.equal(at('2026-11-27', t), want, `27 Nov ${t}`);
}
for (const [t, want] of [['09:29', 'Pre-Market'], ['13:00', 'Open'], ['15:59', 'Open'], ['16:00', 'Post-Market'], ['19:59', 'Post-Market'], ['20:00', 'Closed'], ['00:10', 'Closed']] as const) assert.equal(at('2026-12-23', t), want, `23 Dec ${t}`);
assert.equal(at('2026-12-25', '11:00'), 'Closed'); assert.equal(at('2026-12-26', '11:00'), 'Closed');
assert.equal(at('2026-07-01', '15:59', '-04:00'), 'Open'); assert.equal(at('2026-07-01', '16:00', '-04:00'), 'Post-Market');
console.log('halfDay ok');
