/* lib/news/street.ts — analyst moves (grades, price targets) and company press releases from FMP, as one item
 * shape for the News page and the CTT chart's side panel (owner, 1 Dec 2026, after the FMP Ultimate upgrade:
 * "add it to the news catalysts page as a source"). Kept apart from /api/news on purpose — that wire also feeds
 * the analyst brief and the routines' snapshot, which this does not change.
 *
 * FMP feeds (stable API): grades-latest-news / grades-news (TheFly), price-target-latest-news / price-target-news
 * (StreetInsider), news/press-releases-latest / news/press-releases, news/stock. Field names checked 1 Dec 2026.
 */

import type { NewsTag } from '@/lib/newsView';

export interface StreetItem {
  id: string;
  kind: 'grade' | 'target' | 'pr' | 'news';
  tag: NewsTag;
  ticker: string;
  title: string;
  /** "Piper Sandler: Neutral → Overweight" · "Jefferies PT $94 (now $84.34, +11%)" — the analyst detail. */
  detail: string | null;
  url: string | null;
  publishedUtc: string;
  publisher: string;
}

/* Lawsuit-firm spam, promos and recaps that the press-release wire carries in bulk (same spirit as /api/news). */
const JUNK = /class action|lawsuit|law (group|firm|offices)|investors? (alerted|reminded|who lost)|securities (fraud|litigation|law violations)|reminds investors|deadline|shareholder (alert|rights)|investigation|pomerantz|rosen law|glancy|bronstein|faruqi|levi & korsinsky|kessler topaz|portnoy|schall/i;

/* FMP's press-release and stock-news times are New York wall clock without a zone; grades / targets are ISO. */
export function nyIso(s: string): string {
  if (!s) return '';
  if (/[zZ]|[+-]\d\d:?\d\d$/.test(s)) return new Date(s).toISOString();
  const [d, t = '00:00:00'] = s.trim().split(/[ T]/);
  const guess = Date.parse(`${d}T${t}Z`);
  if (!Number.isFinite(guess)) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(guess)).map(x => [x.type, x.value]));
  const shown = (+p.hour % 24) * 60 + +p.minute, wanted = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  let off = shown - wanted; if (off > 720) off -= 1440; if (off < -720) off += 1440;
  return new Date(guess - off * 60_000).toISOString();
}

const tagOfRelease = (title: string): NewsTag =>
  /\b(fda|phase [123]|trial|approval|clinical)\b/i.test(title) ? 'fda'
  : /\b(results|earnings|revenue|quarter|q[1-4])\b/i.test(title) ? 'earnings'
  : /\b(guidance|outlook|forecast)\b/i.test(title) ? 'guidance'
  : /\b(acquire|acquisition|merger|to buy|takeover|definitive agreement)\b/i.test(title) ? 'mna'
  : /\b(offering|private placement|notes due|priced)\b/i.test(title) ? 'offering'
  : /\b(ceo|cfo|appoints|names .* (chief|president)|resigns|board of directors)\b/i.test(title) ? 'mgmt'
  : /\b(contract|order|agreement|partnership|launch|award|selected)\b/i.test(title) ? 'business'
  : 'general';

const pct = (a: number, b: number) => `${a >= b ? '+' : ''}${(((a / b) - 1) * 100).toFixed(0)}%`;

export function fromGrade(g: Record<string, unknown>): StreetItem | null {
  const ticker = String(g.symbol ?? '').toUpperCase(), title = String(g.newsTitle ?? '');
  if (!ticker || !title) return null;
  const action = String(g.action ?? '').toLowerCase(), firm = String(g.gradingCompany ?? '');
  const from = String(g.previousGrade ?? ''), to = String(g.newGrade ?? '');
  const tag: NewsTag = action.startsWith('up') ? 'upgrade' : action.startsWith('down') ? 'downgrade' : 'analyst';
  const detail = firm ? `${firm}: ${from && from !== to ? `${from} → ${to}` : to || action}` : null;
  return { id: `g-${g.newsURL ?? title}`, kind: 'grade', tag, ticker, title, detail, url: (g.newsURL as string) || null, publishedUtc: nyIso(String(g.publishedDate ?? '')), publisher: String(g.newsPublisher ?? 'TheFly') };
}

export function fromTarget(p: Record<string, unknown>): StreetItem | null {
  const ticker = String(p.symbol ?? '').toUpperCase(), title = String(p.newsTitle ?? '');
  if (!ticker || !title) return null;
  const pt = Number(p.priceTarget), now = Number(p.priceWhenPosted), firm = String(p.analystCompany ?? '');
  const tag: NewsTag = /\bupgrade/i.test(title) ? 'upgrade' : /\bdowngrade/i.test(title) ? 'downgrade' : 'analyst';
  const detail = pt > 0 ? `${firm ? `${firm} ` : ''}PT $${pt}${now > 0 ? ` (then $${now.toFixed(2)}, ${pct(pt, now)})` : ''}` : null;
  return { id: `t-${p.newsURL ?? title}`, kind: 'target', tag, ticker, title, detail, url: (p.newsURL as string) || null, publishedUtc: nyIso(String(p.publishedDate ?? '')), publisher: String(p.newsPublisher ?? 'StreetInsider') };
}

export function fromRelease(r: Record<string, unknown>, kind: 'pr' | 'news' = 'pr'): StreetItem | null {
  const ticker = String(r.symbol ?? '').toUpperCase(), title = String(r.title ?? '');
  if (!ticker || !title || JUNK.test(title)) return null;
  return { id: `${kind}-${r.url ?? title}`, kind, tag: tagOfRelease(title), ticker, title, detail: null, url: (r.url as string) || null, publishedUtc: nyIso(String(r.publishedDate ?? '')), publisher: String(r.publisher ?? r.site ?? 'FMP') };
}

/** Newest first, one copy of each story. */
export function mergeStreet(items: (StreetItem | null)[]): StreetItem[] {
  const seen = new Set<string>();
  return items.filter((x): x is StreetItem => !!x && !!x.publishedUtc && !seen.has(x.id) && (seen.add(x.id), true))
    .sort((a, b) => (b.publishedUtc > a.publishedUtc ? 1 : -1));
}
