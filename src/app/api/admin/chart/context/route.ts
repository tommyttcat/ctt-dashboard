// app/api/admin/chart/context/route.ts — what the CTT dashboard knows about one ticker, for the
// chart's side panel (/admin/chart). Admin cookie only.
//
// GET ?s=NVDA → { hits: [{ src, label, tier, checks, reds }], catalyst, rs, rsAsOf, rsReason }
//
//   hits — every scan list that has the ticker today, with the SAME checklist colour the card
//          shows (lib/scans/edge checkedFor), in the order the trade log uses.
//   rs   — the nightly RS rating (lib/indicators/rs, the shared lookup every scanner uses).
//
// Cost (30 Nov 2026): one KV mget of 11 keys (catalysts added 1 Dec) (8 scan lists + exposure + system scores) and one
// KV get of the RS map, per symbol the owner opens; browser-cached 60 s. Admin-only, so flat in
// subscribers. The RS map is the big read (~4,300 ratings); measure it before opening this up.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { setMarketUp, setGroups } from '@/lib/scans/checklist';
import { checkedFor } from '@/lib/scans/edge';
import { EXPOSURE_KEY } from '@/lib/exposure';
import { SYSTEM_SCORES_KEY } from '@/lib/system';
import { loadRsRatings } from '@/lib/indicators/rs';
import { CATALYSTS_KEY, type CatalystsPayload } from '@/lib/catalysts';
import { pickBestNews, polygonNewsPath } from '@/lib/indicators/news';
import { fetchFmpNewsIndex } from '@/lib/indicators/newsAlt';

export const dynamic = 'force-dynamic';
export const maxDuration = 20;

