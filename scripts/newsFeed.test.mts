/* One feed, no repeats (lib/newsFeed). Headlines are real ones from 2 Jan 2027. */
import assert from 'node:assert/strict';
import { allView, buildFeed, sameNews, streetOrder, type FeedItem } from '../src/lib/newsFeed';
import { isLawsuitNoise } from '../src/lib/newsView';
import { YAHOO_NAMES } from '../src/lib/news/yahoo';

let n = 0;
const it = (from: FeedItem['from'], headline: string, tickers: string[], mins: number | null, o: Partial<FeedItem> = {}): FeedItem =>
  ({ id: `${++n}`, from, tag: 'general', headline, summary: '', url: `https://x.com/${n}`, tickers, mins, publisher: `P${n}`, ...o });
const names = (t: string) => YAHOO_NAMES[t] ?? null, mine = (t: string) => t === 'TSLA' || t === 'NVDA';
const build = (xs: FeedItem[], skip: string[] = []) => buildFeed(xs, mine, { ownNames: names, skip });

// Three sites on Tesla's delivery record are one story; other Tesla news is not folded into it.
const rec = [it('yahoo', 'Tesla says sold record number of vehicles worldwide in 2026', ['TSLA'], 29, { summary: 'Long summary' }),
  it('wire', 'Tesla sets annual delivery record of 1.84M vehicles as Q4 tops estimates', ['TSLA'], 36, { publisher: 'StockAnalysis' }),
  it('wire', "Musk needs new plan for Tesla after SpaceX mega-deal collapses", ['TSLA'], 300)];
const f = build(rec);
assert.equal(f.length, 2);
assert.equal(f[0].headline, rec[0].headline);
assert.deepEqual(f[0].also, [{ publisher: 'StockAnalysis', url: rec[1].url }]);
assert.equal(sameNews(rec[0], it('board', "Tesla's Optimus Gen 3 Is Finally Here", ['TSLA'], 120), names), false);

// The same link is one story whatever the headline; a day apart is not, unless the link matches.
assert.equal(build([it('wire', 'One way to say it', ['F'], 5, { url: 'https://www.a.com/s/?x=1' }), it('yahoo', 'Completely different words', [], 9, { url: 'https://a.com/s' })]).length, 1);
assert.equal(sameNews(rec[0], { ...rec[1], mins: 36 + 1500 }, names), false);
// No stock in common needs more than two shared words.
assert.equal(sameNews(it('wire', 'Dow Dips Over 250 Points; Jobless Claims Edge Higher', ['WNW'], 5), it('wire', 'Jobless Claims Report Due Thursday', [], 9)), false);

// Newest first, unknown age last; scope; a link shown above the feed is skipped.
const g = build([it('crypto', 'Bitcoin Price Slides 5% as Iran Strikes Rattle Global Risk Sentiment', ['BTCUSD'], 95), it('wire', 'Ford Cut Its Recalls', ['F'], null),
  it('board', 'Docusign raises outlook', ['DOCU'], 60), it('wire', 'Nvidia forecast hinges on spending', ['NVDA'], 10), it('wire', "Bitcoin's Plunge Is Ominous", ['IBIT'], 200)]);
assert.deepEqual(g.map(x => x.scope), ['mine', 'mine', 'crypto', 'crypto', 'market']);
assert.equal(build([it('wire', 'Ford Cut Its Recalls', ['F'], 1, { url: 'https://a.com/z' })], ['https://www.a.com/z?utm=1']).length, 0);

// Upgrades and downgrades first, then the newest.
const at = (tag: 'analyst' | 'upgrade' | 'downgrade' | 'earnings', d: string) => ({ tag, publishedUtc: `${d}:00:00Z` });
const s = streetOrder([at('downgrade', '2026-12-23T10'), at('analyst', '2027-01-02T10'), at('upgrade', '2027-01-01T10'), at('downgrade', '2027-01-01T12'), at('earnings', '2027-01-02T11')], Date.parse('2027-01-02T12:00:00Z'));
assert.deepEqual(s.map(x => x.tag), ['downgrade', 'upgrade', 'earnings', 'analyst', 'downgrade'], 'a ten-day-old downgrade is not promoted');

// All shows at most three crypto stories; every copy of a story is kept for the release check.
const many = build(['Alpha mining halted', 'Beta exchange hacked', 'Gamma custody approved', 'Delta tokens burned', 'Epsilon validators slashed'].map((h, i) => it('crypto', h, ['BTCUSD'], i)));
assert.equal(many.length, 5); assert.equal(allView(many).length, 3); assert.equal(f[0].parts.length, 2);
assert.equal(isLawsuitNoise('Kaplan Fox Encourages Investors of Applied Aerospace & Defense, Inc. Who Suffered Losses to Contact the Firm'), true);
console.log('newsFeed ok');
