// scripts/vpciGoHeld.test.mts — lib/chart/vpci: MST never says GO with 3+ of its basics down, nor STP with 3+ up (owner, 22 Dec 2026), and still says both otherwise.
import assert from 'node:assert/strict';
import { vpci } from '../src/lib/chart/vpci.ts';
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const bars: { t: number; o: number; h: number; l: number; c: number; v: number }[] = [];
let p = 40, drift = 0;
for (let d = 0; d < 6; d++) for (let m = 0; m < 390; m++) {   // 9:30-16:00 ET, 14-21 Dec 2026, weekdays
  const day = [14, 15, 16, 17, 18, 21][d]; if (m % 25 === 0) drift = (rnd() - 0.5) * 0.06;
  const o = p, c = o + drift + (rnd() - 0.5) * 0.12, h = Math.max(o, c) + rnd() * 0.05, l = Math.min(o, c) - rnd() * 0.05;
  bars.push({ t: Date.UTC(2026, 11, day, 14, 30 + m), o, h, l, c, v: Math.round(3e5 + rnd() * 9e5) }); p = c;
}
const r = vpci({ bars, chartTf: 1 });
const go = r.perBar.mst.map((x, i) => ({ i, t: x.text })).filter(x => x.t.startsWith('GO')), stps = r.perBar.mst.map((x, i) => ({ i, t: x.text })).filter(x => x.t.startsWith('STP')), stp = stps.length;
const bad = go.filter(x => Number(r.series.basicsDown[x.i]) >= 3), badStp = stps.filter(x => Number(r.series.basicsUp[x.i]) >= 3);
console.log(`bars ${bars.length} · GO ${go.length} · STP ${stp} · GO with 3+ basics down ${bad.length} · STP with 3+ up ${badStp.length}`);
assert.ok(go.length > 20 && stp > 20, 'the sample has signals of both kinds');
assert.equal(bad.length, 0);
assert.equal(badStp.length, 0);
console.log('vpciGoHeld ok');
