'use client';

/* components/NewsPage.tsx — the day's news, scoped to the names on the boards.
 *
 * WHY THIS PAGE EXISTS
 * --------------------
 * Every scanner already resolves a catalyst per row and shows it as a chip in
 * a table cell. Read the scanners page and the news is there, scattered across
 * twelve tables, one cell at a time — which is not reading the news. This
 * collects it: the headline, why it is classified the way it is, how old it
 * is, and, on the rows that earn two stars, that the article states a REASON
 * for the move rather than restating the move.
 *
 * ONE FEED (owner, 2 Jan 2027: "one feed, no repeats, short catalysts, compact analyst rows"). Scan headlines, Yahoo
 * Finance, the market wire and crypto are merged by lib/newsFeed: newest first, each story once, filtered by My names /
 * Market / Crypto. Catalysts show their top five, and analyst moves are one-line rows under the feed.
 *
 * COST. /api/news/pool is one kv.mget behind a 60s edge cache and /api/news is
 * already cached at 120s — both flat in users, neither polled. The page fetches
 * once on mount and offers a manual refresh instead of a timer, because news a
 * minute stale is news and a setInterval per open tab is how the Upstash quota
 * went out in August.
 *
 * LAYOUT (v2, Sep 2026). Same visual language as the Confluence report: a hero
 * card that says in one plain line what the news is about, three stat tiles,
 * type pills to filter by, then each story as its own card — tag, headline at
 * reading size, the names as solid chips (chart on hover), publisher and age.
 * The data, the two fetches and the no-timer rule are unchanged; everything
 * the hero and the pills show is derived client-side from the same payloads.
 */

import React from 'react';
import { ThemeToggle } from './ThemeProvider';
import { ActiveChartProvider } from './TickerChartHover';
import TickerChartHover, { WatchlistBtn } from './TickerChartHover';
import { WatchlistProvider } from './WatchlistContext';
import WatchlistPanel from './WatchlistPanel';
import DashNav from './DashNav';
import HelpModal from './HelpModal';
import InfoDot from './InfoDot';
import CatalystList from './CatalystList';
import SocialTalk from './SocialTalk';
import type { StreetItem } from '@/lib/news/street';
import { YAHOO_NAMES, type YahooItem } from '@/lib/news/yahoo';
import { allView, buildFeed, sameNews, streetOrder, type FeedItem, type FeedScope, type FeedStory } from '@/lib/newsFeed';
import { TOPD } from '@/lib/topd';
import { turnFavs } from '@/lib/chart/turnWatch';
import type { CryptoItem } from '@/lib/news/crypto';
import { type EdgeTier } from '@/lib/scans/edge';
import { headlineOf, decodeEntities, type CatalystRow } from '@/lib/catalyst';
import { rvolColor } from '@/lib/indicators/columnColors';
import { isLawsuitNoise, isEvergreenNoise, isForeignHeadline, FRESH_MIN,
  TAG_META, tagOf, minutesSince, ageLabelMinutes, relTime, fmtMove,
  type NewsTag,
} from '@/lib/newsView';

type StatRow = {
  tier: EdgeTier | null;
  cnf: number | null;
  rsRating: number | null;
  rvol: number | null;
  vol: number | null;
  dvol: number | null;
  changePct: number | null;
  price: number | null;
  scan: string;
  name: string | null;
};

type PoolItem = CatalystRow & {
  ticker: string;
  scan: string;
  name?: string | null;
  sector?: string | null;
  price?: number | null;
  changePct?: number | null;
  cnf?: number | null;
  rsRating?: number | null;
  rvol?: number | null;
  vol?: number | null;
  dvol?: number | null;
  tier?: EdgeTier | null;
  stars: number;
  plan?: { buy: number; stop: number; dip: boolean; mkt?: boolean; status: string } | null;
};

type WireItem = {
  id: string;
  ticker: string;
  tickers?: string[];
  title: string;
  cleanHeadline?: string;
  aiTag?: string;
  url: string;
  publishedUtc?: string;
  publisher?: string;
  summary?: string;
};

/* The row tint the first version used, as words. Each scan's own measured
   tier, decided in the route where the fields that decide it still exist —
   a property of the name, not of the story. */
