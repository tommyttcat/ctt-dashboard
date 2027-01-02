/* lib/newsFeed.ts — the News page's one feed (owner, 2 Jan 2027: "one feed, no repeats"). Pure.
 *
 * Scan headlines, Yahoo Finance, the market wire and crypto become one list, newest first, each story once. Two items are one story when
 * they share a link, or are about the same stock within a day and share telling words; with no stock in common they must share more. The
 * copy kept is the one a scan attached to a name, else the one that says most; the other sources stay on it as links. */
import type { NewsTag } from './newsView';

export type FeedFrom = 'board' | 'yahoo' | 'wire' | 'crypto';
export type FeedScope = 'mine' | 'market' | 'crypto';
export interface FeedItem {
  id: string; from: FeedFrom; tag: NewsTag; headline: string; summary: string; url: string | null; tickers: string[];
  mins: number | null;   // minutes old; null = unknown, listed last
  publisher: string;
}
export interface FeedStory extends FeedItem { scope: FeedScope; also: { publisher: string; url: string }[]; parts: FeedItem[] }   // parts: every copy, the kept one included

/* Words any two stories about one stock can share. */
const COMMON = new Set(('stock share market price analyst company year new news today week month say said see says amid after before over under with from that this than into about could would will may might still just more most '
  + 'its their his her they what why how when who which here fall fell drop rise rose gain jump surge soar rally slide sink tumble climb high higher low lower up down top big chip spend invest investor trade target rating raise cut '
  + 'buy sell hold ceo inc corp group wall street nasdaq dow index billion million trillion first time the and for are was were has have had not but all out one two').split(' '));
const SAME: Record<string, string> = { q1: 'quarter', q2: 'quarter', q3: 'quarter', q4: 'quarter', quarterly: 'quarter', sold: 'sale', selling: 'sale', bought: 'acquire', acquisition: 'acquire', acquisitions: 'acquire', takeover: 'acquire', merger: 'acquire', dealt: 'deal' };
const stem = (w: string) => SAME[w] ?? (w.length > 4 ? w.replace(/ies$/, 'y').replace(/(?<=[^s])s$/, '').replace(/(ing|ed)$/, '') : w);
export function tellingWords(headline: string, tickers: string[] = []): Set<string> {
  const own = new Set(tickers.map(t => t.toLowerCase())), out = new Set<string>();
  for (const raw of headline.toLowerCase().replace(/['’]s\b/g, '').split(/[^a-z0-9.%$]+/)) {
    const w = raw.replace(/^[.$]+|\.+$/g, '');
    if (w.length < 2 || /^(19|20)\d\d$/.test(w) || own.has(w) || COMMON.has(w)) continue;
    const s = stem(w);
    if (s.length >= 3 && !COMMON.has(s)) out.add(s); else if (/\d/.test(s) && s.length >= 2) out.add(s);
  }
  return out;
}
const link = (u: string | null) => (u ?? '').replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '').toLowerCase();

/** `name`: the word a headline uses for the stock itself, which both copies share without saying anything. */
export function sameNews(a: FeedItem, b: FeedItem, ownNames: (t: string) => RegExp | null = () => null): boolean {
  if (a.url && link(a.url) === link(b.url)) return true;
  if (a.mins != null && b.mins != null && Math.abs(a.mins - b.mins) > 24 * 60) return false;
  const shared = a.tickers.filter(t => b.tickers.includes(t)), strip = (x: FeedItem) => shared.reduce((h, t) => { const rx = ownNames(t); return rx ? h.replace(new RegExp(rx.source, 'gi'), ' ') : h; }, x.headline);
  const A = tellingWords(strip(a), shared), B = tellingWords(strip(b), shared), small = Math.min(A.size, B.size);
  if (!small) return false;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return shared.length ? n >= 2 && n / small >= 0.3 : n >= 3 && n / small >= 0.5;
}

const CRYPTO = /^(BTC|ETH|SOL|XRP)(USDT?)?$|^(IBIT|FBTC|BITO|GBTC|ETHA|ETHE)$/;
const RANK: Record<FeedFrom, number> = { board: 0, yahoo: 1, wire: 1, crypto: 2 };
/** One list, newest first. `mine`: names on a scan, starred, or on TopD. `skip`: links already shown above the feed. */
export function buildFeed(items: FeedItem[], mine: (t: string) => boolean, o: { skip?: string[]; ownNames?: (t: string) => RegExp | null } = {}): FeedStory[] {
  const gone = new Set((o.skip ?? []).map(link)), age = (x: FeedItem) => x.mins ?? Infinity;
  const groups: FeedItem[][] = [];
  for (const x of [...items].sort((a, b) => (age(a) === age(b) ? 0 : age(a) - age(b)))) {
    if (!x.headline || (x.url && gone.has(link(x.url)))) continue;
    const g = groups.find(ys => ys.some(y => sameNews(x, y, o.ownNames)));
    if (g) g.push(x); else groups.push([x]);
  }
  return groups.map(g => {
    const best = [...g].sort((a, b) => RANK[a.from] - RANK[b.from] || b.summary.length - a.summary.length)[0], seen = new Set([best.publisher.toLowerCase()]);
    const tickers = [...new Set([...best.tickers, ...g.flatMap(x => x.tickers)])];
    const also = g.filter(x => x !== best && x.url && !seen.has(x.publisher.toLowerCase()) && !!seen.add(x.publisher.toLowerCase())).map(x => ({ publisher: x.publisher, url: x.url! }));
    const scope: FeedScope = best.from === 'board' || tickers.some(mine) ? 'mine' : best.from === 'crypto' || tickers.some(t => CRYPTO.test(t)) ? 'crypto' : 'market';
    return { ...best, summary: best.summary || g.find(x => x.summary)?.summary || '', tickers, also, scope, parts: g };
  }).sort((a, b) => (age(a) === age(b) ? 0 : age(a) - age(b)));
}

/** The All view: crypto sites publish round the clock and would fill it, so only their newest few; the Crypto filter has the rest. */
export const CRYPTO_IN_ALL = 3;
export const allView = (xs: FeedStory[]): FeedStory[] => { let n = 0; return xs.filter(x => x.scope !== 'crypto' || ++n <= CRYPTO_IN_ALL); };

/** Upgrades and downgrades of the last three days first, then the rest; newest first inside each. */
export const streetOrder = <T extends { tag: NewsTag; publishedUtc: string }>(xs: T[], now: number): T[] => {
  const r = (x: T) => ((x.tag === 'upgrade' || x.tag === 'downgrade') && now - Date.parse(x.publishedUtc) < 3 * 864e5 ? 0 : 1);
  return [...xs].sort((a, b) => r(a) - r(b) || b.publishedUtc.localeCompare(a.publishedUtc));
};
