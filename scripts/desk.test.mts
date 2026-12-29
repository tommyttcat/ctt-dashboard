/* npx tsx scripts/desk.test.mts [live.json] — the Trading Desk's rules (lib/desk). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDesk, deskMarket, deskStats, leaderRows, sortVolume, type DeskScan } from '../src/lib/desk';
import { checkedFor } from '../src/lib/scans/edge';
import { setEarnings, setMarketUp } from '../src/lib/scans/checklist';

const at = Date.parse('2026-12-24T18:00:00Z');
const base = { price: 100, changePct: 6, rsRating: 90, ema21: 95, ema50: 90, ema21Rising: true, distToEma21: 5, adrPct: 5, dayHigh: 101, dayLow: 94, rvolPace: 2.5, avgDollarVol: 2e8, stage: 'Stage 2A', pctOffHigh: -4, catalyst: 'Contracts', headline: 'Wins a large order' };
const sip = (rows: Record<string, unknown>[], tier: 'green' | 'yellow' | 'red' = 'green'): DeskScan => ({ src: 'sip', label: 'Stocks in Play', rows, tierOf: () => tier });
const go = (scans: DeskScan[], catalysts: unknown = null) => buildDesk({ scans, catalysts: catalysts as never, exposure: { qqq: 110, sma200: 100, breadth: 60 }, asOf: at, today: '2026-12-24' });

const d = go([sip([{ ticker: 'GOOD', ...base }, { ticker: 'DEAL', ...base, changePct: 95, headline: 'DEAL to be acquired by Ares for $11.00 in cash' }, { ticker: 'BUYER', ...base, changePct: 4, headline: 'BUYER agrees to buy a rival' },
  { ticker: 'THIN', ...base, avgDollarVol: 5e6 }, { ticker: 'SOON', ...base, earningsDate: '2026-12-26' }, { ticker: 'WEAK', ...base, rsRating: 20, price: 80, ema50: 90, dayHigh: 90, dayLow: 79, rvolPace: 0.6, stage: 'Stage 4B' }])]);
assert.deepEqual(d.day.map(i => i.t).sort(), ['BUYER', 'GOOD'], 'a buyout target, a thin name, earnings within 3 days and a weak name stay off; the buyer stays');
assert.match(d.pass.find(p => p.t === 'DEAL')!.reason, /deal price/);
assert.ok(d.pass.some(p => p.t === 'SOON') && d.pass.some(p => p.t === 'WEAK'));
assert.deepEqual(d.day[0].breaks, { at: 94, what: 'the day’s low' });
assert.equal(go([sip([{ ticker: 'RED', ...base }], 'red')]).day.length, 0, 'a red name is never an idea');
assert.equal(go([{ ...sip([{ symbol: 'SWG', ...base, changePct: 0.5 }]), src: 'swing' }]).swing[0].breaks!.at, 95);
const read = (runAt: string) => ({ runAt, ranked: [{ ticker: 'GOOD', name: 'Good Co', grade: 'A★', summary: 'Fresh read', tags: [], url: 'https://x.y' }], passed: [] });
assert.equal(go([sip([{ ticker: 'GOOD', ...base }])], read('2026-12-24T17:00:00Z')).day[0].why, 'Fresh read');
assert.equal(go([sip([{ ticker: 'GOOD', ...base }])], read('2026-12-23T17:00:00Z')).day[0].why, 'Wins a large order', "yesterday's read is not today's reason");
assert.equal(deskMarket({ qqq: 99, sma200: 100, breadth: 40 }).stance, 'Defensive');
assert.equal(deskMarket(null).stance, 'Unknown');
// 29 Dec 2026, "seems like random stocks": every rule keeps a name off on its own, and ties never fall back to A to Z
const off = (x: Record<string, unknown>, why: RegExp) => { const o = go([sip([{ ticker: 'X', ...base, rsRating: 50, ...x }])]); assert.equal(o.day.length + o.swing.length, 0, JSON.stringify(x)); assert.match(o.pass[0]?.reason ?? '', why); };
off({ newsCausal: false }, /no news that explains/); off({ headline: 'X Investors Have Opportunity to Join X Fraud Investigation with SBS Law' }, /no news that explains/);
off({ headline: 'X Announces Renewal of Normal Course Issuer Bids' }, /no news that explains/);
off({ rvolPace: 1.1 }, /1\.1x/); off({ dayLow: 99.5, dayHigh: 110 }, /gave back/);
// a gap that holds stays: 45% of its range since the open, but two thirds of the gain kept (IONQ, 29 Dec 2026)
assert.equal(go([sip([{ ticker: 'IONQ', ...base, price: 32.91, changePct: 11.3, dayHigh: 34.45, dayLow: 31.65, ema21: 31, ema50: 30 }])]).day[0].t, 'IONQ');
const sw = (x: Record<string, unknown>) => ({ ...base, changePct: 0.5, headline: undefined, ...x });
const swing = (rows: Record<string, unknown>[]) => go([{ ...sip(rows), src: 'swing', label: 'Swing' }]);
assert.deepEqual(swing([{ symbol: 'AAA', ...sw({ rsRating: 88 }) }, { symbol: 'ZZZ', ...sw({ rsRating: 98 }) }]).swing.map(i => i.t), ['ZZZ', 'AAA'], 'the stronger leader first');
for (const x of [{ rsRating: 80 }, { avgDollarVol: 5e7 }, { adrPct: 2 }, { price: 8, ema21: 7.6, ema50: 7 }, { ema21Rising: false }]) assert.equal(swing([{ symbol: 'X', ...sw(x) }]).swing.length, 0, JSON.stringify(x));
assert.match(swing([{ symbol: 'X', ...sw({ distToEma21: 14 }) }]).pass[0].reason, /Wait for a pullback/);
const pair = go([sip([{ ticker: 'P1', ...base, rvolPace: 5 }, { ticker: 'P2', ...base }])]);
assert.equal(pair.day.length, 1, 'one card per story'); assert.ok(pair.day[0].pros.includes('Same news is moving P2 too'));
const lead = leaderRows({ gainers: [{ t: 'LDR', n: 'Leader Inc', price: 100, chg: 1, track: 50, vol: 2e6, rsRating: 95, ema50: 90, ema21Rising: true, distToEma21: 4, adrPct: 5, stg: '2A' }] });
assert.equal(go([{ src: 'leaders', label: 'Liquid Leaders', rows: lead, tierOf: () => null }]).swing[0].t, 'LDR');
console.log('desk ok');

if (process.argv[2]) {
  const j = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  setMarketUp(j.exposure.qqq > j.exposure.sma200); setEarnings(j.dates);
  const scans = (j.scans as [string, string, Record<string, unknown>[]][]).map(([src, label, rows]) => ({ src, label, rows, tierOf: (r: Record<string, unknown>) => checkedFor(src, r)?.tier ?? null }));
  console.log(JSON.stringify(buildDesk({ scans, catalysts: j.catalysts, exposure: j.exposure, asOf: j.asOf }), null, 1));
}

// the card's numbers: the scan's own pace wins; without one, volume is paced to 11:00 ET (30% of a day); % VOL is of a full day
const at11 = Date.parse('2026-11-24T16:00:00Z');
const st = deskStats({ price: 10, vol: 3e6, avgVol: 5e6, rsRating: 91, adrPct: 4, stage: 'Stage 2A', float: 2e7 }, at11);
assert.deepEqual([st.vol, st.dvol, +(st.rvol ?? 0).toFixed(1), st.pctVol, st.rs, st.adr, st.stage, st.float], [3e6, 3e7, 2, 60, 91, 4, '2A', 2e7]);
assert.equal(deskStats({ rvolPace: 2.5, rvol: 0.4 }, at11).rvol, 2.5);
assert.equal(deskStats({ rvol: 0.4 }, at11).pctVol, 40, 'no average volume on the row: from its raw RVOL');
assert.deepEqual(deskStats({}, null), { vol: null, dvol: null, rvol: null, pctVol: null, rs: null, adr: null, stage: '', float: null });
console.log('desk stats ok');
// Highest volume: RVOL first, ties by $VOL, unknown RVOL last in either direction
const vr = (t: string, price: number, vol: number, rvol: number | null) => ({ t, price, pct: 1, vol, rvol, pctVol: null });
const vs = [vr('LOW', 10, 1e6, 0.5), vr('NONE', 500, 9e6, null), vr('TIE', 10, 1e6, 2), vr('TIEBIG', 50, 1e6, 2), vr('TOP', 3, 1e6, 9)];
assert.deepEqual(sortVolume(vs, 'rvol', false).map(x => x.t), ['TOP', 'TIEBIG', 'TIE', 'LOW', 'NONE']);
assert.deepEqual(sortVolume(vs, 'rvol', true).map(x => x.t), ['LOW', 'TIEBIG', 'TIE', 'TOP', 'NONE']);
assert.equal(sortVolume(vs, 'dvol', false)[0].t, 'NONE'); assert.equal(sortVolume(vs, 't', true)[0].t, 'LOW');
console.log('volume sort ok');