const moveCls = (v: number | null | undefined) =>
  v == null ? 'text-slate-500' : v > 0 ? 'text-emerald-400' : v < 0 ? 'text-rose-400' : 'text-slate-400';

/* ---- Shared pieces --------------------------------------------------------
   SIZES. Two per card and no more: the headline (and the day's move beside
   it) at 15px, everything else at 12px — pills at 11px uppercase, which reads
   as the same weight. The first version set prose at 13px and every fact
   around it at 7-10px, which is what made it hard to read. */

/* The pill, rounded fully as on the Confluence report. Filter controls and
   in-card tags share it so a colour means one thing on the page. */
const PILL = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-[3px] text-[11px] font-bold tracking-[0.06em] uppercase leading-[1.3] whitespace-nowrap';
const PILL_OFF = 'text-slate-500 bg-transparent border-[#1e293b] hover:text-slate-300';
const PILL_ON = 'text-slate-200 bg-[#1e293b] border-[#1e293b]';
const FEED_FIRST = 12, STREET_FIRST = 10;   // shown before "Show all"
const LABEL = 'text-[11px] font-bold tracking-[0.14em] uppercase';

/* Solid ticker chip, coloured by CNF grade — green A, amber B, slate for the
   rest and for names that were never scored. The same grade the scan tables
   tint their chips with, filled in. */
/* The chip carries the card's one colour: the name's tier on its own scan
   (green / yellow / red). No tier -> slate. */
const TIER_EDGE: Record<EdgeTier, string> = { green: 'border-l-emerald-400/50', yellow: 'border-l-amber-400/50', red: 'border-l-rose-400/50' };
function chipCls(_cnf: number | null | undefined, tier?: EdgeTier | null): string {
  // The dashboard's badge: coloured text on a faint tint with a hairline
  // border (MarketSummary TICKER_CHIP_*), coloured by the name's tier.
  const tone = tier === 'green' ? 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30'
    : tier === 'yellow' ? 'text-amber-300 bg-amber-500/10 border-amber-400/30'
    : tier === 'red' ? 'text-rose-200 bg-rose-500/10 border-rose-500/30'
    : 'text-slate-300 bg-slate-500/10 border-white/10';
  return `inline-block text-[12px] font-bold tracking-wider px-1.5 py-[2px] rounded border leading-none ${tone}`;
}

function TagPill({ tag, hint, small }: { tag: NewsTag; hint?: string; small?: boolean }) {
  const base = small
    ? 'inline-flex items-center rounded-full border px-1.5 py-px text-[9px] font-bold tracking-[0.06em] uppercase leading-[1.3] whitespace-nowrap'
    : PILL;
  const pill = <span className={`${base} ${TAG_META[tag].cls}`}>{TAG_META[tag].label}</span>;
  return hint ? <InfoDot text={hint}>{pill}</InfoDot> : pill;
}

/* "Nebius Group N.V. Class A Ordinary Shares" -> "Nebius Group". */
const shortName = (n: string) => n
  .replace(/\s+(Class [A-Z]|Common Stock|Ordinary Shares|American Depositary Shares?|Common|Shares)\b.*$/i, '')
  .replace(/,?\s+(Inc\.?|Incorporated|Corp\.?|Corporation|Company|Co\.|N\.V\.|plc|PLC|Ltd\.?|Limited|Holdings?|S\.A\.|AG|SE)\s*$/i, '')
  .replace(/,?\s+(Inc\.?|Corp\.?|N\.V\.|Ltd\.?)\s*$/i, '')
  .trim();

/* The phone's News tab (owner, 19 Dec 2026: "news on the phone needs better formatting. I dont need to see the companies name"):
   no company names, tighter cards, smaller type. The desktop News tab (embedded) is unchanged. */
const CompactCtx = React.createContext(false);

type Ticker = { t: string; tier?: EdgeTier | null; cnf?: number | null; name?: string | null; move?: number | null };

