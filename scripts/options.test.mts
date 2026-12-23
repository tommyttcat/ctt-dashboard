/* TradeStation options check. Run: npx tsx scripts/options.test.mts */
import assert from 'node:assert/strict';
import { gexReady, nextExpiry, optionsVerdict, slimOption, type OptCheck } from '../src/lib/broker/options';
const msg = { Delta: '0.52', Gamma: '0.09', ImpliedVolatility: '1.1', Bid: '0.80', Ask: '0.85', Last: '0.82', Volume: 1200, DailyOpenInterest: 3400, Legs: [{ Symbol: 'SOXL 261224C37', StrikePrice: '37', OptionType: 'Call' }] };
assert.deepEqual(slimOption(msg), { symbol: 'SOXL 261224C37', type: 'call', strike: 37, bid: 0.8, ask: 0.85, last: 0.82, volume: 1200, oi: 3400, delta: 0.52, gamma: 0.09, iv: 1.1 });
assert.equal(gexReady([slimOption(msg)!, slimOption({ ...msg, Gamma: undefined })!, slimOption({ ...msg, DailyOpenInterest: 0 })!]), 1);
assert.equal(slimOption({ ...msg, Legs: [{ Symbol: 'X', StrikePrice: '1', OptionType: 'Put' }] })!.type, 'put');
for (const o of [{ Heartbeat: 1 }, { StreamStatus: 'EndSnapshot' }, { Error: 'x' }, { Legs: [] }]) assert.equal(slimOption(o), null);
assert.equal(nextExpiry([{ Date: '2027-01-15T00:00:00Z' }, { Date: '2026-12-18T00:00:00Z' }, { Date: '2026-12-24T00:00:00Z' }], '2026-12-22'), '2026-12-24');
assert.equal(nextExpiry([{ Date: '2026-12-22T00:00:00Z' }], '2026-12-22'), '2026-12-22'); assert.equal(nextExpiry(undefined, '2026-12-22'), null);
const ok: OptCheck = { symbol: 'SOXL', expiry: '2026-12-24', contracts: 20, quoted: 20, greeks: true, gexReady: 18, strikes: 10, delayed: false, error: null };
assert.match(optionsVerdict(ok), /work, live\. 20 contracts/); assert.match(optionsVerdict({ ...ok, delayed: true }), /DELAYED/);
assert.match(optionsVerdict({ ...ok, delayed: null }), /didn't say/); assert.match(optionsVerdict({ ...ok, contracts: 0, quoted: 0, error: 'not entitled' }), /no options data\. not entitled/);
assert.match(optionsVerdict({ ...ok, quoted: 0 }), /no bid or ask/);
assert.match(optionsVerdict(ok), /GEX is possible: 18 contracts over 10 strikes/); assert.match(optionsVerdict({ ...ok, gexReady: 0 }), /GEX is NOT possible/);
console.log('options ok');
