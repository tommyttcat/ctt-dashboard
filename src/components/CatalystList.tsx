'use client';
/* News page catalyst list (25 Nov 2026). Written by a cloud routine every 30
   minutes 7:30-12:30 ET + 2:00/3:30 PM (see lib/catalysts.ts); this card reads /api/catalysts
   once on load and on Refresh. % change and volume are live: /api/live-quotes
   (Webull real-time, 15s edge, 0 KV) with one sorted symbol list, so every
   viewer shares one cache entry. No cache-buster. */
import React from 'react';
import InfoDot from './InfoDot';
import TickerChartHover, { PlanPickCtx, PlatBtn, WatchlistBtn } from './TickerChartHover';
import type { CatalystItem, CatalystsPayload, Grade } from '@/lib/catalysts';
import type { LiveQuotesPayload } from '@/app/api/live-quotes/route';
import { poll, pollMs } from '@/lib/poll';
import { etMinuteNow, paceOf } from '@/lib/scans/checklist';
import { isTradingDay } from '@/lib/marketCalendar';

const LABEL = 'text-[11px] font-bold tracking-[0.14em] uppercase';
const PILL = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-[3px] text-[11px] font-bold tracking-[0.06em] uppercase leading-[1.3] whitespace-nowrap';
const PILL_ON = 'text-slate-200 bg-[#1e293b] border-[#1e293b]';
const PILL_OFF = 'text-slate-500 bg-transparent border-[#1e293b] hover:text-slate-300';

const GRADE_CLS: Record<Grade, string> = {
  'A★': 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30',
  A: 'text-emerald-300 bg-emerald-500/10 border-emerald-400/30',
  B: 'text-amber-300 bg-amber-500/10 border-amber-400/30',
  P2: 'text-slate-300 bg-slate-500/10 border-white/10',
};
const GRADE_TIP: Record<Grade, string> = {
  'A★': 'A★: a hard, new, company-specific fact (trial data, signed contract, beat-and-raise) with size behind the move.',
  A: 'A: a clear company-specific reason for the move.',
  B: 'B: a real reason, but smaller, older or already partly priced.',
  P2: 'P2: passed the screen; the news is thin, vague or not new.',
};
const TAG_CLS = (t: string) => (t === 'Earnings' ? 'text-amber-300 bg-amber-500/10 border-amber-400/30' : 'text-slate-400 bg-slate-500/10 border-white/10');

