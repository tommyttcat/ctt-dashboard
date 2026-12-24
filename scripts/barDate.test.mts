/* Daily bars keep their session date under the old and the new Polygon stamps. */
import assert from 'node:assert/strict';
import { barDate } from '../src/lib/barDate';
assert.equal(barDate(Date.parse('2026-12-04T05:00:00Z')), '2026-12-04');   // midnight New York, winter
assert.equal(barDate(Date.parse('2026-07-02T04:00:00Z')), '2026-07-02');   // midnight New York, summer
assert.equal(barDate(Date.parse('2026-12-07T02:00:00Z')), '2026-12-07');   // since 7 Dec 2026: 9 pm the evening before
assert.equal(barDate(Date.parse('2026-12-23T21:00:00Z')), '2026-12-23');   // whole-market bars: the close
console.log('bar dates ok');
