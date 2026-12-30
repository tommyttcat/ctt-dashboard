import assert from 'node:assert/strict';
import { dayLevels, swingLevels, wallFor, wallText } from '../src/lib/planLevels';
import type { DBar } from '../src/lib/swingPlan';
import type { Bar5 } from '../src/lib/timeMachine';

const lv = [{ p: 101, name: 'a' }, { p: 101.1, name: 'b' }, { p: 103, name: 'c' }, { p: 98, name: 'd' }, { p: 104.9, name: 'e' }];
const up = wallFor(lv, 100, 105)!;
assert.deepEqual([up.price, up.names, up.more], [101, ['a', 'b'], 1], 'nearest first, close ones merged, the last 5% ignored');
assert.equal(wallText(up, true), 'Resistance at $101.00, 20% of the way to the target (a and b). 1 more level after it.');
assert.equal(wallFor(lv, 100, 96)!.price, 98, 'a short looks down'); assert.match(wallText(wallFor(lv, 100, 96)!, false), /^Support at \$98\.00, 50%/);
assert.equal(wallFor(lv, 105, 110), null); assert.equal(wallFor([{ p: 100, name: 'x' }], 100, 105), null, 'a level at the entry is not ahead of it');

/* 60 flat days with one spike high on day 40 that nothing closed above, and one on day 30 that a later close took out. */
const days: DBar[] = Array.from({ length: 60 }, (_, i) => ({ d: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10), o: 100, h: i === 40 ? 108 : i === 30 ? 104 : 101, l: 99, c: i === 35 ? 104.5 : 100, v: 1 }));
days[35].h = 104.6;
const highs = swingLevels(days, Date.parse('2026-12-30')).filter(l => l.name.endsWith(' high')).map(l => l.p);
assert.ok(highs.includes(108)); days[57].h = 103; assert.ok(swingLevels(days, Date.parse('2026-12-30')).some(l => l.p === 103), 'a peak two days old counts'); assert.ok(!highs.includes(104), 'closed above since');

const d2 = days.slice(-2), names = (t: string | null) => dayLevels([] as Bar5[], d2, t, 0).map(l => l.name);
assert.deepEqual(names(d2[1].d), ['Thursday’s high', 'Thursday’s low', 'today’s high so far', 'today’s low so far'], d2[0].d);
assert.deepEqual(names(null), ['Friday’s high', 'Friday’s low']);
console.log('plan levels ok');
