/* npx tsx scripts/sectorGroups.test.mts [screener.json] — industry groups and top stocks for the Sectors card. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { membersOf, sectorBlocks, type ScreenRow } from '../src/lib/chart/sectorGroups';
const row = (symbol: string, sector: string, industry: string, o: Partial<ScreenRow> = {}): ScreenRow => ({ symbol, sector, industry, price: 100, avgVolume: 5e6, marketCap: 5e10, ...o });
const chips = ['AAA', 'AAB', 'AAC'].map(t => row(t, 'Technology', 'Semiconductors'));
const m = membersOf([...chips, row('MU', 'Technology', 'Semiconductors'), row('SNDK', 'Technology', 'Computer Hardware'), row('WDC', 'Technology', 'Computer Hardware'), row('LONE', 'Technology', 'Communication Equipment'),
  row('THIN', 'Technology', 'Semiconductors', { avgVolume: 1000 }), row('PBR-A', 'Energy', 'Oil & Gas Integrated'), row('NOSEC', '', '')]);
const g = (t: string) => m.find(x => x.t === t)?.group;
assert.equal(g('AAA'), 'Semiconductors'); assert.equal(g('MU'), 'Memory & Storage'); assert.equal(g('LONE'), 'Other');
for (const t of ['THIN', 'PBR-A', 'NOSEC']) assert.equal(g(t), undefined);
const b = sectorBlocks(m, new Map([['AAA', 1], ['AAB', 3], ['AAC', -1], ['MU', 5]].map(([t, pct]) => [t as string, { price: 10, pct: pct as number }])));
assert.equal(b.length, 1); assert.deepEqual(b[0].groups.map(x => [x.name, x.avg, x.n]), [['Memory & Storage', 5, 1], ['Semiconductors', 1, 3]]);
assert.deepEqual(b[0].groups[1].top.map(x => x.t), ['AAB', 'AAA', 'AAC']); assert.equal(b[0].top[0].t, 'MU');
console.log('sector groups ok');
if (process.argv[2]) {
  const all = membersOf(JSON.parse(readFileSync(process.argv[2], 'utf8'))), by = new Map<string, string[]>();
  for (const x of all) { const k = `${x.sector} | ${x.group}`; by.set(k, [...(by.get(k) ?? []), x.t]); }
  console.log(all.length, 'stocks', by.size, 'groups', JSON.stringify(all).length, 'bytes'); for (const [k, v] of [...by].sort()) console.log(k, v.length, v.slice(0, 8).join(' '));
}
