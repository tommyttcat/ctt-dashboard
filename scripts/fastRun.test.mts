/* scripts/fastRun.test.mts — the 5-minute scan runs: the real vercel.json, in both seasons. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { inRegularHours, skipFastRun } from '../src/lib/fastRun';

const crons: { path: string; schedule: string }[] = JSON.parse(fs.readFileSync('vercel.json', 'utf8')).crons;
const list = (f: string) => f.split(',').flatMap(x => { const [a, b] = x.split('-').map(Number); return b == null ? [a] : Array.from({ length: b - a + 1 }, (_, i) => a + i); });
const runs = (path: string, y: number, mo: number, d: number) => crons.filter(c => c.path === path || c.path === `${path}?fast=1`).flatMap(c => {
  const [min, hr] = c.schedule.split(' ');
  return list(hr).flatMap(h => list(min).map(m => ({ at: new Date(Date.UTC(y, mo - 1, d, h, m)), fast: c.path.includes('fast=1') })));
}).sort((a, b) => a.at.getTime() - b.at.getTime());

for (const path of ['/api/scanner/run', '/api/ep9m/run', '/api/dvol/run']) {
  for (const [y, mo, d, season] of [[2026, 10, 28, 'EDT'], [2026, 12, 3, 'EST']] as const) {
    const real = runs(path, y, mo, d).filter(r => !skipFastRun(new Request(`https://x${path}${r.fast ? '?fast=1' : ''}`), r.at));
    const open = real.filter(r => inRegularHours(r.at));
    assert.equal(open.length, 78, `${path} ${season}: every 5 minutes of 6.5 hours`);
    for (let i = 1; i < open.length; i++) assert.equal(open[i].at.getTime() - open[i - 1].at.getTime(), 300_000, `${path} ${season} gap`);
    assert.ok(real.filter(r => r.fast).every(r => inRegularHours(r.at)), `${path} ${season}: no fast run outside regular hours`);
    assert.equal(open.filter(r => !r.fast).length, 26, `${path} ${season}: the 15-minute runs are all still there`);
  }
}
// closed day, early close, and a normal run is never skipped
const fast = new Request('https://x/api/scanner/run?fast=1'), normal = new Request('https://x/api/scanner/run');
assert.equal(skipFastRun(fast, new Date(Date.UTC(2026, 11, 25, 16, 0))), true, 'Christmas');
assert.equal(skipFastRun(fast, new Date(Date.UTC(2026, 10, 27, 17, 55))), false, 'early close, 12:55 ET');
assert.equal(skipFastRun(fast, new Date(Date.UTC(2026, 10, 27, 18, 0))), true, 'early close, 1:00 ET');
assert.equal(skipFastRun(normal, new Date(Date.UTC(2026, 11, 25, 16, 0))), false, 'normal runs keep their own rules');
console.log('fast runs: ok');
