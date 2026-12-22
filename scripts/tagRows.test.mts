// scripts/tagRows.test.mts — lib/chart/tagRows: overlapping level names share a row, and no name is lost.
import assert from 'node:assert/strict';
import { joinNames, levelName, tagRows, zoneName } from '../src/lib/chart/tagRows.ts';
const show = (r: ReturnType<typeof tagRows>) => r.map(x => x.parts.map(p => p.text).join(' · '));
const T = (y: number, text: string, color = text) => ({ y, text, color });
// the owner's screenshot of 22 Dec: "● SUP · ● BD · ● RD ✕ · 5 RD ✕" on a 3-minute chart
const at = 37.5, shot = [T(270, levelName(37.9, at, ['2']), 'red'), T(100, 'RES', 'res'), T(176, levelName(37.2, at, ['3']), 'bd'), T(178, 'SUP', 'sup'), T(181, levelName(37.19, at, ['3']), 'green'), T(183, levelName(37.18, at, ['5']), 'green')];
assert.deepEqual(show(tagRows(shot)), ['● RES', '● 3/5', '● 2']);
assert.deepEqual(tagRows(shot)[1].parts, [{ text: '● 3/5', color: 'sup' }]);             // the zone sets the colour
assert.deepEqual(show(tagRows(shot.slice(2), () => false)), ['● 3', '● SUP', '● 3', '● 5']);   // no room: one by one, none lost
assert.deepEqual(show([{ y: 0, parts: joinNames([{ text: 'SUP · SUP W · SUP 45 3', color: 'x' }, { text: 'SUP D 15', color: 'y' }, { text: '● GLB', color: 'g' }, { text: 'RES 5', color: 'r' }]) }]), ['● 3/15/45 +2 · ● GLB · ● 5']);
assert.equal(levelName(38, 38, ['5', 'D']), 'SUP 5 D');
assert.equal(levelName(38, 38, ['3m']), 'SUP 3');
assert.deepEqual(show(tagRows([T(0, 'a'), T(9.5, 'b')])), ['a', 'b']);                       // far enough apart: untouched
assert.equal(tagRows([0, 5, 10, 15, 20, 25].map(y => T(y, `n${y}`))).flatMap(r => r.parts).length, 6);   // a long chain splits, loses none
assert.ok(tagRows([0, 5, 10, 15, 20, 25].map(y => T(y, `n${y}`))).length > 1);
assert.deepEqual(show(tagRows([T(3, ''), T(4, '5 RD')])), ['5 RD']);
// the strongest zone shows its timeframes too, alone or with a level on its line, and keeps its colour
assert.deepEqual(tagRows([T(4, zoneName('SUP', ['3m (chart)', '3', '15']), 'sup')])[0].parts, [{ text: '● 3/15', color: 'sup' }]);
assert.deepEqual(tagRows([T(3, 'SUP 5', 'bd'), T(4, zoneName('SUP', ['1H5', '3']), 'sup')])[0].parts, [{ text: '● 3/5/65', color: 'sup' }]);
assert.equal(joinNames([{ text: zoneName('RES', []), color: 'r' }])[0].text, '● RES');
console.log('tagRows ok');
