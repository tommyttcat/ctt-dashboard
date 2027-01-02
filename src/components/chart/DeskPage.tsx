'use client';

/* components/chart/DeskPage.tsx — the Trading Desk (owner, 26 Dec 2026), TapeDeck's tab beside News and a switch on the
 * phone's News tab. The rules and the wording live in lib/desk; this only lays them out. Tap a ticker for its chart. */

import React, { useEffect, useState } from 'react';
import { sampleDesk, sortVolume, type VolKey, type Desk, type DeskIdea } from '@/lib/desk';
import { loadDesk, useDesk, useDeskFeed, type DeskData as Data } from '@/lib/chart/deskFeed';
import PlanTrade, { type PlanSeed } from './PlanTrade';
import PlatRecord from './PlatRecord';
import TopD from './TopD';
import MarketFeed from './MarketFeed';
import Gappers from './Gappers';
import Recommendations from './Recommendations';
import SoxBox from './SoxBox';
import { setDeskAlerts, useDeskAlertsOn } from './useDeskAlerts';
import { KIND_NAME, verdictOf, type Recap } from '@/lib/deskLog';

const shares = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : `${Math.round(v / 1e3)}K`);
const dollars = (v: number) => `$${shares(v)}`;
const money = (n: number) => `$${n.toFixed(2)}`;
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;
const tone = (n: number | null) => (n == null ? 'text-[var(--muted)]' : n >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]');
const STANCE: Record<Desk['market']['stance'], string> = { 'Risk on': 'text-[var(--up)]', Selective: 'text-[var(--warn)]', Defensive: 'text-[var(--down)]', Unknown: 'text-[var(--muted)]' };

/* Sample mode (?fixture=1). */
const gapRow = (t: string, gap: number, pctNow: number, why: string | null, filled = false) => ({ t, gap, pct: pctNow, price: 20, vol: 4.2e6, rvol: 3.4, filled, why, url: why ? 'https://example.com' : null });
const sampleLive = (): Data => ({ ...sampleDesk(Date.now()), gappers: { at: Date.now(), pre: false, up: [gapRow('AAAA', 18.2, 24.1, 'Sample story: the company raised its sales forecast for the year after a record quarter'), gapRow('BBBB', 7.5, -1.2, null, true)], down: [gapRow('CCCC', -12.4, -9.8, 'Sample story: weak guidance')] }, phase: 'open', preAt: null, earningsChecked: true, catalyst: { t: 'FFFF', text: 'Sample story: a new import tariff lifts every miner of the metal.', url: 'https://example.com', runAt: '2026-12-31T20:31:00Z', big: [{ t: 'FFFF', chg: 13.3 }, { t: 'GGGG', chg: 12.7 }], small: [{ t: 'HHHH', chg: 166.3 }] }, events: [{ at: '14:00', name: 'Sample Fed minutes' }],
  recap: { on: '2026-12-28', rows: [{ t: 'AAAA', k: 'day', from: '2026-12-28', r: 2.1 }, { t: 'BBBB', k: 'pre', from: '2026-12-28', r: -1.4 }], totals: [{ k: 'pre', n: 1, up: 0, avg: -1.4, open: 0 }, { k: 'day', n: 1, up: 1, avg: 2.1, open: 0 }, { k: 'swing', n: 0, up: 0, avg: 0, open: 3 }] } });

function Points({ title, items, mark, color }: { title: string; items: string[]; mark: string; color: string }) {
  return (
    <div className="min-w-0">
      <h4 className="mb-1 text-[12px] font-semibold text-[var(--text)]">{title}</h4>
      <ul className="space-y-1">
        {items.map(s => <li key={s} className="flex gap-2 text-[13px] leading-[1.45] text-[var(--text)]"><span aria-hidden className={`shrink-0 font-semibold ${color}`}>{mark}</span><span className="min-w-0">{s}</span></li>)}
      </ul>
    </div>
  );
}

