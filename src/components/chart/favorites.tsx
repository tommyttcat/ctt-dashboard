'use client';

/* components/chart/favorites.tsx — Favorites and the coloured lists, shared by the big chart and the phone.
 * Kept in KV (api/admin/chart/favorites) so every device sees the same lists; sample mode keeps them local. */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FLAGS, FLAG_COLORS, flagName, withFlag, type Flag, type Flags } from '@/lib/chart/flags';
import { setTurnFavs } from '@/lib/chart/turnWatch';

const URL = '/api/admin/chart/favorites';
export type FavSection = { name: string; tickers: string[] };

/** `onError` is told when a change could not be saved. */
export function useFavorites(ready: boolean, fixture: boolean, onError: (msg: string) => void) {
  const [favorites, setFavorites] = useState<string[]>([]);
  const [flags, setFlags] = useState<Flags>({});
  const [sections, setSecs] = useState<FavSection[]>([]);   // Favorites' named sections (owner, 15 Dec 2026)
  const [order, setOrd] = useState<string[]>([]);   // the stocks' dragged order, [] = never dragged
  const [looseAfter, setLoose] = useState<string | null>(null);   // the section the no-section stocks sit under; null = on top
  const loose = useRef<string | null>(null);
  const fav = useRef<string[]>([]), flg = useRef<Flags>({}), secs = useRef<FavSection[]>([]), ord = useRef<string[]>([]), loaded = useRef(false);
  const err = useRef(onError);
  useEffect(() => { err.current = onError; });
  useEffect(() => { setTurnFavs(favorites); }, [favorites]);   // reversal alerts cover Favorites too (useDeskAlerts)
  const show = useCallback((f: string[], g: Flags) => { fav.current = f; flg.current = g; setFavorites(f); setFlags(g); }, []);
  useEffect(() => {
    if (!ready) return;
    loaded.current = fixture;
    if (fixture) { show(['NVDA', 'AAPL', 'TSLA'], { NVDA: 'red', MU: 'blue' }); secs.current = [{ name: 'Chips', tickers: ['NVDA'] }]; setSecs(secs.current); return; }
    let on = true;
    fetch(URL, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null))
      .then(j => { if (on && Array.isArray(j?.tickers)) { loaded.current = true; show(j.tickers, j.flags ?? {}); secs.current = Array.isArray(j.sections) ? j.sections : []; setSecs(secs.current); ord.current = Array.isArray(j.order) ? j.order : []; setOrd(ord.current); loose.current = typeof j.looseAfter === 'string' ? j.looseAfter : null; setLoose(loose.current); } }).catch(() => {});
    return () => { on = false; };
  }, [ready, fixture, show]);

  // Nothing is saved until the lists have loaded: a change made before that would replace the stored list with one stock.
  const put = useCallback((body: object, back: () => void) => {
    if (fixture) return;
    const failed = () => { back(); err.current('Could not save. Try again.'); };
    fetch(URL, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(r => { if (!r.ok) failed(); }).catch(failed);
  }, [fixture]);
  const toggleFav = useCallback((t: string) => {
    if (!loaded.current) { err.current('Favorites are still loading'); return; }
    const had = fav.current.includes(t), next = had ? fav.current.filter(x => x !== t) : [...fav.current, t];
    show(next, flg.current);
    put({ tickers: next }, () => show(had ? [...fav.current, t] : fav.current.filter(x => x !== t), flg.current));
  }, [put, show]);
  /** Tapping the colour a stock already has takes it off. */
  const setFlag = useCallback((t: string, f: Flag) => {
    if (!loaded.current) { err.current('Favorites are still loading'); return; }
    const old = flg.current[t] ?? null, color = old === f ? null : f;
    show(fav.current, withFlag(flg.current, t, color));
    put({ flag: { t, color } }, () => show(fav.current, withFlag(flg.current, t, old)));
  }, [put, show]);
  /** The whole section list, in order; stocks on neither Favorites nor a colour list are dropped from it. Sample mode keeps it on screen only. */
  /** `nextLoose`: undefined keeps where the no-section stocks sit, null puts them on top, a name under that section. */
  const saveSections = useCallback((next: FavSection[], nextOrder?: string[], nextLoose?: string | null) => {
    if (!loaded.current) { err.current('Favorites are still loading'); return; }
    const keep = (t: string) => fav.current.includes(t) || !!flg.current[t];
    const oldLoose = loose.current;
    if (nextLoose !== undefined) { loose.current = nextLoose; setLoose(nextLoose); }
    const old = secs.current, oldOrd = ord.current, clean = next.map(x => ({ name: x.name, tickers: x.tickers.filter(keep) }));
    secs.current = clean; setSecs(clean);
    if (nextOrder) { ord.current = nextOrder.filter(keep); setOrd(ord.current); }
    put({ sections: clean, ...(nextOrder ? { order: ord.current } : {}), ...(nextLoose !== undefined ? { looseAfter: nextLoose } : {}) },
      () => { secs.current = old; setSecs(old); ord.current = oldOrd; setOrd(oldOrd); loose.current = oldLoose; setLoose(oldLoose); });
  }, [put]);
  /** Baxtor changed the stored list: read it again. */
  const reload = useCallback(() => {
    if (fixture || !loaded.current) return;
    fetch(URL, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => { if (Array.isArray(j?.tickers)) show(j.tickers, flg.current); }).catch(() => undefined);
  }, [fixture, show]);
  return { favorites, flags, toggleFav, setFlag, sections, order, looseAfter, saveSections, reload };
}