function TickerRow({ tickers, showName }: { tickers: Ticker[]; showName?: boolean }) {
  const compact = React.useContext(CompactCtx);
  const nameOn = showName && !compact;
  const MAX = 4;
  const shown = tickers.slice(0, MAX);
  const more = tickers.length - shown.length;
  return (
    <div className="flex items-center gap-x-3 gap-y-2 flex-wrap text-[12px] min-w-0">
      {shown.map((k, i) => (
        <span key={k.t} className="inline-flex items-center gap-1.5 min-w-0">
          {i === 0 && <WatchlistBtn symbol={k.t} />}
          <TickerChartHover symbol={k.t}>
            <span className={chipCls(k.cnf, k.tier)} aria-label={k.name || k.t}>{k.t}</span>
          </TickerChartHover>
          {i === 0 && nameOn && k.name && (
            <span className="text-slate-300 truncate max-w-[180px]">{shortName(k.name)}</span>
          )}
          {/* The lead name's move is already the big number top right. */}
          {i > 0 && k.move != null && (
            <span className={`font-bold tabular-nums ${moveCls(k.move)}`}>{fmtMove(k.move)}</span>
          )}
        </span>
      ))}
      {more > 0 && <span className="text-slate-500 font-semibold">+{more} more</span>}
    </div>
  );
}

/* The stat strip: the same fields and colour rules as the scan tables — CNF,
   RS, RVOL, VOL, $VOL — in words rather than column codes. The day's move is
   not repeated here: it is the big number on the card.

   On the wire these exist only for a name that is on a board. A missing strip
   is the honest answer there, not a row of dashes. */
function Stats({ s }: { s: Partial<StatRow> | null | undefined }) {
  // One fact, in words: how much busier than usual the stock is. Scores,
  // share counts and dollar volume live on the scan tables.
  if (!s || s.rvol == null) return null;
  const x = s.rvol >= 10 ? Math.round(s.rvol).toString() : s.rvol.toFixed(1);
  return <span className={`font-bold tabular-nums ${rvolColor(s.rvol)}`}>{x}× usual volume</span>;
}

/* ---- One story ------------------------------------------------------------
   THE HEADLINE IS THE CARD. Tag first, so the eye knows what kind of story it
   is before reading it; the headline at 15px; the names underneath; the small
   facts last, below a hairline. The day's move for the lead name sits top
   right, where the Confluence report puts it. */
function NewsCard({ tag, tagHint, headline, summary, url, move, flags, tickers, showName, meta, stale, stats, tier }: {
  tag: NewsTag;
  tagHint?: string;
  headline: string;
  /** A sentence or two from the article — the "why" behind the headline. */
  summary?: string | null;
  url: string | null;
  move?: number | null;
  flags?: React.ReactNode;
  tickers: Ticker[];
  showName?: boolean;
  meta: React.ReactNode;
  /** Older than STALE_MIN: the age reads amber so a day-old story next to today's move is visible. */
  stale?: boolean;
  stats?: Partial<StatRow> | null;
  /** The lead name's tier on its own scan — tints the card like every scan table. */
  tier?: EdgeTier | null;
}) {
  const compact = React.useContext(CompactCtx);
  const head = (
    <p className={`${compact ? 'text-[14px] leading-[1.35]' : 'text-[15px] leading-[1.45]'} font-semibold text-slate-100 break-words group-hover/hl:text-cyan-300 transition-colors`}>
      {headline}
    </p>
  );
  /* The ticker is the first thing you see: names and the move on top, the
     headline under them, and the kind of story + source as small print. */
  return (
    <article className={`bg-[#111827] border border-[#1e293b] border-l-4 ${compact ? 'rounded-xl px-3 py-2.5 gap-1.5' : 'rounded-2xl p-4 gap-2.5'} flex flex-col min-w-0 ${tier ? TIER_EDGE[tier] : 'border-l-[#1e293b]'}`}>
      {/* The name and the day's move on top; how busy it is sits under the move, so the
          footer is left with only the story's kind, source and age (27 Oct 2026). */}
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0"><TickerRow tickers={tickers} showName={showName} /></div>
        {(move != null || stats?.rvol != null) && (
          <div className="shrink-0 flex flex-col items-end gap-1">
            {move != null && <span className={`${compact ? 'text-[14px]' : 'text-[16px]'} font-bold tabular-nums leading-none ${moveCls(move)}`}>{fmtMove(move)}</span>}
            <span className="text-[11px]"><Stats s={stats} /></span>
          </div>
        )}
      </div>
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer" className="block group/hl" style={{ textDecoration: 'none' }}>
          {head}
        </a>
      ) : head}
      {summary && <p className={compact ? 'text-[12px] leading-[1.45] text-slate-400 line-clamp-2 -mt-0.5' : 'text-[13px] leading-[1.55] text-slate-300 line-clamp-3 -mt-1'}>{summary}</p>}
      <div className={`mt-auto flex items-center gap-x-2 gap-y-1 flex-wrap ${compact ? 'text-[10px] pt-1.5' : 'text-[11px] pt-2'} text-slate-500 border-t border-[#1e293b]`}>
        {tag !== 'general' && <TagPill tag={tag} hint={tagHint} small />}
        {flags}
        {meta && <span className={stale ? 'text-amber-400/80' : undefined}>{meta}</span>}
      </div>
    </article>
  );
}

