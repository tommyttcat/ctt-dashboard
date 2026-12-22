// scripts/tagRows.test.mts — lib/chart/tagRows: overlapping level names share a row, and no name is lost.
import assert from 'node:assert/strict';
import { tagRows } from '../src/lib/chart/tagRows.ts';
const show = (r: ReturnType<typeof tagRows>) => r.map(x => x.parts.map(p => p.text).join(' · '));
const T = (y: number, text: string, color = text) => ({ y, text, color });
// the owner's SOXL screenshot: 2 BD 36.06, SUP 36.04, BD 36.03, with RD 36.44 well above
const shot = [T(352, '2 BD', 'blue'), T(362, '● SUP', 'sup'), T(373, '● BD', 'bd'), T(270, '● RD', 'red')].map(t => ({ ...t, y: t.y === 270 ? 135 : 176 + (t.y - 352) / 2 }));
assert.deepEqual(show(tagRows(shot)), ['● RD', '● SUP · BD · 2 BD']);
assert.deepEqual(tagRows(shot)[1].parts.map(p => p.color), ['sup', 'bd', 'blue']);          // each keeps its colour
assert.deepEqual(show(tagRows(shot, () => false)), ['● RD', '2 BD', '● SUP', '● BD']);      // no room: as before
assert.deepEqual(show(tagRows([T(0, 'a'), T(9.5, 'b')])), ['a', 'b']);                       // far enough apart: untouched
assert.equal(tagRows([0, 5, 10, 15, 20, 25].map(y => T(y, `n${y}`))).flatMap(r => r.parts).length, 6);   // a long chain splits, loses none
assert.ok(tagRows([0, 5, 10, 15, 20, 25].map(y => T(y, `n${y}`))).length > 1);
assert.deepEqual(show(tagRows([T(3, ''), T(4, '5 RD')])), ['5 RD']);
console.log('tagRows ok');
