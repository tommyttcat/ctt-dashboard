'use client';
/* components/SocialTalk.tsx — Social Sentiment on the News page (owner, 2 Jan 2027: "move social sentiment to news … expand that a
 * little. maybe top 5"). The five names StockTwits and Reddit talk about most, each with why, the crowd's lean and how loud it is.
 * Reads the CDN-cached /api/sentiment/latest once per News load, no timer. % and volume are live from
 * /api/live-quotes, as on the Catalysts card whose row format this follows.
 * The crowd, not a signal: untested. */
import React from 'react';
import InfoDot from './InfoDot';
import { NameCol, StatCol, rvolOf, useLiveQuotes, type LQ } from './CatalystList';
import { crowdMood, talkedAbout, type SentimentLive, type SentimentRow } from '@/lib/sentiment';
import { etDateKey } from '@/lib/newsView';

const FIRST = 5;
const PILL = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-[3px] text-[11px] font-bold tracking-[0.06em] uppercase leading-[1.3] whitespace-nowrap text-slate-500 bg-transparent border-[#1e293b] hover:text-slate-300 transition-colors';
const MOOD = { Bullish: 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30', Bearish: 'text-rose-300 bg-rose-500/10 border-rose-400/30', Split: 'text-amber-300 bg-amber-500/10 border-amber-400/30', None: 'text-slate-500 bg-slate-500/10 border-white/10' } as const;
const INFO = 'The names people talk about most on StockTwits and Reddit, read every 15 minutes from 7 AM to 8 PM ET on weekdays.\n\nBullish, Bearish or Split, with a %: of the latest 30 StockTwits messages, the share tagged bullish among those tagged either way. At least five tags needed.\n\nReddit: mentions in 24 hours, "was" = the 24 hours before. Bluesky: posts with the $ticker in 24 hours.\n\nThis is what the crowd says, not a buy signal. It is loudest near tops as often as near starts.';

const asOf = (ms: number, now: number) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', ...(etDateKey(ms) === etDateKey(now) ? {} : { weekday: 'short', month: 'short', day: 'numeric' }) }) + ' ET';

const CHIP = 'inline-flex items-center rounded-full border px-2.5 py-[3px] text-[11px] font-bold tracking-[0.06em] uppercase leading-[1.3] whitespace-nowrap text-slate-400 bg-slate-500/10 border-white/10';

/* The Catalysts row, with the crowd's lean where that card has its grade. On a phone the text runs under the columns. */
function Row({ r, i, lq, move, at, compact }: { r: SentimentRow; i: number; lq: LQ; move: number | null; at: string; compact: boolean }) {
  const [open, setOpen] = React.useState(false);   // phone: the reason is three lines until tapped
  const mood = crowdMood(r), rd = r.reddit, loud = rd && rd.prev >= 5 ? rd.mentions / rd.prev : null;
  const body = (
    <div className={compact ? 'basis-full min-w-0' : 'flex-1 min-w-0'}>
      <div className="flex items-start gap-2">
        <span className={`inline-block shrink-0 text-[11px] px-1.5 py-[2px] font-bold rounded border leading-none mt-[3px] tabular-nums ${mood ? MOOD[mood.word] : MOOD.None}`}>{mood ? `${mood.word} ${mood.pct}%` : 'Too few votes'}</span>
        {r.st?.summary
          ? <span onClick={compact ? () => setOpen(v => !v) : undefined} className={`${compact ? `text-[13px] ${open ? '' : 'line-clamp-3'}` : 'text-[15px]'} leading-snug text-slate-100`}>{r.st.summary}</span>
          : <span className={`${compact ? 'text-[13px]' : 'text-[15px]'} leading-snug text-slate-500`}>No reason given on StockTwits</span>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 mt-1.5 tabular-nums">
        {r.st?.rank != null && <span className={CHIP}>StockTwits #{r.st.rank}</span>}
        {rd && rd.mentions > 0 && <span className={CHIP}>Reddit {rd.mentions}{loud != null && <span className={`ml-1 ${loud >= 1.5 ? 'text-emerald-400' : 'text-slate-500'}`}>was {rd.prev}</span>}</span>}
        {(r.bsky?.posts ?? 0) > 0 && <span className={CHIP}>Bluesky {r.bsky!.posts}</span>}
        <span className="text-[12px] text-slate-500">{at}</span>
      </div>
    </div>
  );
  return (
    <div className={`flex gap-3 ${compact ? 'flex-wrap gap-y-2' : ''} px-3.5 md:px-4 py-3 border-t border-[#1e293b] first:border-t-0`}>
      <span className="w-5 shrink-0 text-[12px] text-slate-500 tabular-nums pt-[2px]">{i}</span>
      <NameCol ticker={r.t} name={r.n} sector={r.sector} />
      {compact ? <span className="flex-1" /> : body}
      <StatCol chg={lq ? lq.pct : move} rvol={rvolOf(lq?.vol ?? null, r.avgVol) ?? r.rvol ?? null} vol={lq?.vol ?? r.vol ?? null} cap={r.cap ?? null} />
      {compact && body}
    </div>
  );
}

export default function SocialTalk({ reloadKey, compact = false, moveOf }: { reloadKey: number; compact?: boolean; moveOf: (t: string) => number | null }) {
  const [got, setGot] = React.useState<{ live: SentimentLive; at: number } | null>(null);
  const [all, setAll] = React.useState(false);
  React.useEffect(() => {
    if (!reloadKey) return;   // 0 until the page's own first load: one request a load, not two
    let on = true;
    fetch('/api/sentiment/latest').then(r => (r.ok ? r.json() : null)).then(j => { if (on && Array.isArray(j?.live?.rows)) setGot({ live: j.live, at: Date.now() }); }).catch(() => {});
    return () => { on = false; };
  }, [reloadKey]);
  const rows = React.useMemo(() => talkedAbout(got?.live.rows ?? []), [got]);
  const shown = all ? rows : rows.slice(0, FIRST);
  const live = useLiveQuotes(shown.map(r => r.t).sort().join(','));
  if (!got || !rows.length) return null;
  const down = Object.entries(got.live.sources).filter(([, v]) => v === 'unavailable').map(([k]) => (k === 'stocktwits' ? 'StockTwits' : k === 'reddit' ? 'Reddit' : 'Bluesky'));
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className="text-[11px] font-bold tracking-[0.14em] uppercase text-slate-300">Social sentiment</h2>
        <span className="text-[12px] font-semibold text-slate-500 tabular-nums">{asOf(got.live.asOf, got.at)}{down.length ? ` · ${down.join(', ')} missing` : ''}</span>
        <InfoDot text={INFO} />
      </div>
      <div className="bg-[#111827] border border-[#1e293b] rounded-2xl overflow-hidden">
        {shown.map((r, i) => <Row key={r.t} r={r} i={i + 1} lq={live?.quotes?.[r.t]} move={moveOf(r.t) ?? (r.chg || null)} at={asOf(got.live.asOf, got.at)} compact={compact} />)}
      </div>
      {rows.length > FIRST && <button onClick={() => setAll(v => !v)} className={PILL}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </section>
  );
}
