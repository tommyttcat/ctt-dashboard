/* lib/newsTab.ts — what goes into the News tab's one feed. Pure, and shared by the page and Baxtor (owner, 2 Jan 2027: "he needs to be able to read the news tab"),
 * so he reads the same list that is on screen. Merging is lib/newsFeed. */
import { decodeEntities, headlineOf, type CatalystRow } from './catalyst';
import type { FeedItem } from './newsFeed';
import type { CryptoItem } from './news/crypto';
import type { YahooItem } from './news/yahoo';
import { FRESH_MIN, ageLabelMinutes, isEvergreenNoise, isForeignHeadline, isLawsuitNoise, minutesSince, tagOf, type NewsTag } from './newsView';

export type PoolNews = CatalystRow & { ticker: string; scan: string; stars: number };
export type WireItem = { id: string; ticker: string; tickers?: string[]; title: string; cleanHeadline?: string; aiTag?: string; url: string; publishedUtc?: string; publisher?: string; summary?: string };
export const poolTag = (it: PoolNews): NewsTag => tagOf(it.catalyst);
export const wireTag = (a: WireItem): NewsTag => tagOf(a.aiTag);

const fresh = (h: string | null | undefined, tag: NewsTag, mins: number | null) => !!h && !isLawsuitNoise(h, tag) && !isEvergreenNoise(h) && !isForeignHeadline(h) && (mins == null || mins < FRESH_MIN);
/** A scan row's headline, unless it is a lawsuit notice, filler, foreign or over a day old. */
export const cleanPool = <T extends PoolNews>(pool: T[]): T[] => pool.filter(it => fresh(headlineOf(it), poolTag(it), ageLabelMinutes(it.newsAge)));
export const cleanWire = (wire: WireItem[], now: number): WireItem[] => wire.filter(a => fresh(decodeEntities(a.cleanHeadline || a.title), wireTag(a), minutesSince(a.publishedUtc, now)));

/** One list from every source, both already cleaned. A scan headline counts only when it gives a reason for the move (two stars). */
export function feedItems(x: { pool: PoolNews[]; wire: WireItem[]; yahoo: YahooItem[]; crypto: CryptoItem[] }, at: { wire: number; yahoo: number; crypto: number }): FeedItem[] {
  return [
    ...x.pool.filter(i => i.stars >= 2).map((i): FeedItem => ({ id: `b-${i.ticker}-${i.scan}`, from: 'board', tag: poolTag(i), headline: headlineOf(i) ?? '', summary: '', url: i.catalystUrl ?? null, tickers: [i.ticker], mins: ageLabelMinutes(i.newsAge), publisher: i.newsPublisher ?? '' })),
    ...x.wire.map((a): FeedItem => ({ id: `w-${a.id}`, from: 'wire', tag: wireTag(a), headline: decodeEntities(a.cleanHeadline || a.title), summary: a.summary ? decodeEntities(a.summary) : '', url: a.url, tickers: [...new Set((a.tickers?.length ? a.tickers : [a.ticker]).map(t => String(t).toUpperCase()))], mins: minutesSince(a.publishedUtc, at.wire), publisher: a.publisher ?? '' })),
    ...x.yahoo.map((y): FeedItem => ({ id: `y-${y.id}`, from: 'yahoo', tag: 'general', headline: y.title, summary: y.summary, url: y.url, tickers: y.tickers, mins: minutesSince(y.publishedUtc, at.yahoo), publisher: 'Yahoo Finance' })),
    ...x.crypto.map((c): FeedItem => ({ id: `c-${c.id}`, from: 'crypto', tag: 'general', headline: decodeEntities(c.title), summary: decodeEntities(c.summary), url: c.url, tickers: c.coins.map(s => `${s}USD`), mins: minutesSince(c.publishedUtc, at.crypto), publisher: c.publisher })),
  ];
}
