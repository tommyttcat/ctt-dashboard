/* lib/chart/article.ts — a news article's headline and summary for the CTT chart (server only):
 * the side panel's Catalyst box and the Top Catalysts hover (owner, 1 Dec 2026). FMP's copy of the
 * article when FMP carries it (its text is the summary), else the page's own og:title / description. */

import { fetchFmpNewsIndex } from '@/lib/indicators/newsAlt';

/** Up to 280 characters of a summary, cut on a word. */
export function clip(t: string | null | undefined): string | null {
  const x = (t ?? '').replace(/\s+/g, ' ').trim();
  return x ? (x.length > 280 ? `${x.slice(0, 277).replace(/\s\S*$/, '')}…` : x) : null;
}

/** The article page's own headline and description (og: / <title>), for a scan catalyst that is
 *  only a link. One fetch, 5 s, the first 200 KB; nothing about the owner is sent. */
export async function pageMeta(url: string): Promise<{ title: string | null; description: string | null }> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ctt-chart)' }, cache: 'no-store', signal: AbortSignal.timeout(5000), redirect: 'follow' });
    if (!res.ok) return { title: null, description: null };
    const html = (await res.text()).slice(0, 200_000);
    const meta = (prop: string) => html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']+)["']`, 'i'))?.[1]
      ?? html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']${prop}["']`, 'i'))?.[1] ?? null;
    const decode = (x: string | null) => x?.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim() || null;
    const title = decode(meta('og:title') ?? html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? null);
    return { title, description: decode(meta('og:description') ?? meta('description')) };
  } catch { return { title: null, description: null }; }
}

/** Headline + summary for `url` (a `sym` article). */
export async function articleSummary(sym: string, url: string): Promise<{ title: string | null; summary: string | null }> {
  const key = (process.env.FMP_API_KEY || '').trim();
  if (key) {
    try {
      const { index } = await fetchFmpNewsIndex([sym], key, 6000);
      const hit = (index.get(sym) ?? []).find(r => r.article_url === url);
      if (hit?.title) return { title: hit.title, summary: clip(hit.description) };
    } catch { /* fall through to the page */ }
  }
  const m = await pageMeta(url);
  return { title: m.title, summary: clip(m.description) };
}
