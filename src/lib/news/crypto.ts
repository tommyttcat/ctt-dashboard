/* lib/news/crypto.ts — crypto headlines for TapeDeck's News tab (owner, 3 Dec 2026: "how come no news on crypto? BTC is down
 * 11%"; every other source there is stocks only). FMP's crypto news for the four big coins, one copy of each story: the feed
 * sends an article once per coin it names, and a big move is rewritten by dozens of sites. Pure, no requests. */

import { isQuestionFluff } from '@/lib/indicators/news';
import { nyIso } from '@/lib/news/street';

export const COINS = ['BTC', 'ETH', 'SOL', 'XRP'] as const;
export interface CryptoItem { id: string; coins: string[]; title: string; summary: string; url: string; publishedUtc: string; publisher: string }

/* Price guesses, wallet-watching and recap pages: nothing about why the price moved. */
const NOISE = /price (prediction|analysis|forecast|outlook|target)|predicts?\b|\bwhat['’]?s next\b|trending now|market radar|liquidity radar|interest index|korea|reactivates|awakens?\b|dormant|satoshi-era|og wallets?|santa rally|on the cards|best crypto|presale|top \d+ (crypto|coins|altcoins)|how to buy|next 100x|could hit|is next\??$|in focus$|buying opportunity/i;
const SPONSORED = /sponsored|press release|partner content|casino|betting/i;
const PER_PUBLISHER = 2, MAX = 14;

const STOP = new Set(['bitcoin', 'btc', 'ethereum', 'eth', 'ether', 'xrp', 'solana', 'sol', 'crypto', 'price', 'after', 'with', 'from', 'that', 'this', 'into', 'over', 'amid', 'since', 'first', 'time']);
const FELL = /\b(crash(es|ed)?|tumbl(es|ed|ing)|plung(es|ed)|plummet(s|ed)|sinks?|sank|slides?|slid|drops?|dropped|falls?|fell|craters?|slump(s|ed)?)\b/g, ROSE = /\b(jump(s|ed)?|surg(es|ed)|soar(s|ed)|rall(y|ies|ied)|rises?|rose|climb(s|ed)?|spik(es|ed))\b/g;
const words = (s: string) => new Set(s.toLowerCase().replace(FELL, 'fell').replace(ROSE, 'rose').replace(/[^a-z0-9%. ]+/g, ' ').split(/\s+/).map(w => w.replace(/\.$/, '').replace(/(?:ing|ed|es|s)$/, '')).filter(w => w.length > 2 && !STOP.has(w)));
/** Half of the shorter headline's own words are in the other, or three of them and a third: the same story. */
export function sameStory(a: string, b: string): boolean {
  const A = words(a), B = words(b), small = Math.min(A.size, B.size);
  if (small < 2) return false;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return (n >= 2 && n / small >= 0.5) || (n >= 3 && n / small >= 0.34);
}

export function cryptoNews(rows: Record<string, unknown>[]): CryptoItem[] {
  const byUrl = new Map<string, CryptoItem>();
  for (const r of rows) {
    const coin = String(r.symbol ?? '').toUpperCase().replace(/USD$/, ''), title = String(r.title ?? '').trim(), url = String(r.url ?? ''), text = String(r.text ?? '').replace(/\s+/g, ' ').trim();
    if (!title || !/^https?:\/\//.test(url) || !(COINS as readonly string[]).includes(coin)) continue;
    if (NOISE.test(title) || SPONSORED.test(title) || isQuestionFluff(title)) continue;
    const had = byUrl.get(url);
    if (had) { if (!had.coins.includes(coin)) had.coins.push(coin); continue; }
    const publishedUtc = nyIso(String(r.publishedDate ?? ''));
    if (!publishedUtc) continue;
    const s = text.toLowerCase().startsWith(title.toLowerCase().slice(0, 40)) ? '' : text;
    byUrl.set(url, { id: url, coins: [coin], title, summary: s.length > 240 ? `${s.slice(0, s.lastIndexOf(' ', 239))}…` : s, url, publishedUtc, publisher: String(r.publisher ?? r.site ?? '') });
  }
  const out: CryptoItem[] = [], per = new Map<string, number>();
  for (const it of [...byUrl.values()].sort((a, b) => (b.publishedUtc > a.publishedUtc ? 1 : -1))) {
    const n = per.get(it.publisher) ?? 0;
    if (n >= PER_PUBLISHER || out.some(x => sameStory(x.title, it.title))) continue;
    it.coins.sort((a, b) => COINS.indexOf(a as never) - COINS.indexOf(b as never));
    per.set(it.publisher, n + 1); out.push(it);
    if (out.length >= MAX) break;
  }
  return out;
}
