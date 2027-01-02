'use client';
/* components/chart/AlertToasts.tsx — the price alerts' on-screen side (lib/chart/alertWatch): the watcher hook and the pop-ups.
 * Used by the desktop chart (CttChart) and the phone app (PhoneApp). A pop-up stays until it is closed, like TradingView's.
 * AlertList: the same alerts as a list in the desktop's left column, under BDRD (owner, 29 Dec 2026: "move alerts here"). */

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AlertStore, PriceAlert } from '@/lib/chart/drawings';
import { hitsFor, offChart } from '@/lib/chart/alertWatch';
import { tapTicks, tickSession } from '@/lib/chart/liveTicks';
import { playAlert } from '@/lib/chart/fillSound';
import { poll } from '@/lib/poll';
import { clearListings, dropListing, getListings, getServerListings, subscribeListings } from '@/lib/chart/newListings';
import { ListingText } from './NewListings';
import { cardColor } from './Watchlists';

export interface AlertHit { id: string; s: string; price: number; dir: PriceAlert['dir']; at: number; when: number; note?: string; from?: string }   // note: a Trading Desk event (useDeskAlerts), in place of the price line

/** `ready`: the page knows whether it is in sample mode; nothing is fetched before that. */
export function useAlertFiring(alerts: AlertStore, setAlerts: (f: (a: AlertStore) => AlertStore) => void, fixture: boolean, ready = true, keep = 6) {
  const [hits, setHits] = useState<AlertHit[]>([]);
  const live = useRef(alerts.alerts);
  useEffect(() => { live.current = alerts.alerts; }, [alerts.alerts]);
  const fired = useRef(new Set<string>());
  const seen = useRef(new Map<string, number>());

  const check = useCallback((sym: string, p: number) => {
    for (const a of hitsFor(live.current, sym, p, fired.current)) {
      fired.current.add(a.id);
      setHits(h => [{ id: a.id, s: a.s, price: a.price, dir: a.dir, at: p, when: Date.now() }, ...h].slice(0, keep));
      playAlert(a.id);
      if (fixture) { setAlerts(st => ({ alerts: st.alerts.filter(x => x.id !== a.id), fired: [{ ...a, firedAt: new Date().toISOString(), at: p }, ...st.fired].slice(0, 20) })); continue; }
      fetch('/api/admin/chart/alerts', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: a.id, fire: true, at: p }) })
        .then(r => (r.ok ? r.json() : null)).then(j => { if (j?.alerts) setAlerts(() => ({ alerts: j.alerts, fired: j.fired ?? [] })); }).catch(() => {});
    }
  }, [fixture, setAlerts, keep]);

  // Every price the chart panes already get.
  useEffect(() => tapTicks((s, t) => { seen.current.set(s, Date.now()); check(s, t.p); }), [check]);

  // Alert tickers no pane is showing: one call every 2 s for just those.
  const key = [...new Set(alerts.alerts.map(a => a.s))].sort().join(',');
  useEffect(() => {
    if (fixture || !ready || !key) return;
    let on = true, busy = false;
    const load = () => {
      if (busy || !tickSession()) return;
      const syms = offChart(live.current, seen.current, Date.now());
      if (!syms.length) return;
      busy = true;
      fetch(`/api/admin/chart/list-quotes?s=${syms.join(',')}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => {
        if (!on || !j?.quotes) return;
        for (const [s, q] of Object.entries(j.quotes as Record<string, { p: number }>)) check(s, q.p);
      }).catch(() => {}).finally(() => { busy = false; });
    };
    load();
    const stop = poll(load, () => (tickSession() ? 2_000 : 60_000));
    return () => { on = false; stop(); };
  }, [key, fixture, ready, check]);

  // An alert set or moved on another screen (the phone, another tab): re-read when this tab comes back into sight.
  useEffect(() => {
    if (fixture || !ready) return;
    let last = Date.now();
    const back = () => {
      if (document.hidden || Date.now() - last < 30_000) return;
      last = Date.now();
      fetch('/api/admin/chart/alerts', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => { if (j?.alerts) setAlerts(() => j); }).catch(() => {});
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('focus', back); };
  }, [fixture, ready, setAlerts]);

  // Sample mode (?fixture=1) has no live prices: a test can push one.
  useEffect(() => {
    if (!fixture) return;
    (window as unknown as { __cttAlertTick?: (s: string, p: number) => void }).__cttAlertTick = check;
    return () => { delete (window as unknown as { __cttAlertTick?: unknown }).__cttAlertTick; };
  }, [fixture, check]);

  const dismiss = useCallback((id: string) => setHits(h => h.filter(x => x.id !== id)), []);
  return { hits, dismiss };
}

const fmt = (n: number) => (n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n.toFixed(n < 1 ? 4 : 2));
const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** One alert's words, shared by the pop-ups and the left column's list. */
function HitText({ h, at = 'Now' }: { h: AlertHit; at?: string }) {
  return (
    <>
      <div className="flex items-baseline gap-2 text-[13px]">
        <span className="font-semibold">{h.s}</span>
        {!h.note && <span className="tabular-nums" style={{ color: 'var(--warn)' }}>{h.dir === 'above' ? '↑ up to' : '↓ down to'} {fmt(h.price)}</span>}
        {h.note && <span className="text-[12px] text-[var(--muted)]">{h.from ?? 'Trading Desk'}</span>}
      </div>
      {h.note && <div className="mt-0.5 text-[13px] leading-[1.45] text-[var(--text)]">{h.note}</div>}
      <div className="mt-0.5 text-[12px] tabular-nums text-[var(--muted)]">{h.at > 0 && <>{at} {fmt(h.at)} · </>} {clock(h.when)} ET</div>
    </>
  );
}
const edge = (h: AlertHit) => ({ borderLeft: `3px solid var(${!h.note ? '--warn' : h.dir === 'above' ? '--up' : '--down'})` });

export function AlertToasts({ hits, dismiss, onPick, phone = false, className = '' }: { hits: AlertHit[]; dismiss: (id: string) => void; onPick: (s: string) => void; phone?: boolean; className?: string }) {
  if (!hits.length) return null;
  return (
    <div role="alert" aria-live="assertive"
      className={`fixed z-[9998] flex flex-col gap-2 ${phone ? 'inset-x-3 top-[calc(env(safe-area-inset-top)+8px)]' : 'bottom-4 right-4 w-[300px]'} ${className}`}>
      {hits.map(h => (
        <div key={h.id} className="flex items-start gap-3 rounded-xl border border-[var(--line2)] bg-[var(--panel)] p-3 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)]" style={edge(h)}>
          <button onClick={() => { onPick(h.s); dismiss(h.id); }} className="min-w-0 flex-1 text-left"><HitText h={h} /></button>
          <button onClick={() => dismiss(h.id)} aria-label={`Close the ${h.s} alert`} className={`${phone ? 'h-11 w-11 -m-2' : 'h-6 w-6'} shrink-0 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]`}>×</button>
        </div>
      ))}
    </div>
  );
}

/** The left column's list, newest first: price and Trading Desk alerts, and names that joined a card (owner, 2 Jan 2027: "combine
 *  alerts"; lib/chart/newListings). A click charts the ticker and keeps the line; × or Clear removes it. */
export function AlertList({ hits, dismiss, onPick }: { hits: AlertHit[]; dismiss: (id: string) => void; onPick: (s: string) => void }) {
  const { log } = useSyncExternalStore(subscribeListings, getListings, getServerListings);
  const top = useRef<HTMLElement>(null), newest = hits[0]?.id;
  // A new alert below the column's fold scrolls into sight; one already in sight moves nothing. Names joining a card never scroll.
  useEffect(() => { if (newest) top.current?.scrollIntoView({ block: 'nearest' }); }, [newest]);
  const rows = [...hits.map(h => ({ when: h.when, h, a: null })), ...log.map(a => ({ when: a.at, h: null, a }))].sort((x, y) => y.when - x.when);
  return (
    <section data-alert-list className="px-4 py-2.5 border-b border-[var(--line)]">
      <div className="flex items-baseline">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">Alerts</h3>
        {rows.length > 0 && <button onClick={() => { hits.forEach(h => dismiss(h.id)); clearListings(); }} className="ml-auto text-[10px] text-[var(--muted)] hover:text-[var(--text)]">Clear</button>}
      </div>
      {!rows.length && <p className="mt-1 text-[12px] text-[var(--muted)]">None yet.</p>}
      <div role="log" aria-live="polite">
        {rows.map(({ h, a }) => h ? (
          <article key={h.id} ref={h.id === newest ? top : undefined} className="mt-2 flex items-start gap-2 pl-2.5" style={edge(h)}>
            <button onClick={() => onPick(h.s)} title={`Chart ${h.s}`} className="min-w-0 flex-1 text-left"><HitText h={h} at="At" /></button>
            <button onClick={() => dismiss(h.id)} aria-label={`Remove the ${h.s} alert`} className="h-6 w-6 shrink-0 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]">×</button>
          </article>
        ) : (
          <article key={a.id} data-listing className="mt-2 flex items-start gap-2 pl-2.5" style={{ borderLeft: `3px solid ${cardColor(a.label)}` }}>
            <ListingText a={a} onPick={onPick} />
            <button onClick={() => dropListing(a.id)} aria-label={`Remove ${a.label}`} className="h-6 w-6 shrink-0 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]">×</button>
          </article>
        ))}
      </div>
    </section>
  );
}