const poolTag = (it: PoolItem): NewsTag => tagOf(it.catalyst);
const wireTag = (a: WireItem): NewsTag => tagOf(a.aiTag);

/* A story older than this reads amber: the scans keep a headline up to 5 days, and a day-old
   opinion piece beside today's move looked like the reason for it (27 Oct 2026). */
const STALE_MIN = 12 * 60;

/* One story from any source. The name that leads is the first one on a scan; its move and volume are what the card shows. */
function FeedCard({ it, stats }: { it: FeedStory; stats: Record<string, StatRow> }) {
  const i = it.tickers.findIndex(t => !!stats[t]);
  const order = i > 0 ? [it.tickers[i], ...it.tickers.filter((_, k) => k !== i)] : it.tickers;
  const lead = i >= 0 ? stats[order[0]] : undefined;
  return (
    <NewsCard
      tag={it.tag}
      headline={it.headline}
      summary={it.summary || null}
      url={it.url}
      move={lead?.changePct ?? null}
      showName
      tickers={order.map(t => ({ t, cnf: stats[t]?.cnf ?? null, name: stats[t]?.name ?? null, move: stats[t]?.changePct ?? null, tier: stats[t]?.tier ?? null }))}
      meta={<>
        {[it.publisher, relTime(it.mins)].filter(Boolean).join(' · ')}
        {it.also.length > 0 && <> · also {it.also.slice(0, 3).map((a, k) => (
          <React.Fragment key={a.url}>{k > 0 && ', '}<a href={a.url} target="_blank" rel="noopener noreferrer" className="text-slate-400 hover:text-cyan-300">{a.publisher}</a></React.Fragment>
        ))}</>}
      </>}
      stale={(it.mins ?? 0) > STALE_MIN}
      stats={lead}
      tier={lead?.tier ?? null}
    />
  );
}

/* One analyst move or press release on one line; the line opens the article. */
function StreetRow({ it, s, now }: { it: StreetItem; s?: StatRow; now: number }) {
  const compact = React.useContext(CompactCtx);
  const text = it.kind === 'grade' || it.kind === 'target' ? it.detail || decodeEntities(it.title) : decodeEntities(it.title);
  const strong = it.tag === 'upgrade' || it.tag === 'downgrade';
  const line = <span className={`block truncate ${strong ? 'text-slate-100 font-semibold' : 'text-slate-300'}`}>{text}</span>;
  return (
    <div className={`flex items-center gap-2 ${compact ? 'px-2.5 py-2' : 'px-3.5 py-2'} text-[12px] border-t border-[#1e293b] first:border-t-0`}>
      <span className="w-[58px] shrink-0"><TickerChartHover symbol={it.ticker}><span className={chipCls(s?.cnf, s?.tier)}>{it.ticker}</span></TickerChartHover></span>
      {strong && <span className="shrink-0"><TagPill tag={it.tag} small /></span>}
      <span className="flex-1 min-w-0" title={decodeEntities(it.title)}>
        {it.url ? <a href={it.url} target="_blank" rel="noopener noreferrer" className="block hover:text-cyan-300" style={{ textDecoration: 'none' }}>{line}</a> : line}
      </span>
      {s?.changePct != null && <span className={`shrink-0 font-bold tabular-nums ${moveCls(s.changePct)}`}>{fmtMove(s.changePct)}</span>}
      <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">{relTime(minutesSince(it.publishedUtc, now))}</span>
    </div>
  );
}

