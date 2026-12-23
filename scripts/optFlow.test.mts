/* Busiest option contracts. Run: npx tsx scripts/optFlow.test.mts */
import assert from 'node:assert/strict';
import { optFlow, shown, sinceLast } from '../src/lib/chart/optFlow';
import type { OptRow } from '../src/lib/broker/options';
const R = (symbol: string, type: 'call' | 'put', strike: number, volume: number | null, mid: number, oi = 100, delta = 0.4) => ({ exp: '2026-12-24', r: { symbol, type, strike, bid: mid - 0.05, ask: mid + 0.05, last: null, volume, oi, delta, gamma: 0.1, iv: 0.5 } as OptRow });
const chain = [R('A', 'call', 38, 10_000, 1), R('B', 'put', 37, 5_000, 1, 9000), R('C', 'call', 40, 500, 0.5), R('D', 'call', 20, 90_000, 17, 10, 0.99), R('E', 'call', 39, null, 1)];
const before = (rows: typeof chain) => ({ at: 5, flow: optFlow(rows) });
const f = optFlow(chain);
assert.deepEqual([shown(f, true), shown(f, false)].map(l => l.map(r => [r.id, r.usd, r.now])), [[['A', 1e6, null]], [['B', 5e5, null]]]);   // C too small, D stands in for the stock, E not traded
assert.deepEqual([f.calls, f.puts, sinceLast(f, null).prevAt], [1_025_000, 500_000, null]);
const two = [...chain, R('F', 'call', 41, 5_000, 1)];
const g = sinceLast(optFlow(two), before([R('A', 'call', 38, 9_900, 1), R('F', 'call', 41, 1_000, 1)]));
assert.deepEqual(shown(g, true).map(r => [r.id, r.now]), [['F', 400_000], ['A', 10_000]]);         // busiest right now leads
assert.equal(g.rows.find(r => r.id === 'C')!.now, null);                                           // not in the look before: unknown
assert.equal(sinceLast(optFlow([R('A', 'call', 38, 5000, 1)]), before([R('A', 'call', 38, 9_900, 1)])).rows[0].now, null);   // a new day: volume started over
console.log('optFlow ok');
