/* lib/news/google.ts — Google News headlines for Baxtor (owner, 2 Jan 2027: "I want it to check google news too"). Pure; api/admin/gnews fetches.
 * The feed is for a personal reader, so this stays in the owner's assistant and off every page members see. Headlines only: the feed has no story text. */
import { parseRss } from './yahoo';

export const TOPICS = ['top', 'world', 'us', 'business', 'technology', 'science', 'health', 'sports', 'entertainment'] as const;
export type Topic = (typeof TOPICS)[number];
const TAIL = 'hl=en-US&gl=US&ceid=US:en', BASE = 'https://news.google.com/rss';
export function newsUrl(q: string | null, topic: Topic, days: number): string {
  if (q) return `${BASE}/search?q=${encodeURIComponent(`${q} when:${days}d`)}&${TAIL}`;
  return topic === 'top' ? `${BASE}?${TAIL}` : `${BASE}/headlines/section/topic/${topic === 'us' ? 'NATION' : topic.toUpperCase()}?${TAIL}`;
}
export interface Headline { title: string; source: string | null; at: number }
/** In Google's own order, one of each headline. The title ends in " - Source". */
export function headlines(xml: string, now: number, max = 14): Headline[] {
  const seen = new Set<string>(), out: Headline[] = [];
  for (const x of parseRss(xml)) {
    const cut = x.title.lastIndexOf(' - '), title = (cut > 15 ? x.title.slice(0, cut) : x.title).slice(0, 200), key = title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 60);
    if (x.at > now + 600_000 || seen.has(key)) continue;
    seen.add(key); out.push({ title, source: cut > 15 ? x.title.slice(cut + 3).slice(0, 60) : null, at: x.at });
    if (out.length >= max) break;
  }
  return out;
}
