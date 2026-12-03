/* scripts/fitOnce.test.mts — the VPCI tables' text size always settles (lib/chart/fitOnce). */
import assert from 'node:assert/strict';
import { settle, type Fit } from '../src/lib/chart/fitOnce';

// The loop that crashed the page: 10 measures as "11 fits", 11 measures as "only 10 fits", for ever.
let f: Fit | null = null, changes = 0;
for (let i = 0; i < 50; i++) { const n: Fit = settle(f, 'a', f?.px === 10 ? 11 : 10, false); if (f && (n.px !== f.px || n.stack !== f.stack)) changes++; f = n; }
assert.ok(changes <= 1, String(changes));
// Any answers at all, also flipping between stacked and side by side: settles in a few steps.
for (let seed = 1; seed < 400; seed++) {
  let x = seed, g: Fit | null = null, c = 0;
  const rnd = () => (x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let i = 0; i < 200; i++) { const n: Fit = settle(g, 'k', 9 + Math.floor(rnd() * 4), rnd() > 0.5); if (g && (n.px !== g.px || n.stack !== g.stack)) c++; g = n; }
  assert.ok(c <= 7, `${seed}: ${c}`);
}
assert.deepEqual(settle({ key: 'a', px: 9, stack: true }, 'b', 12, false), { key: 'b', px: 12, stack: false }, 'a new width starts again');
console.log('fit once: ok');