const HOT = 'font-semibold text-[var(--up)]';
/** The numbers under a card's name. A stat no scan carries is left off. */
function Stats({ s }: { s: DeskIdea['stats'] | undefined }) {
  if (!s) return null;   // a list saved before the numbers were added
  const cells: [string, string | null, string, string?][] = [
    ['VOL', s.vol != null ? shares(s.vol) : null, 'Shares traded'], ['$VOL', s.dvol != null ? dollars(s.dvol) : null, 'Dollars traded'],
    ['RVOL', s.rvol != null ? `${s.rvol.toFixed(1)}x` : null, 'Against usual for this time of day', s.rvol != null && s.rvol >= 2 ? HOT : ''],
    ['% VOL', s.pctVol != null ? `${s.pctVol.toLocaleString('en-US')}%` : null, 'Shares traded as a percent of a usual full day'],
    ['RS', s.rs != null ? String(Math.round(s.rs)) : null, 'Relative strength, 1 to 99', s.rs != null && s.rs >= 80 ? HOT : ''],
    ['ADR', s.adr != null ? `${s.adr.toFixed(1)}%` : null, 'How far it usually moves in a day'],
    ['STG', s.stage || null, 'Stage: 2 is an uptrend, 4 a downtrend'], ['FLOAT', s.float != null ? shares(s.float) : null, 'Shares available to trade'],
  ];
  return (
    <dl data-desk-stats className="mt-2 grid grid-cols-4 gap-x-3 gap-y-1.5 rounded-lg bg-[var(--raise)] px-3 py-2">
      {cells.filter(c => c[1] != null).map(([k, v, tip, cls]) => <div key={k} title={tip} className="min-w-0"><dt className="text-[11px] text-[var(--muted)]">{k}</dt><dd className={`text-[13px] tabular-nums ${cls || 'text-[var(--text)]'}`}>{v}</dd></div>)}
    </dl>
  );
}

type Actions = { onPick: (s: string) => void; onPlan: (i: DeskIdea) => void };

/** One line a name; a tap opens the case for and against. */
function Idea({ i, onPick, onPlan }: { i: DeskIdea } & Actions) {
  const [open, setOpen] = useState(false);
  return (
    <li data-idea={i.t}>
      <div className="flex items-center gap-3 px-4 text-[13px]">
        <button onClick={() => onPick(i.t)} title={`Open the ${i.t} chart`} className="w-14 shrink-0 py-2.5 text-left font-semibold text-[var(--text)] hover:text-[var(--accent)]">{i.t}</button>
        <button onClick={() => setOpen(o => !o)} aria-expanded={open} title={open ? 'Close' : 'The case for and against'} className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left">
          <span className={`w-14 shrink-0 text-right tabular-nums ${tone(i.chg)}`}>{i.chg != null ? pct(i.chg) : ''}</span>
          <span className="min-w-0 flex-1 truncate text-[var(--text)]">{i.why}</span>
          <span aria-hidden className="shrink-0 text-[var(--muted)]">{open ? '−' : '+'}</span>
        </button>
      </div>
      {open && <div className="px-4 pb-4">
      <p className="text-[12px] text-[var(--muted)]">{i.name}{i.price != null && <span className="tabular-nums text-[var(--text)]"> {money(i.price)}</span>}</p>
      <Stats s={i.stats} />
      <p className="mt-2 text-[14px] leading-[1.5] text-[var(--text)]">{i.why}{i.whyUrl && <> <a href={i.whyUrl} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">Read it</a></>}</p>
      <div className="mt-3 grid gap-3 grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))]">
        <Points title="Pros" items={i.pros} mark="+" color="text-[var(--up)]" />
        <Points title="Cons" items={i.cons.length ? i.cons : ['Nothing on the scans argues against it. Check the chart yourself.']} mark="−" color="text-[var(--down)]" />
      </div>
      {(i.breaks || i.overhead) && (
        <p className="mt-3 border-t border-[var(--line)] pt-2 text-[13px] leading-[1.5] text-[var(--muted)]">
          {i.breaks && <>The case is wrong under <b className="font-semibold text-[var(--text)]">{money(i.breaks.at)}</b>, {i.breaks.what}. </>}
          {i.overhead && <>Next test above is <b className="font-semibold text-[var(--text)]">{money(i.overhead.at)}</b>, {i.overhead.what}.</>}
        </p>
      )}
      <button onClick={() => onPlan(i)} className="mt-3 h-9 rounded-lg border border-[var(--line)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--raise)]">Plan this trade</button>
      </div>}
    </li>
  );
}

function Group({ title, note, ideas, onPick, onPlan }: { title: string; note: string; ideas: DeskIdea[] } & Actions) {
  return (
    <section className="mt-6">
      <h3 className="text-[15px] font-semibold text-[var(--text)]">{title}</h3>
      <p className="mb-3 text-[12px] text-[var(--muted)]">{note}</p>
      {ideas.length ? <ul className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--panel)]">{ideas.map(i => <Idea key={i.t} i={i} onPick={onPick} onPlan={onPlan} />)}</ul>
        : <p className="text-[13px] text-[var(--muted)]">Nothing passes the rules right now.</p>}
    </section>
  );
}

