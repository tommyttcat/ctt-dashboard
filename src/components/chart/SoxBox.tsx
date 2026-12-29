'use client';
/* components/chart/SoxBox.tsx — SOXL and SOXS at the top of the Trading Desk (owner, 29 Dec 2026).
 *
 * Cost, only while the Desk is on screen: each minute one 5-minute bars call per ticker (Webull) and one shared live-quotes call for the
 * chip names; daily bars once; who is in control from the feed the charts already share. No KV. Hidden tabs ask nothing. */
import React, { useEffect, useMemo, useState } from 'react';
import { soxRead, unpackBars, type SoxRead } from '@/lib/chart/soxRead';
import { subscribeControl, controlPrice } from '@/lib/chart/controlFeed';
import { priceRead, type Side } from '@/lib/chart/control';
import { fixtureDaily, fixtureIntraday } from '@/lib/chart/fixture';
import type { Bar } from '@/lib/chart/indicators';
import { reportCrash } from '@/lib/chart/crashReport';
import { poll, pollMs } from '@/lib/poll';

const PAIR = ['SOXL', 'SOXS'] as const, CHIPS = ['SOXX', 'NVDA', 'AVGO', 'AMD', 'MU', 'TSM'];
const money = (n: number) => `$${n.toFixed(2)}`, pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`, tone = (n: number | null) => (n == null ? 'text-[var(--muted)]' : n >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]');
const WORD: Record<Side, [string, string]> = { buyers: ['Buyers in control', 'text-[var(--up)]'], sellers: ['Sellers in control', 'text-[var(--down)]'], even: ['Neither side in control', 'text-[var(--muted)]'] };

function useBars(s: string, fixture: boolean) {
  const [five, setFive] = useState<Bar[] | null>(() => (fixture ? fixtureIntraday(s, 5) : null)), [daily, setDaily] = useState<Bar[] | null>(() => (fixture ? fixtureDaily(s) : null)), [failed, setFailed] = useState(false);
  useEffect(() => {
    if (fixture) return;
    let on = true;
    const get = (tf: string) => fetch(`/api/admin/chart/bars?s=${s}&tf=${tf}`).then(r => (r.ok ? r.json() : null)).then(j => { const b = unpackBars(j?.bars); return b.length ? b : null; }).catch(() => null);
    let have = false;
    const load = () => {
      void get('5m').then(b => { if (!on) return; setFailed(!b); if (b) { setFive(b); controlPrice(s, priceRead(b, 5)); } });
      if (!have) void get('D').then(b => { if (on && b) { have = true; setDaily(b); } });
    };
    load();
    const stop = poll(load, pollMs.marketHours(60_000, 900_000));
    return () => { on = false; stop(); };
  }, [s, fixture]);
  return { read: useMemo(() => (five && daily ? soxRead(s, five, daily) : null), [s, five, daily]), failed: failed && !five };
}

function One({ s, fixture, onPick }: { s: string; fixture: boolean; onPick: (s: string) => void }) {
  const { read: r, failed } = useBars(s, fixture), [side, setSide] = useState<Side | null>(fixture ? 'sellers' : null);
  useEffect(() => { if (!fixture) return subscribeControl(s, c => setSide(c.today && !c.stale ? c.verdict?.side ?? null : null)); }, [s, fixture]);
  return (
    <div className="min-w-0" data-sox={s}>
      <div className="flex items-baseline gap-x-2">
        <button onClick={() => onPick(s)} title={`Open the ${s} chart`} className="text-[17px] font-semibold text-[var(--text)] hover:text-[var(--accent)]">{s}</button>
        {r && <span className="ml-auto text-[14px] tabular-nums text-[var(--text)]">{money(r.price)}</span>}
        {r?.chg != null && <span className={`text-[14px] tabular-nums ${tone(r.chg)}`}>{pct(r.chg)}</span>}
      </div>
      {!r ? <p className="mt-1 text-[13px] text-[var(--muted)]">{failed ? 'Prices could not load. Trying again every minute.' : 'Loading…'}</p> : <Body r={r} side={side} />}
    </div>
  );
}
function Body({ r, side }: { r: SoxRead; side: Side | null }) {
  const used = r.range ? Math.round((r.range.used / r.range.likely) * 100) : null;
  return (
    <div className="mt-1 space-y-1.5 text-[13px] leading-[1.5] tabular-nums text-[var(--text)]">
      {r.live && <p>{side && <span className={`font-semibold ${WORD[side][1]}`}>{WORD[side][0]}. </span>}{r.vwap != null && <>{r.price >= r.vwap ? 'Above' : 'Below'} VWAP ({money(r.vwap)}).</>}</p>}
      {r.range && used != null ? <div>
        <p>Likely range today {r.range.likely.toFixed(1)}%, {used >= 100 ? 'all of it used' : `${used}% used`}.</p>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--raise)]" role="img" aria-label={`${used}% of the likely range used`}><div className="h-full rounded-full" style={{ width: `${Math.min(100, used)}%`, background: used >= 100 ? 'var(--warn)' : 'var(--accent)' }} /></div>
      </div> : <p className="text-[var(--muted)]">The likely range shows from 10:00 ET.</p>}
      <p className="text-[var(--muted)]">
        {r.above && <>Next above <b className="font-semibold text-[var(--text)]">{money(r.above.at)}</b>, {r.above.name}. </>}
        {r.below && <>Next below <b className="font-semibold text-[var(--text)]">{money(r.below.at)}</b>, {r.below.name}.</>}
      </p>
    </div>
  );
}

/** A fault in this box hides the box, never TapeDeck (29 Dec 2026: one bad read reloaded the whole page). */
class Guard extends React.Component<{ children: React.ReactNode }, { bad: boolean }> {
  state = { bad: false };
  static getDerivedStateFromError() { return { bad: true }; }
  componentDidCatch(e: Error) { reportCrash('error', `SoxBox: ${e.message}`, e.stack ?? ''); }
  render() { return this.state.bad ? <p className="mt-3 text-[13px] text-[var(--muted)]">The SOXL / SOXS box could not load. The rest of the Desk is fine.</p> : this.props.children; }
}
export default function SoxBox(p: { fixture: boolean; onPick: (s: string) => void }) { return <Guard><Box {...p} /></Guard>; }

function Box({ fixture, onPick }: { fixture: boolean; onPick: (s: string) => void }) {
  const [chips, setChips] = useState<{ s: string; pct: number }[]>(() => (fixture ? CHIPS.map((s, i) => ({ s, pct: 1.4 - i * 0.6 })) : []));
  useEffect(() => {
    if (fixture) return;
    let on = true;
    const load = () => fetch(`/api/live-quotes?s=${CHIPS.join(',')}`).then(r => (r.ok ? r.json() : null)).then(j => { if (on && j?.quotes) setChips(CHIPS.filter(s => Number.isFinite(j.quotes[s]?.pct)).map(s => ({ s, pct: j.quotes[s].pct as number }))); }).catch(() => {});
    void load();
    const stop = poll(() => void load(), pollMs.marketHours(60_000, 900_000));
    return () => { on = false; stop(); };
  }, [fixture]);
  return (
    <section className="mt-3 rounded-xl border border-[var(--line)] bg-[var(--panel)] p-4" data-sox-box>
      <div className="grid gap-x-8 gap-y-4 grid-cols-[repeat(auto-fit,minmax(min(100%,300px),1fr))]">{PAIR.map(s => <One key={s} s={s} fixture={fixture} onPick={onPick} />)}</div>
      {chips.length > 0 && <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--line)] pt-2 text-[13px] tabular-nums text-[var(--muted)]"><span>Chips</span>{chips.map(c => <button key={c.s} onClick={() => onPick(c.s)} className="hover:text-[var(--accent)]">{c.s} <span className={tone(c.pct)}>{pct(c.pct)}</span></button>)}</p>}
    </section>
  );
}