const fmtChg = (v: number | null) => (v == null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(1)}%`);
const chgCls = (v: number | null) => (v == null ? 'text-slate-500' : v > 0 ? 'text-emerald-400' : v < 0 ? 'text-rose-400' : 'text-slate-400');
const fmtBig = (v: number | null, money = false) => {
  if (v == null || !Number.isFinite(v)) return '—';
  const p = money ? '$' : '';
  return v >= 1e12 ? `${p}${(v / 1e12).toFixed(1)}T` : v >= 1e9 ? `${p}${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${p}${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${p}${Math.round(v / 1e3)}K` : `${p}${Math.round(v)}`;
};
/* RVOL as in TapeDeck: live volume over the usual day's, scaled to the time of day (lib/scans/checklist paceOf). */
/* On a weekend or holiday the volume is the last session's, a full day already, so it is not scaled up (2 Jan 2027: FCX read 8.8x on a 3x day). */
export const rvolOf = (vol: number | null, avg: number | null | undefined) => (vol != null && avg ? (isTradingDay(etDay(new Date().toISOString())) ? paceOf(vol / avg, etMinuteNow()) : vol / avg) : null);
const fmtX = (v: number | null) => (v == null ? '—' : `${v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1)}x`);
const rvolCls = (v: number | null) => (v == null ? 'text-slate-500' : v >= 2 ? 'text-emerald-400' : v >= 1.2 ? 'text-slate-200' : 'text-slate-400');
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET';
const etDay = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

type Filter = 'all' | 'earnings' | 'gappers' | 'new';

export type LQ = { pct: number; vol: number | null } | undefined;

/* Type sizes. `sm` (25 Nov 2026) is the Briefing page's: 12px text and 8px chips like its other
   cards; the default is the News page's larger list. */
const SIZES = {
  md: { idx: 'text-[12px]', chip: 'text-[12px] px-1.5 py-[2px]', name: 'text-[12px]', grade: 'text-[11px] px-1.5 py-[2px]', sum: 'text-[15px]', pill: PILL, time: 'text-[12px]', chg: 'text-[15px]', meta: 'text-[12px]', pad: 'px-3.5 md:px-4 py-3', col: 'w-[88px] md:w-[120px]' },
  sm: { idx: 'text-[10px]', chip: 'text-[8px] px-1 py-[1px] min-w-[28px] text-center', name: 'text-[10px]', grade: 'text-[8px] px-1 py-[1px]', sum: 'text-[12px]', pill: 'inline-flex items-center rounded-full border px-1.5 py-[1px] text-[8px] font-bold tracking-[0.06em] uppercase leading-[1.3] whitespace-nowrap', time: 'text-[10px]', chg: 'text-[12px]', meta: 'text-[10px]', pad: 'px-3 md:px-4 py-2', col: 'w-[76px] md:w-[110px]' },
} as const;

/* The two outer columns of a row, shared with Social Sentiment (components/SocialTalk; owner, 2 Jan 2027: "format like this"). */
export function NameCol({ ticker, name, sector, size = 'md' }: { ticker: string; name?: string | null; sector?: string | null; size?: keyof typeof SIZES }) {
  const z = SIZES[size], plat = React.useContext(PlanPickCtx) != null;   // TapeDeck: room for PLAT beside the ticker
  // TapeDeck: every ticker box the same width, so PLAT lines up down the list (owner, 2 Jan 2027).
  return (
    <div className={`${plat ? 'w-[118px] md:w-[130px]' : z.col} shrink-0 min-w-0`}>
      <div className="flex items-center gap-1.5">
        <WatchlistBtn symbol={ticker} />
        <span className={plat ? 'flex [&>span]:flex' : 'contents'}>
          <TickerChartHover symbol={ticker}>
            <span className={`${plat ? 'inline-flex h-[20px] min-w-[62px] items-center justify-center' : 'inline-block'} ${z.chip} font-bold tracking-wider rounded border leading-none text-slate-200 bg-slate-500/10 border-white/10`}>{ticker}</span>
          </TickerChartHover>
        </span>
        <PlatBtn symbol={ticker} />
      </div>
      {/* Sector, not the company name (owner, 22 Dec 2026); the name is its hover. */}
      <div className={`${z.name} leading-snug text-slate-500 mt-1`} title={name || undefined}>{sector || '—'}</div>
    </div>
  );
}
export function StatCol({ chg, rvol, vol, cap, size = 'md' }: { chg: number | null; rvol: number | null; vol: number | null; cap: number | null; size?: keyof typeof SIZES }) {
  const z = SIZES[size], sm = size === 'sm';
  return (
    <div className="shrink-0 text-right tabular-nums">
      <div className={`${z.chg} font-bold whitespace-nowrap ${chgCls(chg)}`}>{sm && <span className={`${z.meta} font-semibold mr-1.5 ${rvolCls(rvol)}`} title="RVOL: volume so far against what is usual by this time of day">{fmtX(rvol)}</span>}{fmtChg(chg)}</div>
      {sm
        ? <div className={`${z.meta} text-slate-500 whitespace-nowrap mt-1`}>{fmtBig(vol)} vol · {fmtBig(cap, true)} cap</div>
        : <>
            <div className={`${z.meta} font-semibold ${rvolCls(rvol)}`} title="RVOL: volume so far against what is usual by this time of day">{fmtX(rvol)} RVOL</div>
            <div className={`${z.meta} text-slate-500`}>{fmtBig(vol)} vol</div>
            <div className={`${z.meta} text-slate-500`}>{fmtBig(cap, true)}</div>
          </>}
    </div>
  );
}

export function Row({ r, i, runAt, lq, size = 'md', showNew = true }: { r: CatalystItem; i: number; runAt: string; lq: LQ; size?: keyof typeof SIZES; showNew?: boolean }) {
  const z = SIZES[size];
  /* sm (Briefing): two lines a row — no per-row time (the header has it), volume and cap on one line. */
  const sm = size === 'sm';
  const chg = lq ? lq.pct : r.chg;
  const vol = lq?.vol ?? r.vol;
  const rvol = rvolOf(lq?.vol ?? null, r.avgVol);   // live volume only: the run's own is as old as the run
  return (
    <div className={`flex gap-3 ${z.pad} border-t border-[#1e293b] first:border-t-0`}>
      <span className={`w-5 shrink-0 ${z.idx} text-slate-500 tabular-nums pt-[2px]`}>{i}</span>
      <NameCol ticker={r.ticker} name={r.name} sector={r.sector} size={size} />
      <div className="flex-1 min-w-0">
        <div className="flex items-start gap-2">
          <InfoDot text={GRADE_TIP[r.grade]}>
            <span className={`inline-block ${z.grade} font-bold rounded border leading-none mt-[2px] ${GRADE_CLS[r.grade]}`}>{r.grade}</span>
          </InfoDot>
          {r.url
            ? <a href={r.url} target="_blank" rel="noopener noreferrer" className={`${z.sum} leading-snug text-slate-100 hover:text-white no-underline`}>{r.summary}</a>
            : <span className={`${z.sum} leading-snug text-slate-100`}>{r.summary}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
          {r.tags.map(t => <span key={t} className={`${z.pill} ${TAG_CLS(t)}`}>{t}</span>)}
          {showNew && r.isNew && <span className={`${z.pill} text-sky-300 bg-sky-500/10 border-sky-400/30`}>New</span>}
          {!sm && <span className={`${z.time} text-slate-500`}>{fmtTime(runAt)}</span>}
        </div>
      </div>
      <StatCol chg={chg} rvol={rvol} vol={vol} cap={r.mktCap} size={size} />
    </div>
  );
}

/* Live % change and volume for a sorted symbol list: /api/live-quotes, 30s
   in market hours, 5 min outside (lib/poll pauses hidden tabs). 0 KV. */
export function useLiveQuotes(syms: string): LiveQuotesPayload | null {
  const [live, setLive] = React.useState<LiveQuotesPayload | null>(null);
  React.useEffect(() => {
    if (!syms) return;
    let on = true;
    const load = () => fetch(`/api/live-quotes?s=${syms}`)
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (on) setLive(j && typeof j === 'object' ? j : null); })
      .catch(() => { if (on) setLive(null); });
    load();
    const stop = poll(load, pollMs.marketHours(30_000, 300_000));
    return () => { on = false; stop(); };
  }, [syms]);
  return live;
}