/* Sort columns (owner, 26 Dec 2026: "sortable, default by RVOL then $ VOL"). Hidden on the phone: price. */
const VCOLS: { k: VolKey; h: string; tip: string; cls?: string }[] = [
  { k: 't', h: 'Stock', tip: 'Ticker' }, { k: 'price', h: 'Price', tip: 'Last price', cls: 'hidden sm:table-cell' }, { k: 'pct', h: 'Chg', tip: 'Change today' },
  { k: 'vol', h: 'VOL', tip: 'Shares traded today' }, { k: 'dvol', h: '$VOL', tip: 'Dollars traded today, at the last price' },
  { k: 'rvol', h: 'RVOL', tip: 'Against usual for this time of day' }, { k: 'pctVol', h: '% VOL', tip: 'Today’s shares as a percent of a usual full day' },
];
/** Most shares traded today (owner, 26 Dec 2026: "show the highest volume, rvol, % vol"). */
function Volume({ v, onPick }: { v: NonNullable<Data['volume']>; onPick: (s: string) => void }) {
  const [sort, setSort] = useState<{ k: VolKey; up: boolean }>({ k: 'dvol', up: false });
  const at = new Date(v.at).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <section className="mt-6" data-desk-volume>
      <h3 className="text-[15px] font-semibold text-[var(--text)]">Highest volume</h3>
      <p className="mb-3 text-[12px] text-[var(--muted)]">The {v.rows.length} names with the most shares traded, {v.all ? 'whole market, $3 and up' : 'from your scans only until the next market open'}. As of {at} ET.</p>
      <div className="rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 sm:px-4">
        <table className="w-full text-[12px] tabular-nums sm:text-[13px]">
          <thead><tr className="text-[12px] text-[var(--muted)]">{VCOLS.map((c, i) => {
            const on = sort.k === c.k;
            return (
              <th key={c.k} aria-sort={on ? (sort.up ? 'ascending' : 'descending') : 'none'} className={`p-0 font-normal ${i ? 'text-right' : 'text-left'} ${c.cls ?? ''}`}>
                <button type="button" title={`${c.tip}. Click to sort.`} onClick={() => setSort({ k: c.k, up: on ? !sort.up : c.k === 't' })} className={`whitespace-nowrap py-2.5 hover:text-[var(--text)] ${on ? 'text-[var(--text)]' : ''}`}>{c.h}{on ? (sort.up ? ' ↑' : ' ↓') : ''}</button>
              </th>);
          })}</tr></thead>
          <tbody>{sortVolume(v.rows, sort.k, sort.up).map(r => (
            <tr key={r.t} className="border-t border-[var(--line)] text-[var(--text)]">
              <td className="py-2"><button onClick={() => onPick(r.t)} title={`Open the ${r.t} chart`} className="font-semibold hover:text-[var(--accent)]">{r.t}</button></td>
              <td className="hidden text-right sm:table-cell">{money(r.price)}</td><td className={`text-right ${tone(r.pct)}`}>{pct(r.pct)}</td><td className="text-right">{shares(r.vol)}</td><td className="text-right">{dollars(r.vol * r.price)}</td>
              <td className={`text-right ${r.rvol != null && r.rvol >= 2 ? HOT : ''}`}>{r.rvol != null ? `${r.rvol.toFixed(1)}x` : '—'}</td><td className="text-right">{r.pctVol != null ? `${r.pctVol.toLocaleString('en-US')}%` : '—'}</td>
            </tr>))}</tbody>
        </table>
      </div>
    </section>
  );
}

/** How the Desk's own picks did (lib/deskLog): one line at the foot of the Desk (owner, 2 Jan 2027); a tap opens the last scored day
 *  and every pick so far. */
