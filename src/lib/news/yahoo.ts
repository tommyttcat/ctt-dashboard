/* lib/news/yahoo.ts — Yahoo Finance headlines for TapeDeck's News tab (owner, 2 Jan 2027). Pure; api/news/yahoo fetches.
 *
 * Yahoo's general feed is gone (404, 2 Jan 2027); its per-symbol feeds still answer, 20 stories each. Most of those link out to opinion
 * mills (Motley Fool, TIKR, 24/7 Wall St), so only stories on Yahoo's own pages are kept, and the list-and-prediction titles go too. */
import { isNewsNoise, isQuestionFluff, RX_FUND_LETTER, RX_STOCK_PITCH } from '@/lib/indicators/news';

/** The market's own feeds, then the names followed, with the words a headline uses for each. */
export const MARKET_FEEDS = ['^GSPC', '^IXIC', 'QQQ', 'SOXX', '^GSPC,^IXIC,^DJI,^VIX,CL=F,GC=F,^TNX'];
export const YAHOO_NAMES: Record<string, RegExp> = {
  SNDK: /\bsandisk\b/i, NTSK: /\bnetskope\b/i, LSCC: /\blattice semi/i, MU: /\bmicron\b/i, BE: /\bbloom energy\b/i, RBRK: /\brubrik\b/i, AMD: /\badvanced micro\b/i, NET: /\bcloudflare\b/i, MRVL: /\bmarvell\b/i,
  ANET: /\barista\b/i, COHR: /\bcoherent\b(?= (corp|inc|stock|shares|\())/i, AVGO: /\bbroadcom\b/i, NBIS: /\bnebius\b/i, TSLA: /\btesla\b/i, CLS: /\bcelestica\b/i, APP: /\bapplovin\b/i, NVDA: /\bnvidia\b/i, CRDO: /\bcredo tech/i, ANT: /\banthropic\b/i, SPCX: /\bspacex\b/i,
};
export interface YahooItem { id: string; tickers: string[]; title: string; summary: string; url: string; publishedUtc: string }

/* Titles that say nothing about what happened. */
const FILLER = /^BC-|^exclusive poll|\b\d+ (\w+[ -]){0,4}(stocks?|plays?|etfs?)\b|what (it|this|that|.{0,60}) means? for (share|stock)holders|what investors (need|should)|getting attention|since last earnings|(under|over)valued|picks a winner|(bulls|bears) were right|more (steeply )?than (the )?broader market|broader market(?:'s)? |step guide|best (stocks?|etfs?)|prediction:|better buy|millionaire|should you|if you'?d? invested|latest news in|trending stock|here'?s (why|how much|what)|price target for|fair value|at a discount|driving attention|^what is .* signaling|\bstocks? and \d+ |^can (the )?.* hit /i;
const MAX_AGE = 48 * 3600_000, PER_NAME = 3, SHOW = 24;

const un = (s: string) => s.replace(/^<!\[CDATA\[|\]\]>$/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const host = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.hostname : ''; } catch { return ''; } };

export function parseRss(xml: string): { title: string; url: string; text: string; at: number }[] {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(m => {
    const g = (t: string) => un((m[1].match(new RegExp(`<${t}(?:\\s[^>]*)?>([\\s\\S]*?)</${t}>`))?.[1] ?? '').trim());
    return { title: g('title'), url: g('link'), text: g('description'), at: Date.parse(g('pubDate')) };
  }).filter(x => x.title && x.url && Number.isFinite(x.at));
}
const short = (s: string) => { if (s.length <= 240) return s; const cut = s.slice(0, 240), end = cut.lastIndexOf('. '); return end > 80 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:]+$/, '')}…`; };

/** One copy of each story, newest first, at most three a name. A ticker is shown only when the headline is about it. */
export function yahooNews(feeds: string[], now: number): YahooItem[] {
  const seen = new Set<string>(), per = new Map<string, number>(), out: YahooItem[] = [];
  const all = feeds.flatMap(parseRss).filter(x => now - x.at < MAX_AGE && x.at < now + 600_000).sort((a, b) => b.at - a.at);
  for (const x of all) {
    const h = host(x.url), key = x.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
    if (!(h === 'finance.yahoo.com' || h.endsWith('.finance.yahoo.com')) || seen.has(key) || seen.has(x.url)) continue;
    seen.add(key); seen.add(x.url);
    if (FILLER.test(x.title) || isNewsNoise(x.title, x.url) || isQuestionFluff(x.title) || RX_STOCK_PITCH.test(x.title) || RX_FUND_LETTER.test(x.title)) continue;
    const tickers = Object.keys(YAHOO_NAMES).filter(t => YAHOO_NAMES[t].test(x.title) || (t.length > 3 || t === 'AMD') && new RegExp(`\\b${t}\\b`).test(x.title)).slice(0, 4);
    if (tickers.length && tickers.every(t => (per.get(t) ?? 0) >= PER_NAME)) continue;
    for (const t of tickers) per.set(t, (per.get(t) ?? 0) + 1);
    out.push({ id: x.url, tickers, title: x.title, summary: x.text.toLowerCase().startsWith(x.title.toLowerCase().slice(0, 40)) ? '' : short(x.text), url: x.url.replace(/[?&]\.tsrc=rss$/, ''), publishedUtc: new Date(x.at).toISOString() });
  }
  return out.slice(0, SHOW);
}