function Section({ title, count, info, controls, children }: {
  title: string; count?: string; info: string; controls?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <h2 className={`${LABEL} text-slate-300`}>{title}</h2>
          {count && <span className="text-[12px] font-semibold text-slate-500 tabular-nums">{count}</span>}
          <InfoDot text={info} />
        </div>
        {controls}
      </div>
      {children}
    </section>
  );
}

/* Two INDEPENDENT columns, as the page had before: split the list and stack
   each half, so a two-line headline never leaves a hole beside a one-line
   one. One column on a phone. */
/* Two columns, filled left-to-right; the two cards in a row share a height, but a row is only as
   tall as its own longer headline (auto-rows-fr made every row the page's tallest card, leaving
   one-line headlines in half-empty boxes — 27 Oct 2026). One column on a phone. */
const Grid = ({ children }: { children: React.ReactNode }) => {
  const compact = React.useContext(CompactCtx);
  return <div className={`grid grid-cols-1 ${compact ? 'gap-2' : 'md:grid-cols-2 gap-3.5'} [&>*]:h-full`}>{children}</div>;
};

const Note = ({ children }: { children: React.ReactNode }) => (
  <p className="text-[12px] text-slate-500 bg-[#111827] border border-[#1e293b] rounded-2xl px-4 py-3.5">{children}</p>
);

const ShowAll = ({ open, n, onClick }: { open: boolean; n: number; onClick: () => void }) => (
  <button onClick={onClick} className={`${PILL} ${PILL_OFF} transition-colors`}>{open ? 'Show fewer' : `Show all ${n}`}</button>
);

