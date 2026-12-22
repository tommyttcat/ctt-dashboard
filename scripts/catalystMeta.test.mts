// scripts/catalystMeta.test.mts — sector + usual volume on catalyst rows. npx tsx scripts/catalystMeta.test.mts   (no network, no KV)
import assert from 'node:assert/strict';
process.env.FMP_API_KEY = 'test';
const { addMeta, sectorOf } = await import('../src/lib/catalystMeta');
assert.equal(sectorOf({ sector: 'Consumer Defensive' }), 'Consumer Staples');
assert.equal(sectorOf({ sector: 'Basic Materials' }), 'Materials');
assert.equal(sectorOf({ sector: 'Healthcare' }), 'Health Care');
assert.equal(sectorOf({ sector: 'Financial Services', isEtf: true }), 'ETF');
assert.equal(sectorOf({ sector: '' }), null); assert.equal(sectorOf(null), null);
const row = (ticker: string, x = {}) => ({ ticker, name: '', grade: 'P2', summary: 's', tags: [], source: 'gapper', chg: null, vol: null, mktCap: null, url: null, ...x });
const pay = (rows: unknown[]) => ({ runAt: '', gappers: 0, earnings: 0, top: null, ranked: rows, passed: [] }) as never;
const asked: string[] = [];
const look = { sector: async (t: string) => { asked.push(`s:${t}`); return t === 'BAD' ? null : 'Energy'; }, avgVol: async (t: string) => { asked.push(`v:${t}`); return t === 'BAD' ? null : 100; } };
const p = pay([row('OLD'), row('NEW'), row('BAD')]) as { ranked: { sector?: string | null; avgVol?: number | null }[] };
await addMeta(p as never, pay([row('OLD', { sector: 'Materials', avgVol: 7 })]), look);
assert.deepEqual(p.ranked.map(r => [r.sector, r.avgVol]), [['Materials', 7], ['Energy', 100], [null, null]]);   // never undefined: GET fills once
assert.deepEqual(asked.sort(), ['s:BAD', 's:NEW', 'v:BAD', 'v:NEW']);
console.log('catalystMeta: all pass');
