// scripts/cryptoNews.test.mts — one copy of each crypto story, no price guesses (lib/news/crypto). Headlines from 3 Dec 2026.
import assert from 'node:assert/strict';
import { cryptoNews, sameStory } from '../src/lib/news/crypto';

const row = (symbol: string, title: string, publisher: string, at: string, url = `https://x/${title.slice(0, 30).replace(/\W/g, '-')}`) => ({ symbol, title, publisher, publishedDate: `2026-12-03 ${at}`, url, text: 'Some text about it.' });
const out = cryptoNews([
  row('BTCUSD', 'Bitcoin Crashes 12% on AI Encryption Scare: Cloudflare, Palo Alto and Quantinuum Cash In', 'Benzinga', '09:08:26'),
  row('BTCUSD', 'Bitcoin tumbles 12% amid AI encryption fears, hits lowest since August 2024', 'Crypto Briefing', '08:25:16'),
  row('ETHUSD', 'Why Is Starknet Up 20% While Bitcoin and Ethereum Crash?', 'Coinpaper', '08:53:18', 'https://x/stark'),
  row('BTCUSD', 'Why Is Starknet Up 20% While Bitcoin and Ethereum Crash?', 'Coinpaper', '08:53:18', 'https://x/stark'),
  row('ETHUSD', 'Ethereum Price Prediction: Could ETH Crash to $1,250 Before Year-End?', 'Coinpaper', '08:13:32'),
  row('BTCUSD', 'Dormant Bitcoin Wallets Move 1,249 BTC as Price Nears $52,000', 'Blockonomi', '08:55:56'),
  row('BTCUSD', 'CME Bitcoin futures open interest hit a three-year low as offshore positions swelled', 'CryptoSlate', '09:12:18'),
  row('DOGEUSD', 'Dogecoin falls with the market', 'Decrypt', '09:00:00'),
]);
assert.deepEqual(out.map(x => x.publisher), ['CryptoSlate', 'Benzinga', 'Coinpaper'], JSON.stringify(out.map(x => x.title)));
assert.deepEqual(out[2].coins, ['BTC', 'ETH'], 'one story, both coins, biggest first');
assert.equal(out[1].publishedUtc, '2026-12-03T14:08:26.000Z', 'New York time in winter');
assert.ok(sameStory('Bitcoin Drops 13.66% in Biggest One-Day Fall Since FTX Collapse', 'Bitcoin falls 13.66%, its biggest one-day drop since FTX'));
assert.ok(!sameStory('Musk Says Bitcoin Remains Safe From Quantum Attacks For Now', 'Bitcoin longs suffer largest centralized exchange liquidations in five years'));
const many = cryptoNews(['alpha beta', 'gamma delta', 'epsilon zeta'].map((t, i) => row('BTCUSD', `Bitcoin ${t} story${i}`, 'Same', `09:0${i}:00`)));
assert.equal(many.length, 2, 'at most two from one site');
assert.deepEqual(cryptoNews([{ symbol: 'BTCUSD', title: 'x', url: 'javascript:1' }]), []);
console.log('crypto news: ok');
