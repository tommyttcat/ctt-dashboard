/* scripts/gex.test.mts — lib/chart/gex (dealer gamma, walls, flip, which expirations). Run: npx tsx scripts/gex.test.mts */
import assert from 'node:assert/strict';
import { bsGamma, computeGex, pickExpiries, yearsTo } from '../src/lib/chart/gex';
const now = Date.parse('2026-12-04T15:00:00Z'), exp = '2026-12-18';
assert.ok(Math.abs(bsGamma(100, 100, 30 / 365, 0.2) - 0.0693) < 0.002);
assert.equal(bsGamma(100, 100, 0, 0.2), 0);
assert.ok(yearsTo('2026-12-04', Date.parse('2026-12-04T22:00:00Z')) > 0);
let r = computeGex([{ strike: 100, call: true, exp, oi: 1000, gamma: 0.05, iv: 0.3 }, { strike: 95, call: false, exp, oi: 400, gamma: 0.03, iv: 0.3 }], 100, now);
assert.equal(Math.round(r.net), 500000 - 120000);
assert.deepEqual([r.callWall, r.putWall, r.through], [100, 95, exp]);
// The biggest call strike under the price is no ceiling, the biggest put over it no floor.
r = computeGex([[98, true, 9000], [104, true, 2000], [106, true, 1000], [103, false, 9000], [97, false, 500]].map(([strike, call, oi]) => ({ strike, call, exp, oi, gamma: 0.05, iv: 0.3 }) as never), 101, now);
assert.deepEqual([r.callWall, r.putWall], [104, 97]);
// Calls above, puts below: positive at spot, turning negative on the way down.
r = computeGex([{ strike: 110, call: true, exp, oi: 1000, gamma: 0, iv: 0.3 }, { strike: 90, call: false, exp, oi: 3000, gamma: 0, iv: 0.3 }], 103, now);
assert.ok(r.net > 0 && r.flip! < 103 && r.flip! > 90);
r = computeGex([{ strike: 100, call: true, exp, oi: 0, gamma: 0.05, iv: 0.3 }], 100, now);
assert.deepEqual([r.n, r.net, r.flip, r.callWall], [0, 0, null, null]);
const D = (l: string[]) => l.map(d => ({ Date: `${d}T00:00:00Z` }));
// QQQ, daily expirations: the next 4, the Friday after, the January monthly.
assert.deepEqual(pickExpiries(D(['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-08', '2027-01-15', '2027-02-19']), '2026-12-23'),
  ['2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29', '2027-01-08', '2027-01-15']);
assert.deepEqual(pickExpiries(D(['2027-01-15', '2027-02-19']), '2026-12-23'), ['2027-01-15', '2027-02-19']);
assert.deepEqual(pickExpiries(undefined, '2026-12-23'), []);
console.log('gex ok');
