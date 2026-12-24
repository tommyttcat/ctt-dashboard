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
// The chart: candles never straddle 1 pm, and nothing after it counts as regular hours.
{ const { bucketStart, bucketEnd } = await import('../src/lib/chart/resample'), { inRth } = await import('../src/lib/marketCalendar'), { vwapChop } = await import('../src/lib/chart/vwapChop');
  for (const n of [1, 3, 5, 15, 45, 65]) for (let m = 570; m < 1020; m++) { const s = bucketStart(m, n, 780), e = bucketEnd(m, n, 780); assert.ok(s <= m && m < e && !(s < 780 && e > 780), `${n} ${m}`); }
  assert.ok(inRth('2026-12-24', 779) && !inRth('2026-12-24', 780) && inRth('2026-12-23', 959) && !inRth('2026-12-23', 960));
  const t0 = Date.parse('2026-12-24T14:30:00Z'), bar = (i: number, c: number) => ({ t: t0 + i * 60_000, o: c, h: c + 0.1, l: c - 0.1, c, v: 1000 });
  const day = Array.from({ length: 210 }, (_, i) => bar(i, 40 + (Math.floor(i / 6) % 2 ? 0.2 : -0.2))), after = Array.from({ length: 60 }, (_, i) => bar(210 + i, 40 + (Math.floor(i / 3) % 2 ? 0.2 : -0.2)));
  assert.deepEqual(vwapChop([...day, ...after]), vwapChop(day)); }
console.log('halfDay ok');
