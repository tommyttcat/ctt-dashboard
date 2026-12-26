/* npx tsx scripts/desk.test.mts [live.json] — the Trading Desk's rules (lib/desk). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDesk, deskMarket, type DeskScan } from '../src/lib/desk';
import { checkedFor } from '../src/lib/scans/edge';
import { setEarnings, setMarketUp } from '../src/lib/scans/checklist';

const at = Date.parse('2026-12-24T18:00:00Z');
const base = { price: 100, changePct: 6, rsRating: 90, ema21: 95, ema50: 90, ema21Rising: true, distToEma21: 5, adrPct: 5, dayHigh: 101, dayLow: 94, rvolPace: 2.5, avgDollarVol: 2e8, stage: 'Stage 2A', pctOffHigh: -4, catalyst: 'Contracts', headline: 'Wins a large order' };
const sip = (rows: Record<string, unknown>[], tier: 'green' | 'yellow' | 'red' = 'green'): DeskScan => ({ src: 'sip', label: 'Stocks in Play', rows, tierOf: () => tier });
const go = (scans: DeskScan[], catalysts: unknown = null) => buildDesk({ scans, catalysts: catalysts as never, exposure: { qqq: 110, sma200: 100, breadth: 60 }, asOf: at, today: '2026-12-24' });

const d = go([sip([{ ticker: 'GOOD', ...base }, { ticker: 'DEAL', ...base, changePct: 95, headline: 'DEAL to be acquired by Ares for $11.00 in cash' }, { ticker: 'BUYER', ...base, changePct: 4, headline: 'BUYER agrees to buy a rival' },
  { ticker: 'THIN', ...base, avgDollarVol: 5e6 }, { ticker: 'SOON', ...base, earningsDate: '2026-12-26' }, { ticker: 'WEAK', ...base, rsRating: 20, price: 80, ema50: 90, dayHigh: 90, dayLow: 79, rvolPace: 0.6, stage: 'Stage 4B' }])]);
assert.deepEqual(d.day.map(i => i.t), ['BUYER', 'GOOD'], 'a buyout target, a thin name, earnings within 3 days and a weak name stay off; the buyer stays');
assert.match(d.pass.find(p => p.t === 'DEAL')!.reason, /deal price/);
assert.ok(d.pass.some(p => p.t === 'SOON') && d.pass.some(p => p.t === 'WEAK'));
assert.deepEqual(d.day[0].breaks, { at: 94, what: 'the day’s low' });
assert.equal(go([sip([{ ticker: 'RED', ...base }], 'red')]).day.length, 0, 'a red name is never an idea');
assert.equal(go([{ ...sip([{ symbol: 'SWG', ...base }]), src: 'swing' }]).swing[0].breaks!.at, 95);
const read = (runAt: string) => ({ runAt, ranked: [{ ticker: 'GOOD', name: 'Good Co', grade: 'A★', summary: 'Fresh read', tags: [], url: 'https://x.y' }], passed: [] });
assert.equal(go([sip([{ ticker: 'GOOD', ...base }])], read('2026-12-24T17:00:00Z')).day[0].why, 'Fresh read');
assert.equal(go([sip([{ ticker: 'GOOD', ...base }])], read('2026-12-23T17:00:00Z')).day[0].why, 'Wins a large order', "yesterday's read is not today's reason");
assert.equal(deskMarket({ qqq: 99, sma200: 100, breadth: 40 }).stance, 'Defensive');
assert.equal(deskMarket(null).stance, 'Unknown');
console.log('desk ok');

if (process.argv[2]) {
  const j = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  setMarketUp(j.exposure.qqq > j.exposure.sma200); setEarnings(j.dates);
  const scans = (j.scans as [string, string, Record<string, unknown>[]][]).map(([src, label, rows]) => ({ src, label, rows, tierOf: (r: Record<string, unknown>) => checkedFor(src, r)?.tier ?? null }));
  console.log(JSON.stringify(buildDesk({ scans, catalysts: j.catalysts, exposure: j.exposure, asOf: j.asOf }), null, 1));
}
