// scripts/look.test.mts — indicator colours, transparency and width (lib/chart/look).
import assert from 'node:assert/strict';
import { cleanLooks, parseColor, restyle, LAYER_PARTS } from '../src/lib/chart/look';
assert.deepEqual(parseColor('#fff'), { hex: '#ffffff', a: 100 }); assert.deepEqual(parseColor('#03610333'), { hex: '#036103', a: 20 });
assert.deepEqual(parseColor('rgba(255, 255, 255, 0.5)'), { hex: '#ffffff', a: 50 }); assert.deepEqual(parseColor('rgb(1,2,3)'), { hex: '#010203', a: 100 }); assert.equal(parseColor('var(--up)'), null);
assert.equal(restyle('#d4a72c'), '#d4a72c', 'no look: untouched'); assert.equal(restyle('#d4a72c', { w: 3 }), '#d4a72c', 'a width alone leaves the colour');
assert.equal(restyle('#d4a72c', { a: 40 }), 'rgba(212,167,44,0.4)'); assert.equal(restyle('rgba(255,255,255,0.5)', { c: '#ff0000' }), 'rgba(255,0,0,0.5)', 'a new colour keeps the transparency');
assert.equal(restyle('#000000', { c: '#00ff00', a: 0 }), 'rgba(0,255,0,0)');
assert.deepEqual(cleanLooks({ ma: { c: '#AABBCC', a: 30.4, w: 2 }, bad: { c: 'red', a: 200, w: 9 }, x: 5 }), { ma: { c: '#aabbcc', a: 30, w: 2 } });
assert.equal(cleanLooks([]), undefined); assert.equal(cleanLooks({}), undefined); assert.equal(Object.keys(cleanLooks(Object.fromEntries(Array.from({ length: 99 }, (_, i) => [`k${i}`, { a: 1 }])))!).length, 60);
const keys = Object.values(LAYER_PARTS).flat().map(p => p.key); assert.equal(new Set(keys).size, keys.length, 'every part has its own key'); for (const p of Object.values(LAYER_PARTS).flat()) assert.ok(parseColor(p.def), p.key);
console.log('look: ok');
