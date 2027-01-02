'use client';
/* components/SocialTalk.tsx — Social Sentiment on the News page (owner, 2 Jan 2027: "move social sentiment to news … expand that a
 * little. maybe top 5"). The five names StockTwits and Reddit talk about most, each with why, the crowd's lean and how loud it is.
 * Reads the CDN-cached /api/sentiment/latest once per News load, no timer: TapeDeck's old list asked every 5 minutes.
 * The crowd, not a signal: untested. */
import React from 'react';
import InfoDot from './InfoDot';
import TickerChartHover, { WatchlistBtn } from './TickerChartHover';
import { crowdMood, talkedAbout, type SentimentLive, type SentimentRow } from '@/lib/sentiment';
import { fmtMove, etDateKey } from '@/lib/newsView';

const FIRST = 5;
const PILL = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-[3px] text-[11px] font-bold tracking-[0.06em] uppercase leading-[1.3] whitespace-nowrap text-slate-500 bg-transparent border-[#1e293b] hover:text-slate-300 transition-colors';
const MOOD = { Bullish: ['text-emerald-400', 'bg-emerald-400'], Bearish: ['text-rose-400', 'bg-rose-400'], Split: ['text-slate-300', 'bg-slate-400'] } as const;
const INFO = 'The names people talk about most on StockTwits and Reddit, read every 15 minutes from 7 AM to 8 PM ET on weekdays.\n\nBullish %: of the latest 30 StockTwits messages, the share tagged bullish among those tagged either way. Hidden under five tags.\n\nReddit: mentions in 24 hours, against the 24 hours before. Bluesky: posts with the $ticker in 24 hours.\n\nThis is what the crowd says, not a buy signal. It is loudest near tops as often as near starts.';

const asOf = (ms: number, now: number) => new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', ...(etDateKey(ms) === etDateKey(now) ? {} : { weekday: 'short', month: 'short', day: 'numeric' }) }) + ' ET';

function Row({ r, i, move, compact }: { r: SentimentRow; i: number; move: number | null; compact: boolean }) {
  const [open, setOpen] = React.useState(false);   // phone: the reason is three lines until tapped
  const mood = crowdMood(r), rd = r.reddit, loud = rd && rd.prev >= 5 ? rd.mentions / rd.prev : null;
  return (
    <div className={`${compact ? 'px-3 py-2.5' : 'px-4 py-3'} border-t border-[#1e293b] first:border-t-0 min-w-0`}>
      <div className="flex items-center gap-2 min-w-0">
        <span className="w-4 shrink-0 text-[12px] text-slate-500 tabular-nums">{i}</span>
        <WatchlistBtn symbol={r.t} />
        <TickerChartHover symbol={r.t}><span className="inline-block text-[12px] font-bold tracking-wider px-1.5 py-[2px] rounded border leading-none text-slate-200 bg-slate-500/10 border-white/10">{r.t}</span></TickerChartHover>
        {move != null && <span className={`text-[12px] font-bold tabular-nums ${move > 0 ? 'text-emerald-400' : move < 0 ? 'text-rose-400' : 'text-slate-400'}`}>{fmtMove(move)}</span>}
        <span className="ml-auto shrink-0 flex items-center gap-2">
          {mood ? <>
            <span className="w-[48px] h-[5px] rounded-full bg-[#1e293b] overflow-hidden" aria-hidden><span className={`block h-full ${MOOD[mood.word][1]}`} style={{ width: `${mood.pct}%` }} /></span>
            <span className={`text-[12px] font-semibold tabular-nums ${MOOD[mood.word][0]}`}>{mood.word === 'Split' ? 'Split' : mood.word} · {mood.pct}% bullish</span>
          </> : <span className="text-[12px] text-slate-500">Too few votes</span>}
        </span>
      </div>
      {r.st?.summary && <p onClick={compact ? () => setOpen(v => !v) : undefined} className={`${compact ? `text-[12px] ${open ? '' : 'line-clamp-3'}` : 'text-[13px]'} leading-[1.5] text-slate-300 mt-1.5`}>{r.st.summary}</p>}
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-slate-500 tabular-nums mt-1.5">
        {r.st?.rank != null && <span>#{r.st.rank} on StockTwits</span>}
        {rd && rd.mentions > 0 && <span>Reddit {rd.mentions} mentions{loud == null ? '' : loud >= 1.5 ? <span className="text-emerald-400"> · up from {rd.prev}</span> : loud <= 0.67 ? ` · down from ${rd.prev}` : ` · was ${rd.prev}`}</span>}
        {(r.bsky?.posts ?? 0) > 0 && <span>Bluesky {r.bsky!.posts} posts</span>}
      </div>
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
        {(all ? rows : rows.slice(0, FIRST)).map((r, i) => <Row key={r.t} r={r} i={i + 1} move={moveOf(r.t) ?? (r.chg || null)} compact={compact} />)}
      </div>
      {rows.length > FIRST && <button onClick={() => setAll(v => !v)} className={PILL}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}
    </section>
  );
}