export default function NewsPage({ embedded = false, compact = false }: { embedded?: boolean; compact?: boolean } = {}) {
  const [pool, setPool] = React.useState<PoolItem[]>([]);
  const [stats, setStats] = React.useState<Record<string, StatRow>>({});
  const [wire, setWire] = React.useState<WireItem[]>([]);
  const [status, setStatus] = React.useState<'loading' | 'ready' | 'error'>('loading');
  const [scope, setScope] = React.useState<'all' | FeedScope>('all');
  const [feedAll, setFeedAll] = React.useState(false);
  const [streetAll, setStreetAll] = React.useState(false);
  const [onTop, setOnTop] = React.useState<string[]>([]);   // links the Catalysts card is showing, so the feed does not repeat them
  /* Analyst moves + press releases (FMP, /api/news/street — owner, 1 Dec 2026). */
  const [street, setStreet] = React.useState<StreetItem[]>([]);
  /* Crypto headlines (owner, 3 Dec 2026) — TapeDeck's News tab only. Null until they answer. */
  const [crypto, setCrypto] = React.useState<CryptoItem[] | null>(null);
  /* Yahoo Finance (owner, 2 Jan 2027), TapeDeck's News tab only. Null until it answers, 'failed' when it does not. */
  const [yahoo, setYahoo] = React.useState<YahooItem[] | 'failed' | null>(null);
  const [yahooAt, setYahooAt] = React.useState(0);
  const [cryptoAt, setCryptoAt] = React.useState(0);
  const [streetScope, setStreetScope] = React.useState<'pool' | 'all'>('pool');
  const [helpOpen, setHelpOpen] = React.useState(false);
  /* Ages are measured against the moment the data arrived, so every card on
     the page agrees and the render stays pure. Refresh moves it. */
  const [loadedAt, setLoadedAt] = React.useState(0);

  const load = React.useCallback(async () => {
    setStatus('loading');
    // On its own, so a slow crypto feed never holds up the rest.
    if (embedded) fetch('/api/news/crypto').then(r => r.json()).then(j => { setCryptoAt(Date.now()); setCrypto(Array.isArray(j?.items) ? j.items : []); }).catch(() => setCrypto(c => c ?? []));
    if (embedded) fetch('/api/news/yahoo').then(r => (r.ok ? r.json() : null)).catch(() => null).then(j => { setYahooAt(Date.now()); setYahoo(y => (Array.isArray(j?.items) ? j.items : Array.isArray(y) ? y : 'failed')); });
    try {
      const [p, w, st] = await Promise.all([
        fetch('/api/news/pool').then(r => r.json()).catch(() => null),
        fetch('/api/news').then(r => r.json()).catch(() => null),
        fetch('/api/news/street').then(r => r.json()).catch(() => null),
      ]);
      const items: PoolItem[] = p?.items ?? [];
      setPool(items);
      setStats(p?.stats ?? {});
      setWire(w?.results ?? []);
      setStreet(Array.isArray(st?.items) ? st.items : []);
      setLoadedAt(Date.now());
      setStatus(items.length || (w?.results?.length ?? 0) ? 'ready' : 'error');
    } catch {
      setStatus('error');
    }
  }, [embedded]);

  React.useEffect(() => { load(); }, [load]);

  /* A pool item without a headline never renders, so it does not count
     anywhere either — the pills and the hero add up to what is on screen. */
  const poolWithNews = React.useMemo(() => pool.filter(it => {
    const h = headlineOf(it);
    if (!h || isLawsuitNoise(h, poolTag(it)) || isEvergreenNoise(h) || isForeignHeadline(h)) return false;
    const m = ageLabelMinutes(it.newsAge);
    return m == null || m < FRESH_MIN;
  }), [pool]);
  // Lawsuit / class-action releases are dropped from both sections.
  const cleanWire = React.useMemo(() => wire.filter(a => {
    const h = decodeEntities(a.cleanHeadline || a.title);
    if (isLawsuitNoise(h, wireTag(a)) || isEvergreenNoise(h) || isForeignHeadline(h)) return false;
    const m = minutesSince(a.publishedUtc, Date.now());
    return m == null || m < FRESH_MIN;
  }), [wire]);

  /* One list from every source. A scan headline counts only when it gives a reason for the move (two stars), as before. */
  const feed = React.useMemo(() => {
    const items: FeedItem[] = [
      ...poolWithNews.filter(i => i.stars >= 2).map((i): FeedItem => ({ id: `b-${i.ticker}-${i.scan}`, from: 'board', tag: poolTag(i), headline: headlineOf(i) ?? '', summary: '', url: i.catalystUrl ?? null, tickers: [i.ticker], mins: ageLabelMinutes(i.newsAge), publisher: i.newsPublisher ?? '' })),
      ...cleanWire.map((a): FeedItem => ({ id: `w-${a.id}`, from: 'wire', tag: wireTag(a), headline: decodeEntities(a.cleanHeadline || a.title), summary: a.summary ? decodeEntities(a.summary) : '', url: a.url, tickers: [...new Set((a.tickers?.length ? a.tickers : [a.ticker]).map(t => String(t).toUpperCase()))], mins: minutesSince(a.publishedUtc, loadedAt), publisher: a.publisher ?? '' })),
      ...(Array.isArray(yahoo) ? yahoo : []).map((y): FeedItem => ({ id: `y-${y.id}`, from: 'yahoo', tag: 'general', headline: y.title, summary: y.summary, url: y.url, tickers: y.tickers, mins: minutesSince(y.publishedUtc, yahooAt), publisher: 'Yahoo Finance' })),
      ...(crypto ?? []).map((c): FeedItem => ({ id: `c-${c.id}`, from: 'crypto', tag: 'general', headline: decodeEntities(c.title), summary: decodeEntities(c.summary), url: c.url, tickers: c.coins.map(x => `${x}USD`), mins: minutesSince(c.publishedUtc, cryptoAt), publisher: c.publisher })),
    ];
    const mine = new Set([...Object.keys(stats), ...TOPD.map(x => x.t), ...turnFavs()]);
    return buildFeed(items, t => mine.has(t), { skip: onTop, ownNames: t => YAHOO_NAMES[t] ?? null });
  }, [poolWithNews, cleanWire, yahoo, crypto, stats, loadedAt, yahooAt, cryptoAt, onTop]);
  const inAll = allView(feed), shown = scope === 'all' ? inAll : feed.filter(x => x.scope === scope);

  /* Analyst moves and press releases: upgrades and downgrades first. A release the feed already carries is left out. */
  const streetRows = React.useMemo(() => streetOrder(street.filter(it => !isLawsuitNoise(it.title) && !isForeignHeadline(it.title)
    && !(it.kind !== 'grade' && it.kind !== 'target' && feed.some(f => f.parts.some(y => sameNews(y, { id: it.id, from: 'wire', tag: it.tag, headline: it.title, summary: '', url: it.url, tickers: [it.ticker], mins: minutesSince(it.publishedUtc, loadedAt), publisher: it.publisher }, t => YAHOO_NAMES[t] ?? null))))), loadedAt),
  [street, feed, loadedAt]);

  /* The feed itself — the CTT chart's Dash tab shows it under the scorecard (owner, 1 Dec 2026). */
  const body = (
              <div className={embedded ? `news-v2 ${compact ? 'space-y-4' : 'space-y-6'}` : 'px-4 md:px-10 py-6 space-y-6'}>

                <div>
                  <h1 className={`${compact ? 'text-[17px]' : 'text-[22px]'} font-bold text-slate-100 tracking-[-0.01em]`}>Today&apos;s news</h1>
                  {!compact && <p className="text-[12px] text-slate-500 mt-1">
                    Your names, the market and crypto in one list, each story once · open a headline to read the article
                  </p>}
                </div>

                {/* No summary box — the page opens on the news itself. Only a
                    loading or error state needs a line here. */}
                {status !== 'ready' && (
                  <p className="text-[14px] text-slate-400">
                    {status === 'loading' ? 'Loading the latest headlines…' : 'No news came back. Try Refresh in a minute.'}
                  </p>
                )}

                {/* ---- Catalysts: written by the cloud routine (25 Nov 2026) ---- */}
                <CatalystList reloadKey={loadedAt} onTop={setOnTop} />

                <SocialTalk reloadKey={loadedAt} compact={compact} moveOf={t => stats[t]?.changePct ?? null} />

                {/* ---- One feed: every source, newest first, each story once ---- */}
                <Section
                  title="News"
                  count={status === 'loading' ? '' : `${shown.length}`}
                  info={`Headlines from your scans${embedded ? ', Yahoo Finance, the market wire and crypto sites' : ' and the market wire'}, newest first. When several sources carry a story it shows once, with the others linked as "also".\n\nMy names: on a scan today, in your Favorites, or on TopD. A scan headline shows only when it gives a reason for the move.${embedded ? ' All carries only the three newest crypto stories; the Crypto button has the rest.' : ''}`}
                  controls={
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {([['all', 'All'], ['mine', 'My names'], ['market', 'Market'], ...(embedded ? [['crypto', 'Crypto']] : [])] as ['all' | FeedScope, string][]).map(([k, l]) => (
                        <button key={k} onClick={() => { setScope(k); setFeedAll(false); }} className={`${PILL} transition-colors ${scope === k ? PILL_ON : PILL_OFF}`}>
                          {l} {k === 'all' ? inAll.length : feed.filter(x => x.scope === k).length}
                        </button>
                      ))}
                    </div>
                  }
                >
                  {status === 'loading' && !feed.length ? <Note>Loading…</Note>
                    : shown.length === 0 ? <Note>Nothing here right now.</Note>
                    : <Grid>{(feedAll ? shown : shown.slice(0, FEED_FIRST)).map(it => <FeedCard key={it.id} it={it} stats={stats} />)}</Grid>}
                  {shown.length > FEED_FIRST && <ShowAll open={feedAll} n={shown.length} onClick={() => setFeedAll(v => !v)} />}
                  {embedded && yahoo === 'failed' && <p className="text-[12px] text-slate-500">Yahoo did not answer, so its stories are missing. Try Refresh in a minute.</p>}
                </Section>

                {(() => {
                  const mineRows = streetRows.filter(it => !!stats[it.ticker]), rows = streetScope === 'pool' ? mineRows : streetRows;
                  return (
                    <Section
                      title="Analyst moves & press releases"
                      count={status === 'loading' ? '' : `${rows.length}`}
                      info={"Rating changes, price targets and companies' own press releases. Upgrades and downgrades come first, then the newest.\n\nOn a scan shows only names on one of your scans; All shows every name."}
                      controls={
                        <div className="flex items-center gap-1.5">
                          {(['pool', 'all'] as const).map(k => (
                            <button key={k} onClick={() => { setStreetScope(k); setStreetAll(false); }} className={`${PILL} transition-colors ${streetScope === k ? PILL_ON : PILL_OFF}`}>
                              {k === 'pool' ? `On a scan ${mineRows.length}` : `All ${streetRows.length}`}
                            </button>
                          ))}
                        </div>
                      }
                    >
                      {status === 'loading' ? <Note>Loading…</Note>
                        : rows.length === 0 ? <Note>{street.length === 0 ? 'Nothing from the analyst feeds right now.' : 'Nothing on a scanned name. Switch to All for the rest.'}</Note>
                        : <div className="bg-[#111827] border border-[#1e293b] rounded-2xl overflow-hidden">{(streetAll ? rows : rows.slice(0, STREET_FIRST)).map(it => <StreetRow key={it.id} it={it} s={stats[it.ticker]} now={loadedAt} />)}</div>}
                      {rows.length > STREET_FIRST && <ShowAll open={streetAll} n={rows.length} onClick={() => setStreetAll(v => !v)} />}
                    </Section>
                  );
                })()}

                <div className="flex items-center gap-3 flex-wrap">
                  <button onClick={load} className={`${PILL} ${PILL_OFF} transition-colors`}>
                    Refresh
                  </button>
                  {/* No timer on purpose — see the header. */}
                  <span className="text-[12px] text-slate-500">
                    Loaded once. Refresh for the latest; the feeds are cached 60–120s at the edge.
                  </span>
                </div>
              </div>
  );
  if (embedded) return compact ? <CompactCtx.Provider value>{body}</CompactCtx.Provider> : body;

  return (
    <div className="news-v2 min-h-screen bg-[#05080f] text-slate-300 font-sans md:py-10 flex justify-center">
      {/* No MarketDataProvider here on purpose. It polls /api/scanner/latest —
          178 KB — every 60 seconds for the quote engine the scanner tables
          need, and nothing on this page reads it. An open news tab would cost
          ~10 MB an hour to display a headline list. The chart hover and the
          watchlist do not touch that context; they were the only reason the
          scanners page wraps all three. */}
      <WatchlistProvider>
          <ActiveChartProvider>
            <div className="w-full max-w-[1200px] bg-[#0b0f1a] md:rounded-[2rem] md:border md:border-white/5 overflow-hidden md:shadow-2xl relative pb-20">

              <div className="px-4 md:px-10 pt-6 md:pt-8 pb-4 md:pb-6 border-b border-white/5 flex flex-wrap justify-between items-center gap-3">
                <a href="https://confluencetradingtools.com" className="flex items-center gap-3.5 md:gap-5 no-underline" style={{ textDecoration: 'none' }}>
                  <img src="/logo.svg" alt="CTT" className="ctt-logo h-9 md:h-10 w-auto drop-shadow-[0_2px_10px_rgba(124,139,250,0.18)]" />
                  <div className="leading-none">
                    <h2 className="text-xl md:text-[1.75rem] font-bold text-slate-50 tracking-[-0.025em] leading-[1.05] antialiased">
                      Confluence Trading Tools
                    </h2>
                    <p className="text-[10px] font-semibold text-slate-500 tracking-[0.22em] uppercase mt-1.5">
                      News On Your Names
                    </p>
                  </div>
                </a>
                <div className="flex items-center gap-2">
                  <ThemeToggle />
                  <WatchlistPanel hideToggle />
                  <button
                    onClick={() => setHelpOpen(true)}
                    className="w-8 h-8 flex items-center justify-center rounded-lg text-sm font-bold bg-slate-700/60 hover:bg-slate-600 text-slate-400 hover:text-slate-200 transition-colors shrink-0"
                    aria-label="Help"
                  >
                    ?
                  </button>
                </div>
                {/* The links get their own centred row on a phone: they are the
                    width of the screen, so sharing a line with the brand and the
                    controls is what pushed the theme toggle onto a line of its own.
                    From md up `order-none` puts them back inline. */}
                <div className="w-full flex justify-center order-last md:w-auto md:order-none">
                  <DashNav />
                </div>
              </div>

              {body}

              <div className="text-center text-[10px] text-slate-600 pt-10 pb-4 px-4">
                Confluence Trading Tools LLC © {new Date().getFullYear()} • Not investment advice.
              </div>
            </div>
            <HelpModal isOpen={helpOpen} onClose={() => setHelpOpen(false)} />
          </ActiveChartProvider>
      </WatchlistProvider>
    </div>
  );
}