/* Briefing page and Setups Summary (25 Nov 2026): the top five of the latest
   catalyst run, each in its own page's format. Hidden until today's first run (7:30 ET) so a stale
   list from the last trading day never reads as today's. Re-reads
   /api/catalysts every 5 minutes (edge-cached 120s, so KV is flat in
   readers); the list itself only changes every 30 minutes, 7:30-12:30 ET, then 2:00 and 3:30 PM. */
/** Today's top five ranked catalysts with live quotes; empty before the day's first run. */
export function useTopCatalysts() {
  const [data, setData] = React.useState<CatalystsPayload | null>(null);
  React.useEffect(() => {
    let on = true;
    const load = () => fetch('/api/catalysts')
      .then(r => (r.ok ? r.json() : null))
      .then(j => { if (on && j && Array.isArray(j.ranked)) setData(j); })
      .catch(() => {});
    load();
    const stop = poll(load, 300_000);
    return () => { on = false; stop(); };
  }, []);
  const top = React.useMemo(
    () => (data && etDay(data.runAt) === etDay(new Date().toISOString()) ? data.ranked.slice(0, 5) : []),
    [data],
  );
  /* Sorted, so the Briefing page and the dashboard send the same URL and share one edge entry. */
  const live = useLiveQuotes(top.map(r => r.ticker).sort().join(','));
  return { data, top, live };
}

export { GRADE_CLS, GRADE_TIP, fmtTime as fmtCatalystTime };

/** Briefing page (25 Nov 2026): the top five as News-page rows at the page's own type sizes. */
export function TopCatalysts({ wrap = b => b }: { wrap?: (body: React.ReactNode) => React.ReactNode }) {
  const { data, top, live } = useTopCatalysts();
  if (!data || !top.length) return null;
  return wrap(
    <div className="space-y-2">
      <div className="text-[10px] text-slate-500 tabular-nums">
        Top {top.length} of {data.ranked.length + data.passed.length} as of {fmtTime(data.runAt)} · % and volume live · grades are a read of the news, not a buy signal · <a href="/news" className="text-violet-400 hover:text-violet-300">all on News</a>
      </div>
      <div className="bg-[#111827] border border-[#1e293b] rounded-2xl overflow-hidden">
        {top.map((r, i) => <Row key={r.ticker} r={r} i={i + 1} runAt={data.runAt} lq={live?.quotes?.[r.ticker]} size="sm" showNew={top.some(x => !x.isNew)} />)}
      </div>
    </div>
  );
}