export const FlagIcon = ({ f, size = 10 }: { f: Flag; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 10 10" fill={FLAG_COLORS[f]} aria-hidden="true" className="block shrink-0"><path d="M0 0h10L7 5l3 5H0z" /></svg>
);

/** The round buttons: ★ and the six colours. `on` = the ones lit. */
export function FlagRow({ on, onStar, onFlag, big = false, labels }: {
  on: (k: Flag | 'main') => boolean; onStar: () => void; onFlag: (f: Flag) => void; big?: boolean; labels: (k: Flag | 'main') => string;
}) {
  const cls = (lit: boolean) => `grid shrink-0 place-items-center rounded-full border transition-colors ${big ? 'h-10 w-10' : 'h-[26px] w-[26px]'} ${lit ? 'border-[var(--text)] bg-white/10' : 'border-[var(--line2)] hover:border-[var(--muted)]'}`;
  return (
    <div className={`flex items-center ${big ? 'justify-between gap-1' : 'gap-1.5'}`}>
      <button type="button" onClick={onStar} aria-pressed={on('main')} aria-label={labels('main')} title={labels('main')} className={`${cls(on('main'))} text-[var(--warn)] ${big ? 'text-[19px]' : 'text-[13px]'}`}>★</button>
      {FLAGS.map(f => <button type="button" key={f} onClick={() => onFlag(f)} aria-pressed={on(f)} aria-label={labels(f)} title={labels(f)} className={cls(on(f))}><FlagIcon f={f} size={big ? 17 : 11} /></button>)}
    </div>
  );
}

/** Which lists the charted stock is on: opened from the star on the phone, from the flag on the big chart. */
export function FlagMenu({ sym, favorites, flags, toggleFav, setFlag, onClose, big = false }: {
  sym: string; favorites: string[]; flags: Flags; toggleFav: (t: string) => void; setFlag: (t: string, f: Flag) => void; onClose: () => void; big?: boolean;
}) {
  return (
    <div className="rounded-xl border border-[var(--line2)] bg-[var(--panel)] p-2.5 shadow-2xl">
      <FlagRow big={big} on={k => (k === 'main' ? favorites.includes(sym) : flags[sym] === k)}
        onStar={() => { toggleFav(sym); onClose(); }} onFlag={f => { setFlag(sym, f); onClose(); }}
        labels={k => (k === 'main' ? `${favorites.includes(sym) ? 'Remove from' : 'Add to'} Favorites` : flags[sym] === k ? `Take off the ${flagName(k)} list` : `Put on the ${flagName(k)} list`)} />
    </div>
  );
}
