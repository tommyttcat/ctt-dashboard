// scripts/largeOrders.test.mts — the Institutional Buys card's rules (lib/largeOrders).
import assert from 'node:assert/strict';
import { buildRows, nameOf, nextUp, type LoState } from '../src/lib/largeOrders';

const day = (date: string, i: number, o: number) => ({ date, largeIn: i, largeOut: o, mediumIn: 5e6, mediumOut: 4e6, smallIn: 1e6, smallOut: 2e6 });
const now = Date.parse('2026-12-02T19:00:00Z');
const mk = (rows: [string, number, number][], at = now) => nameOf(rows.map(r => day(...r)), at)!;
const state: LoState = { uniAt: now, uniDay: '2026-12-02', uni: ['UP', 'LEAN', 'DN', 'EVEN', 'TINY', 'OLD', 'STALE'].map(t => ({ t })), names: {
  UP: mk([['20261130', 9e6, 8e6], ['20261201', 9e6, 8e6], ['20261202', 70e6, 30e6]]),          // 70%, 3 days
  LEAN: mk([['20261201', 1e6, 8e6], ['20261202', 57e6, 43e6]]),                                  // 57%, 1 day
  DN: mk([['20261201', 1e6, 8e6], ['20261202', 28.8e6, 62.3e6]]),                                // PANW on 2 Dec: 32%
  EVEN: mk([['20261202', 252e6, 239e6]]),                                                        // AMD on 2 Dec: 51%
  TINY: mk([['20261202', 2e6, 0.5e6]]),                                                          // 80% but $1.5M
  OLD: mk([['20261201', 90e6, 10e6]]),                                                           // another session
  STALE: mk([['20261202', 90e6, 10e6]], now - 2 * 3_600_000),
} };
const p = buildRows(state);
assert.equal(p.session, '2026-12-02'); assert.equal(p.checked, 5);
assert.deepEqual(p.buy.map(r => [r.t, r.tier, r.days]), [['UP', 'green', 3], ['LEAN', 'yellow', 1]]);
assert.deepEqual(p.sell.map(r => [r.t, r.tier, r.days]), [['DN', 'red', 2]]);
assert.equal(p.buy[0].net, 40e6); assert.equal(p.buy[0].med, 1e6);
assert.equal(nextUp([{ t: 'A' }, { t: 'STALE' }, { t: 'UP' }], state.names, 2).join(), 'A,STALE', 'never asked, then oldest');
assert.equal(nameOf([], now), null); assert.equal(nameOf([day('20261202', 0, 0)], now), null, 'no large orders yet');
console.log('large orders: ok');