function Score({ r }: { r: Recap | null }) {
  const [open, setOpen] = useState(false);
  const sum = r?.totals.map(t => `${KIND_NAME[t.k]} ${t.n ? `${t.up} of ${t.n} up` : t.open ? `${t.open} running` : 'none yet'}`).join(' · ');
  const day = r && new Date(`${r.on}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return (
    <section className="mt-6 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4" data-desk-score>
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full flex-wrap items-baseline gap-x-3 gap-y-1 text-left">
        <h3 className="text-[15px] font-semibold text-[var(--text)]">Desk picks so far</h3>
        <span className="order-last w-full text-[13px] tabular-nums text-[var(--muted)] md:order-none md:w-auto">{sum || 'None scored yet'}</span>
        <span className="ml-auto text-[13px] text-[var(--accent)]">{open ? 'Hide' : 'Show results'}</span>
      </button>
      {open && <>
      <p className="mb-3 mt-3 text-[12px] text-[var(--muted)]">Every pick is saved at a set time and scored once it finishes: day trades at the close, swings after 10 trading days. Before costs, with no stops.</p>
      {!r ? <p className="text-[13px] text-[var(--muted)]">No picks scored yet. The first results come after the close on the next trading day.</p> : <div>
        <h4 className="text-[13px] font-semibold text-[var(--text)]">{day}</h4>
        {r.rows.length ? <ul className="mt-1 text-[13px] tabular-nums">{r.rows.map(x => (
          <li key={x.k + x.t} className="flex items-baseline gap-3 border-t border-[var(--line)] py-1.5 first:border-t-0"><b className="w-14 shrink-0 font-semibold text-[var(--text)]">{x.t}</b><span className="min-w-0 flex-1 text-[var(--muted)]">{KIND_NAME[x.k]}</span><span className={tone(x.r)}>{pct(x.r)}</span></li>))}</ul>
          : <p className="mt-1 text-[13px] text-[var(--muted)]">Nothing finished that day.</p>}
        <h4 className="mt-4 text-[13px] font-semibold text-[var(--text)]">So far</h4>
        <ul className="mt-1 text-[13px] leading-[1.5] tabular-nums text-[var(--text)]">{r.totals.map(t => (
          <li key={t.k} className="border-t border-[var(--line)] py-1.5 first:border-t-0"><b className="font-semibold">{KIND_NAME[t.k]}</b> {t.n ? <>{t.n} finished, {Math.round((100 * t.up) / t.n)}% up, average <span className={tone(t.avg)}>{t.avg >= 0 ? '+' : ''}{t.avg.toFixed(2)}%</span>.</> : 'none finished yet.'}{t.open > 0 && ` ${t.open} still running.`} <span className="text-[var(--muted)]">{verdictOf(t)}.</span></li>))}</ul>
      </div>}
      </>}
    </section>
  );
}
/** The day's one big story and who is trading on it (lib/topCatalyst). Dated, so an old one is plain to see. */
function Catalyst({ c, onPick }: { c: NonNullable<Data['catalyst']>; onPick: (s: string) => void }) {
  const day = (ms: number) => new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'short', day: 'numeric' });
  const ran = Date.parse(c.runAt), [today] = useState(() => day(Date.now())), at = new Date(ran).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' });
  const names = (title: string, xs: typeof c.big) => xs.length > 0 && <p className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px] tabular-nums"><span className="text-[var(--muted)]">{title}</span>
    {xs.map(n => <button key={n.t} onClick={() => onPick(n.t)} title={`Open the ${n.t} chart`} className="py-0.5 font-semibold text-[var(--text)] hover:text-[var(--accent)]">{n.t} <span className={`font-normal ${tone(n.chg)}`}>{n.chg != null ? pct(n.chg) : ''}</span></button>)}</p>;
  return (
    <section className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4" data-catalyst>
      <h3 className="text-[15px] font-semibold text-[var(--text)]">Top catalyst <span className={`text-[12px] font-normal ${day(ran) === today ? 'text-[var(--muted)]' : 'text-[var(--warn)]'}`}>{day(ran) === today ? `As of ${at} ET` : `From ${day(ran)}, not today`}</span></h3>
      <p className="mt-1 text-[14px] leading-[1.5] text-[var(--text)]">{c.text}{c.url && <> <a href={c.url} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">Read it</a></>}</p>
      {names('On this story', c.big)}{names('Very small companies', c.small)}
      <p className="mt-2 text-[12px] text-[var(--muted)]">Moves as of that read. It explains what is moving and is not a reason to buy.</p>
    </section>
  );
}
const clock12 = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

/** `planFor`: PLAT on a chart opened this page on its ticker. */
/** `current`: the charted ticker; given on the desktop, where the Market feed shows too. */
export default function DeskPage({ current, onPick, fixture = false, planFor = null }: { current?: string; onPick: (s: string) => void; fixture?: boolean; planFor?: PlanSeed | null }) {
  const feed = useDesk(), [demo] = useState<Data | null>(() => (fixture ? sampleLive() : null)), alertsOn = useDeskAlertsOn();
  const d = fixture ? demo : feed.data, failed = !fixture && feed.failed;
  const [seed, setSeed] = useState<PlanSeed | null>(planFor), [asked, setAsked] = useState(planFor);
  if (planFor !== asked) { setAsked(planFor); if (planFor) setSeed(planFor); }
  const plan = (i: DeskIdea) => setSeed({ s: i.t, n: Date.now() });
  /* TapeDeck keeps the list current all day (lib/chart/deskFeed); opened before the first one is in, ask at once. */
  useDeskFeed(!fixture);
  useEffect(() => { if (!fixture && !feed.data && !feed.failed) void loadDesk(); }, [fixture, feed.data, feed.failed]);

  const shown = d?.phase === 'pre' ? d.preAt : d?.asOf, when = shown ? new Date(shown).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
  return (
    <div className="mx-auto max-w-[1100px] pb-8">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <h2 className="text-[18px] font-semibold text-[var(--text)]">Trading Desk</h2>
        {when && <span className="text-[12px] text-[var(--muted)]">{d?.phase === 'pre' ? 'Premarket, ' : 'Scans from '}{when} ET</span>}
        {failed && <span className="text-[12px] text-[var(--warn)]">Last refresh failed</span>}
        <button onClick={() => setDeskAlerts(!alertsOn)} aria-pressed={alertsOn} title="Pop-ups when a pick breaks out, fails, or gets news, and when a reversal mark prints on an open chart" className="ml-auto h-9 rounded-lg border border-[var(--line)] px-3 text-[13px] text-[var(--text)] hover:bg-[var(--raise)]">Alerts {alertsOn ? 'on' : 'off'}</button>
      </header>
      {!d ? <p className="p-8 text-center text-[13px] text-[var(--muted)]">{failed ? 'The desk could not load. Open the tab again to retry.' : 'Loading the desk…'}</p> : <>
      <section className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4">
        <p className="text-[14px] leading-[1.5] text-[var(--text)]"><b className={`font-semibold ${STANCE[d.market.stance]}`}>{d.market.stance}.</b> {d.market.line}</p>
        {d.market.facts.length > 0 && <p className="mt-1 text-[13px] text-[var(--muted)]">{d.market.facts.join('. ')}.</p>}
        {d.events?.length > 0 && <p className="mt-1 text-[13px] text-[var(--text)]">Still to come today: {d.events.map(e => `${e.name} at ${clock12(e.at)} ET`).join('; ')}.</p>}
      </section>
      {d.catalyst && <Catalyst c={d.catalyst} onPick={onPick} />}
      <Recommendations desk={d} fixture={fixture} onPick={onPick} />
      <Gappers g={d.gappers} onPick={onPick} />
      </>}
      {current != null && <MarketFeed current={current} onPick={onPick} fixture={fixture} />}
      <SoxBox fixture={fixture} onPick={onPick} />
      <PlanTrade seed={seed} fixture={fixture} onPick={onPick} />
      <TopD fixture={fixture} onPick={onPick} />
      {d && <>
      {d.preError && <p role="alert" className="mt-6 text-[13px] text-[var(--warn)]">The premarket list could not load. It tries again every 5 minutes.</p>}
      <Group title={d.phase === 'pre' ? 'Premarket movers' : 'Moving today, and why'} note={d.phase === 'pre' ? 'Up 4% or more before the open on news that explains it, with real volume. The regular-hours list takes over at 9:40 ET.' : 'In play today: news that explains the move, at least 2x usual volume, up 3% or more. Buying these at 11:00 lost money on past data, so use it to see what is moving, not as a buy list.'} ideas={d.day} onPick={onPick} onPlan={plan} />
      <Group title="Swing trades" note="Liquid market leaders near their 21-day average, for a few days to a few weeks." ideas={d.swing} onPick={onPick} onPlan={plan} />
      {d.pass.length > 0 && (
        <section className="mt-6">
          <h3 className="mb-2 text-[15px] font-semibold text-[var(--text)]">Passing on</h3>
          <ul className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--panel)]">
            {d.pass.map(p => (
              <li key={p.t} className="flex items-baseline gap-3 px-4 py-2 text-[13px]">
                <button onClick={() => onPick(p.t)} className="w-14 shrink-0 text-left font-semibold text-[var(--text)] hover:text-[var(--accent)]">{p.t}</button>
                <span className={`w-14 shrink-0 text-right tabular-nums ${tone(p.chg)}`}>{p.chg != null ? pct(p.chg) : ''}</span>
                <span className="min-w-0 text-[var(--muted)]">{p.reason}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {d.volume && d.volume.rows.length > 0 && <Volume v={d.volume} onPick={onPick} />}
      <Score r={d.recap} />
      <PlatRecord fixture={fixture} />
      <PlatRecord fixture={fixture} baxtor />
      <p className="mt-6 text-[12px] leading-[1.5] text-[var(--muted)]">
        Picked from {d.looked} names on your scans and Liquid Leaders. On past data the movers lost money when bought and held to the close, the swing picks were close to a coin flip, and the premarket rules are untested. Treat it as a researched watchlist.
        {d.earningsChecked === false && ' Earnings dates could not be checked this time.'}
      </p>
      </>}
    </div>
  );
}