const FIRST = 5;   // rows before "Show all" (owner, 2 Jan 2027)
/** `onTop` is told the links of the rows always on screen, so the feed under the card does not repeat them. */
export default function CatalystList({ reloadKey, onTop }: { reloadKey: number; onTop?: (urls: string[]) => void }) {
  const [all, setAll] = React.useState(false);
  const [data, setData] = React.useState<CatalystsPayload | null>(null);
  const [state, setState] = React.useState<'loading' | 'ready' | 'empty'>('loading');
  const [filter, setFilter] = React.useState<Filter>('all');

  React.useEffect(() => {
    let on = true;
    fetch('/api/catalysts')
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (!on) return;
        if (j && Array.isArray(j.ranked)) { setData(j); setState('ready'); onTop?.((j as CatalystsPayload).ranked.slice(0, FIRST).map(r => r.url).filter((u): u is string => !!u)); } else setState('empty');
      })
      .catch(() => on && setState('empty'));
    return () => { on = false; };
  }, [reloadKey, onTop]);

  const liveSyms = React.useMemo(
    () => (data ? [...new Set([...data.ranked, ...data.passed].map(r => r.ticker))].sort().slice(0, 100).join(',') : ''),
    [data],
  );
  const live = useLiveQuotes(liveSyms);
  const lqOf = (t: string): LQ => live?.quotes?.[t];

  const keep = React.useCallback((r: CatalystItem) =>
    filter === 'all' ? true
      : filter === 'earnings' ? r.source !== 'gapper'
      : filter === 'gappers' ? r.source !== 'earnings'
      : !!r.isNew, [filter]);

  if (state === 'loading') return null;
  if (state === 'empty' || !data) {
    return <p className="text-[12px] text-slate-500 bg-[#111827] border border-[#1e293b] rounded-2xl px-4 py-3.5">No catalyst run yet. The list is written before the open and through the morning on weekdays.</p>;
  }

  const ranked = data.ranked.filter(keep);
  const passed = data.passed.filter(keep);
  const more = ranked.length + passed.length, shownRows = all ? ranked : ranked.slice(0, FIRST);
  const old = etDay(data.runAt) !== etDay(new Date().toISOString());
  const info = 'A scheduled Claude routine reads today’s gappers and earnings reporters with their SEC 8-K filings and news, then writes one line on what happened and grades it. Re-read every 30 minutes from 7:30 to 12:30 ET, then at 2:00 and 3:30 PM, on weekdays. Moves are ranked against each stock’s usual daily range, counting the move from the open as well as from yesterday’s close. % change, volume and RVOL are live (real-time, refreshed every 30 seconds); RVOL is volume so far against what is usual by this time of day; market cap is as of the run. Grades are a read of the news, not a buy signal and not a tested edge.';

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2 flex-wrap">
        <h2 className={`${LABEL} text-slate-300`}>Catalysts</h2>
        <span className="text-[12px] font-semibold text-slate-500 tabular-nums">
          {old ? `${etDay(data.runAt)} ` : ''}{fmtTime(data.runAt)} · {data.gappers} gappers · {data.earnings} earnings
        </span>
        <InfoDot text={info} />
      </div>

      {data.top && (
        <div className="bg-[#111827] border border-[#1e293b] border-l-2 border-l-emerald-400/60 rounded-2xl px-4 py-3">
          <div className={`${LABEL} text-slate-500`}>Top of the list</div>
          <p className="text-[15px] leading-snug text-slate-100 mt-1"><span className="font-bold">{data.top.ticker}</span> {data.top.text}</p>
        </div>
      )}

      {all && <div className="flex items-center gap-1.5 flex-wrap">
        {([['all', 'All'], ['earnings', 'Earnings'], ['gappers', 'Gappers'], ['new', 'New in last run']] as [Filter, string][]).map(([k, l]) => (
          <button key={k} onClick={() => setFilter(k)} className={`${PILL} transition-colors ${filter === k ? PILL_ON : PILL_OFF}`}>{l}</button>
        ))}
      </div>}

      {all && <div className={`${LABEL} text-slate-500`}>Ranked · {ranked.length}</div>}
      {ranked.length
        ? <div className="bg-[#111827] border border-[#1e293b] rounded-2xl overflow-hidden">{shownRows.map((r, i) => <Row key={r.ticker} r={r} i={i + 1} runAt={data.runAt} lq={lqOf(r.ticker)} />)}</div>
        : <p className="text-[12px] text-slate-500">None under this filter.</p>}

      {all && passed.length > 0 && (
        <>
          <div className={`${LABEL} text-slate-500`}>Passed the screen, lower grade · {passed.length}</div>
          <div className="bg-[#111827] border border-[#1e293b] rounded-2xl overflow-hidden">{passed.map((r, i) => <Row key={r.ticker} r={r} i={ranked.length + i + 1} runAt={data.runAt} lq={lqOf(r.ticker)} />)}</div>
        </>
      )}
      {more > shownRows.length && !all && <button onClick={() => setAll(true)} className={`${PILL} ${PILL_OFF} transition-colors`}>Show all {more}</button>}
      {all && <button onClick={() => { setAll(false); setFilter('all'); }} className={`${PILL} ${PILL_OFF} transition-colors`}>Show fewer</button>}
    </section>
  );
}
