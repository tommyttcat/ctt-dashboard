// scripts/vpciMarket.test.mts — VPCI's Market profile on QQQ (lib/chart/vpciMarket).
import assert from 'node:assert/strict';
import { isMarketSym, marketCells, MARKET_LEFT, MARKET_RIGHT } from '../src/lib/chart/vpciMarket';
import type { VpciCell } from '../src/lib/chart/vpci';

const base = (['RVOL', 'VOL', '$VOL', 'CNF', 'TRD', 'VM', 'MST', 'RHY'] as const).map(key => ({ key, table: 'volume', text: 'x', tone: 'neutral', tip: '' }) as VpciCell)
  .concat((['CHG%', 'VTR', 'MF'] as const).map(key => ({ key, table: 'metrics', text: 'x', tone: 'neutral', tip: '' }) as VpciCell));
const x = { quotes: { BTC: { price: 52860.76, pct: -10.2 }, ETH: { price: 1567, pct: 0 }, VIX: { price: 18.3, pct: -5.4 } }, mkm: { mkm: 41, mkmSignal: 50, mkmRising: false, mkmTone: 'red' }, nh: 126, nl: 201 };
let c = marketCells(base, x);
assert.deepEqual(c.filter(v => v.table === 'metrics').map(v => v.key), [...MARKET_LEFT]);
assert.deepEqual(c.filter(v => v.table === 'volume').map(v => v.key), [...MARKET_RIGHT]);
const by = Object.fromEntries(c.map(v => [v.key, v]));
assert.equal(by.BTC.text, '52.86K'); assert.equal(by.BTC.tone, 'brightDown'); assert.equal(by.ETH.tone, 'neutral');
assert.equal(by.VIX.text, '−5.40%'); assert.equal(by.VIX.tone, 'brightUp'); assert.equal(by.MKM.text, '41 ↓');
assert.equal(by.MKT.text, '39'); assert.equal(by.MKT.tone, 'brightDown');
c = marketCells(base, { quotes: null, mkm: null, nh: null, nl: null });
assert.equal(c.find(v => v.key === 'MKT')!.text, '-'); assert.ok(!c.some(v => v.key === 'MKM'));
assert.ok(isMarketSym('qqq') && !isMarketSym('SPY'));
console.log('vpci market: ok');
