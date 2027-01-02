/* npx tsx scripts/yahooNews.test.mts — which Yahoo Finance stories reach the News tab. */
import assert from 'node:assert/strict';
import { parseRss, yahooNews, YAHOO_NAMES } from '../src/lib/news/yahoo';
import { TOPD } from '../src/lib/topd';
assert.deepEqual(Object.keys(YAHOO_NAMES).sort(), TOPD.map(n => n.t).sort(), 'follows TopD');
const now = Date.parse('2027-01-02T17:00:00Z'), Y = 'https://finance.yahoo.com/a/';
const item = (title: string, url = Y + title.length + title.slice(0, 3), h = 1, d = 'Some words.') => `<item><description>${d}</description><guid isPermaLink="false">x</guid><link>${url}</link><pubDate>${new Date(now - h * 3600_000).toUTCString()}</pubDate><title>${title}</title></item>`;
const rss = (...x: string[]) => `<?xml version="1.0"?><rss><channel><title>Yahoo</title>${x.join('')}</channel></rss>`;
const titles = (...x: string[]) => yahooNews([rss(...x)], now).map(i => i.title);
assert.deepEqual(parseRss(rss(item('S&amp;P 500 &quot;falls&quot;')))[0].title, 'S&P 500 "falls"'); assert.deepEqual(parseRss('<html>nope'), []);
const tsla = 'Tesla says sold record number of vehicles worldwide in 2026';
assert.deepEqual(yahooNews([rss(item(tsla)), rss(item(tsla))], now).map(i => i.tickers), [['TSLA']], 'one copy');
assert.deepEqual(titles(item('Micron rises', 'https://www.fool.com/x'), item('Micron sinks', 'http://finance.yahoo.com/x'), item('Micron jumps', 'https://finance.yahoo.com.evil.io/x')), [], 'Yahoo pages only');
assert.deepEqual(titles(item('3 Oil Stocks With Direct Exposure To Rising Crude Prices'), item('BC-Most Active Stocks'), item('Arista (ANET) Stock Could Be 29% Above Fair Value On Cash Flow'), item('Delta Stock And 2 Airlines Facing Higher Fuel Costs In 2027'), item('Cloudflare (NET) Falls More Steeply Than Broader Market: What Investors Need to Know'), item('What Cisco Shares AI Infrastructure Push Means For Shareholders')), []);
assert.deepEqual(titles(item('Oil climbs as Iran threatens ports', undefined, 50)), [], 'too old');
assert.deepEqual(yahooNews([rss(item('Net income at big banks rises'), item('New app lets users pay by phone'))], now).map(i => i.tickers), [[], []], 'NET and APP are also words');
assert.equal(titles(...[1, 2, 3, 4].map(n => item(`Nvidia signs supply deal number ${'x'.repeat(n)}`, undefined, n))).length, 3);
assert.equal(yahooNews([rss(item(tsla, undefined, 1, 'a '.repeat(200)))], now)[0].summary.length <= 241, true);
console.log('yahoo ok');
