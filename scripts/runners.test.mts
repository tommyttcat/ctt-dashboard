/* npx tsx scripts/runners.test.mts [quotes.json] — Low-Price Runners' rules (lib/scans/runners). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { activeOf, finishActive, finishRunners, runnerCandidates, runnerRvol } from '../src/lib/scans/runners';
const q = (sym: string, price: number, prevClose: number, volume = 2e6) => ({ sym, price, prevClose, volume });
const c = runnerCandidates([q('EDGE', 1.25, 1, 1e6), q('BIG', 14, 1.85, 1e8), q('SUB', 0.99, 0.5), q('HIGH', 20.01, 10), q('SLOW', 1.24, 1), q('THIN', 5, 2, 999_999), q('ABCDW', 5, 2), q('NEW', 5, 0)]);
assert.deepEqual(c.map(x => x.t), ['BIG', 'EDGE'], 'only names passing every rule, biggest move first');
// 24 Nov 2026 (a full day): 11:00 ET is 30% of a day's volume; after the close the whole day counts.
const at11 = Date.parse('2026-11-24T16:00:00Z'), close = Date.parse('2026-11-24T21:00:00Z');
assert.equal(+runnerRvol(3e6, 1e6, at11).toFixed(2), 10); assert.equal(runnerRvol(3e6, 1e6, close), 3);
const f = finishRunners({ at: close, rows: ['A', 'FUND', 'LOW', 'NOHIST', 'MISSING'].map(t => ({ t, price: 5, pct: 30, vol: 5e6 })) },
  { A: { avg: 1e6, fund: false }, FUND: { avg: 1e5, fund: true }, LOW: { avg: 1.1e6, fund: false }, NOHIST: { avg: null, fund: false } });
assert.deepEqual(f.map(x => [x.t, x.rvol]), [['A', 5]]);
// the Trading Desk's volume leaders: most shares first, $3 and up, funds kept; % VOL is against a full day, RVOL against the time of day
const act = activeOf([q('MID', 10, 10, 5e6), q('TOP', 3, 2, 9e6), q('PENNY', 0.2, 0.1, 9e9), q('ABCDW', 5, 2, 9e9), q('NONE', 10, 10, 0)]);
assert.deepEqual(act.map(x => [x.t, x.pct]), [['TOP', 50], ['MID', 0]]);
assert.deepEqual(finishActive([{ t: 'A', price: 5, pct: 1, vol: 3e6 }, { t: 'B', price: 5, pct: 1, vol: 1 }], at11, t => (t === 'A' ? 5e6 : null), at11).map(x => [x.rvol, x.pctVol]), [[2, 60], [null, null]]);
console.log('runners ok');
if (process.argv[2]) console.log(runnerCandidates(JSON.parse(readFileSync(process.argv[2], 'utf8')).map((x: Record<string, number | string>) => q(String(x.symbol), +x.price, +x.previousClose, +x.volume))));