/* [KV key, label, the scan's source key] — the trade log's list (app/api/admin/trades). */
const SOURCES: [string, string, string][] = [
  ['stocks_in_play_v6', 'Stocks in Play', 'sip'], ['ep9m_v1', 'EP9M', 'ep9m'],
  ['swing_candidates_v1', 'Swing', 'swing'], ['consol_1021_v1', '10/21', 'coil'], ['vcp_v1', 'VCP', 'vcp'],
  ['daily_setups_v6', 'Daily', 'daily'], ['dvol_rows_v1', '$Vol', 'dvol'], ['hrs_results_v1', 'HRS', 'hrs'],
];

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!TICKER.test(s)) return NextResponse.json({ error: 'ticker looks wrong' }, { status: 400 });

  const [vals, rs] = await Promise.all([
    kv.mget<unknown[]>(...SOURCES.map(x => x[0]), EXPOSURE_KEY, SYSTEM_SCORES_KEY, CATALYSTS_KEY),   // catalysts: same mget, no extra KV command (1 Dec 2026)
    loadRsRatings(),
  ]);
  const ex = vals[SOURCES.length] as { qqq?: number; sma200?: number } | null;
  const sc = vals[SOURCES.length + 1] as { group?: Record<string, number> } | null;
  setMarketUp(ex && typeof ex.qqq === 'number' && typeof ex.sma200 === 'number' ? ex.qqq > ex.sma200 : null);
  setGroups(sc?.group ?? null);

  /* The ticker's catalyst (owner, 1 Dec 2026: "where's the catalyst on BE? it should be displayed"):
     the morning catalyst routine's graded read when it covered the ticker today, else the headline a
     scan row carries (skipping the generic "news behind the move" placeholder). */
  const cp = vals[SOURCES.length + 2] as CatalystsPayload | null;
  const fresh = cp?.runAt && Date.now() - new Date(cp.runAt).getTime() < 20 * 3600_000;   // this morning's read, still shown that night
  const ci = fresh ? [...(cp!.ranked ?? []), ...(cp!.passed ?? [])].find(x => x.ticker?.toUpperCase() === s) : undefined;
  let catalyst: { text: string; url: string | null; grade: string | null; from: string; summary?: string | null } | null =
    ci ? { text: ci.summary, url: ci.url ?? null, grade: ci.grade ?? null, from: `Catalyst read ${new Date(cp!.runAt).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET` } : null;

  let rowUrl: string | null = null, rowFrom = '';
  const hits: { src: string; label: string; tier: string | null; checks: [string, boolean | null][]; reds: string[]; rs: number | null; stage: string | null }[] = [];
  for (let i = 0; i < SOURCES.length; i++) {
    const v = vals[i] as unknown;
    const rows = (Array.isArray(v) ? v : (v as { rows?: unknown[] } | null)?.rows ?? []) as Record<string, unknown>[];
    const row = rows.find(r => String(r?.ticker ?? r?.symbol ?? r?.t ?? '').toUpperCase() === s);
    if (!row) continue;
    const c = checkedFor(SOURCES[i][2], row);
    if (!catalyst) {
      // The row's own headline first; else its catalyst tag unless generic — the checklist's rule
      // (lib/scans/checklist): '', 'news', 'recent news', 'technical…' say nothing (BE read "News").
      const headline = typeof row.headline === 'string' ? row.headline.trim() : '';
      const tag = typeof row.catalyst === 'string' ? row.catalyst.replace(/\s*\(Delayed\)\s*$/i, '').trim() : '';
      const generic = !tag || /^technical/i.test(tag) || /^(recent )?news$/i.test(tag) || /^news behind the move$/i.test(tag);
      const text = headline || (generic ? '' : tag);
      if (text) catalyst = { text, url: typeof row.catalystUrl === 'string' ? row.catalystUrl : null, grade: null, from: SOURCES[i][1] };
      // A generic tag can still carry the article it came from (BE: "News" → the SpaceX deal) — keep it.
      else if (!rowUrl && typeof row.catalystUrl === 'string' && /^https?:\/\//.test(row.catalystUrl)) { rowUrl = row.catalystUrl; rowFrom = SOURCES[i][1]; }
    }
    hits.push({
      src: SOURCES[i][2], label: SOURCES[i][1], tier: c?.tier ?? null,
      checks: c ? c.checks.map(k => [k.label, k.ok] as [string, boolean | null]) : [], reds: c?.reds ?? [],
      rs: typeof row.rs === 'number' ? row.rs : null, stage: typeof row.stage === 'string' ? row.stage : null,
    });
  }

  /* Neither had words for it: the ticker's best recent article — FMP first (the dashboard's news
     source since 26 Oct; its items carry the article's own summary), then Polygon, each through the
     scanners' picker (it rejects Motley Fool / Zacks filler — all Polygon had for BE on 1 Dec).
     At most one FMP + one Polygon call, only for a ticker with no catalyst text; browser-cached 60 s. */
  type Raw = { title?: string; description?: string; article_url?: string };
  const fromFeed = (raws: Raw[], who: string) => {
    const best = pickBestNews(raws as never, s);
    if (!best) return null;
    const raw = raws.find(r => r.title === best.title);
    return { text: best.title, url: best.url, grade: null, from: `${best.publisher || who} · ${best.ageLabel}`, summary: clip(raw?.description) };
  };
  const fmpKey = (process.env.FMP_API_KEY || '').trim();
  let fmpRaws: Raw[] = [];
  if (!catalyst && fmpKey) {
    try { const { index } = await fetchFmpNewsIndex([s], fmpKey, 6000); fmpRaws = (index.get(s) ?? []) as Raw[]; } catch { /* none */ }
  }
  // The scan's own article first: its FMP entry (headline + summary), else the page's own title / description.
  if (!catalyst && rowUrl) {
    const hit = fmpRaws.find(r => r.article_url === rowUrl);
    if (hit?.title) catalyst = { text: hit.title, url: rowUrl, grade: null, from: rowFrom, summary: clip(hit.description) };
    else {
      const meta = await pageMeta(rowUrl);
      catalyst = { text: meta.title || 'News', url: rowUrl, grade: null, from: rowFrom, summary: clip(meta.description) };
    }
  }
  if (!catalyst && fmpRaws.length) catalyst = fromFeed(fmpRaws, 'FMP');
  if (!catalyst && process.env.POLYGON_API_KEY) {
    try {
      const res = await fetch(`https://api.polygon.io${polygonNewsPath(s, 20)}&apiKey=${process.env.POLYGON_API_KEY}`, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
      if (res.ok) catalyst = fromFeed((((await res.json()) as { results?: Raw[] }).results ?? []), 'Polygon');
    } catch { /* no headline */ }
  }

  return NextResponse.json(
    { s, hits, catalyst, rs: rs.get(s), rsAsOf: rs.asOf, rsReason: rs.reason },
    { headers: { 'Cache-Control': 'private, max-age=60' } },
  );
}

/** Up to 280 characters of a summary, cut on a word. */
function clip(t: string | null | undefined): string | null {
  const x = (t ?? '').replace(/\s+/g, ' ').trim();
  return x ? (x.length > 280 ? `${x.slice(0, 277).replace(/\s\S*$/, '')}…` : x) : null;
}

/** The article page's own headline and description (og: / <title>), for a scan catalyst that is
 *  only a link. One fetch, 5 s, the first 200 KB; nothing about the owner is sent. */
async function pageMeta(url: string): Promise<{ title: string | null; description: string | null }> {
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
