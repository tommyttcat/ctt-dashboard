'use client';

/* components/phone/PhoneApp.tsx — TapeDeck on the phone, the app at /tapedeck/phone (owner, 2 Dec 2026: "something I can look at when I'm on my
 * phone… only need to see one chart at a time"). Five screens built from the big chart's own parts:
 *   Market  QQQ / SPY dots, Market, Sectors, Favorites       Movers  Top Catalysts, Top Movers, $Vol Summary
 *   Chart   one chart (VPCI Day Trader Mobile), Favorites (folded), scans, RS, stage, newest headline, Buy / Sell (no RMVE or Smart STP: owner)
 *   Trades  account, positions, ticket, orders (everything asks first: ./confirm)
 *   Alerts  Sum Alerts, Econ Events, Earnings, Large Orders, price alerts
 * Every screen stays mounted, so going back keeps its place and the chart is ready. Order lines can't be dragged here.
 * Cost: one chart's polling, and the dashboard cards without the twelve scan tables. Nothing new is fetched. */

import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTheme } from '@/components/ThemeProvider';
import ChartPane, { PALETTE, createPaneBus, fmt, tfOf, type PaneInfo, type Tf, type Toggles } from '@/components/chart/ChartPane';
import Watchlists, { CardsHarvester } from '@/components/chart/Watchlists';
import TradePanel from '@/components/chart/TradePanel';
import { ListingsBody } from '@/components/chart/NewListings';
import EconBody from '@/components/chart/EconPane';
import EarningsBody from '@/components/chart/EarningsPane';
import LargeOrdersBody from '@/components/chart/LargeOrdersPane';
import { sampleListings, watchListings } from '@/lib/chart/newListings';
import { subscribeBroker, type BusPos } from '@/lib/chart/brokerBus';
import { stageHex } from '@/lib/indicators/stage';
import { VPCI_TONE_COLOR } from '@/lib/chart/vpci';
import type { AlertStore } from '@/lib/chart/drawings';
import type { StreetItem } from '@/lib/news/street';
import { ConfirmHost, ask } from './confirm';

type Tab = 'market' | 'movers' | 'chart' | 'trades' | 'alerts';
const TABS: [Tab, string, React.ReactNode][] = [
  ['market', 'Market', <path key="a" d="M3 12h4l3-8 4 16 3-8h4" />],
  ['movers', 'Movers', <path key="b" d="M4 17l6-6 4 4 6-8M15 7h5v5" />],
  ['chart', 'Chart', <path key="c" d="M7 4v3m0 8v5M5 7h4v8H5zM17 3v4m0 6v6M15 7h4v6h-4z" />],
  ['trades', 'Trades', <path key="d" d="M4 8h16v11H4zM9 8V5h6v3M4 13h16" />],
  ['alerts', 'Alerts', <path key="e" d="M6 16V11a6 6 0 0112 0v5l2 2H4zM10 20h4" />],
];
const TFS: Tf[] = ['3m', '5m', '15m', '45m', '65m', 'D'];
/* VPCI's Day Trader Mobile profile (CTT_VPCI_V12.3.pine): the same signals as Day Trader, these readings only. */
const VPCI_KEYS = ['CHG%', 'VTR', 'RVOL', '$VOL', 'CNF', 'MST', 'RHY'];
const TOGGLES: Toggles = { clouds: true, or: true, rmve: false, rmv: false, brief: false, vol: true, bdrd: true, vpci: true };
const NONE: string[] = [];
const noop = () => {};
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const read = (k: string, d: string) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage off */ } };
const ALERT_TABS = [['sum', 'Sum'], ['econ', 'Econ'], ['earnings', 'Earnings'], ['orders', 'Orders'], ['price', 'Price']] as const;

const subLand = (f: () => void) => { const m = window.matchMedia('(orientation: landscape) and (max-height: 520px)'); m.addEventListener('change', f); return () => m.removeEventListener('change', f); };
const getLand = () => window.matchMedia('(orientation: landscape) and (max-height: 520px)').matches;

export default function PhoneApp() {
  const { theme } = useTheme();
  const pal = PALETTE[theme === 'light' ? 'light' : 'dark'];
  const [ready, setReady] = useState(false);
  const [fixture, setFixture] = useState(false);
  const [tab, setTabRaw] = useState<Tab>('market');
  const [sym, setSymRaw] = useState('SPY');
  const [tf, setTfRaw] = useState<Tf>('5m');
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    setFixture(process.env.NODE_ENV === 'development' && q.get('fixture') === '1');
    const t = read('ctt_phone_tab', 'market') as Tab, s = (q.get('s') || read('ctt_phone_sym', 'SPY')).toUpperCase(), f = tfOf(read('ctt_phone_tf', '5m'));
    if (TABS.some(x => x[0] === t)) setTabRaw(t);
    if (SYM.test(s)) setSymRaw(s);
    if (f) setTfRaw(f);
    setReady(true);
  }, []);
  const setTab = useCallback((t: Tab) => { setTabRaw(t); save('ctt_phone_tab', t); }, []);
  const setTf = useCallback((t: Tf) => { setTfRaw(t); save('ctt_phone_tf', t); }, []);
  const go = useCallback((s: string) => {
    const v = s.trim().toUpperCase();
    if (!SYM.test(v)) return;
    setSymRaw(v); save('ctt_phone_sym', v); setTab('chart');
  }, [setTab]);
  const land = useSyncExternalStore(subLand, getLand, () => false);
  const full = land && tab === 'chart';   // phone on its side: the chart fills the screen

  const [flash, setFlash] = useState<string | null>(null);
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(null), 3500); return () => clearTimeout(t); }, [flash]);

  // ---- favorites (the same list as the big chart)
  const [favs, setFavs] = useState<string[]>([]);
  useEffect(() => {
    if (!ready) return;
    if (fixture) { setFavs(['NVDA', 'AAPL', 'TSLA']); return; }
    fetch('/api/admin/chart/favorites', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => { if (Array.isArray(j?.tickers)) setFavs(j.tickers); }).catch(() => {});
  }, [ready, fixture]);
  const toggleFav = useCallback((t: string) => setFavs(cur => {
    const next = cur.includes(t) ? cur.filter(x => x !== t) : [...cur, t];
    if (!fixture) fetch('/api/admin/chart/favorites', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tickers: next }) }).catch(() => {});
    return next;
  }), [fixture]);

  // ---- price alerts
  const [alerts, setAlerts] = useState<AlertStore>({ alerts: [], fired: [] });
  useEffect(() => {
    if (!ready || fixture) return;
    fetch('/api/admin/chart/alerts').then(r => (r.ok ? r.json() : null)).then(j => { if (j) setAlerts(j); }).catch(() => {});
  }, [ready, fixture]);
  const [alertPx, setAlertPx] = useState('');
  const addAlert = (price: number, now: number) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: [...a.alerts, { id: String(Date.now()), s: sym, price, dir: price >= now ? 'above' : 'below', email: '', createdAt: new Date().toISOString() }] })); return; }
    fetch('/api/admin/chart/alerts', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s: sym, price, now }) })
      .then(r => r.json()).then(j => { if (j.alerts) { setAlerts(j); setAlertPx(''); } else setFlash(j.error ?? 'Could not save the alert'); }).catch(() => setFlash('Could not save the alert'));
  };
  const delAlert = (id: string) => {
    if (fixture) { setAlerts(a => ({ ...a, alerts: a.alerts.filter(x => x.id !== id) })); return; }
    fetch(`/api/admin/chart/alerts?id=${id}`, { method: 'DELETE' }).then(r => r.json()).then(j => { if (j.alerts) setAlerts(j); }).catch(() => {});
  };
  useEffect(() => { if (!ready) return; if (fixture) { sampleListings(Date.now()); return; } return watchListings(); }, [ready, fixture]);

  // ---- the chart
  const [bus] = useState(createPaneBus);
  const [info, setInfo] = useState<PaneInfo | null>(null);
  const pi = info && info.sym === sym ? info : null;
  const up = pi?.chg == null || pi.chg >= 0;
  const [tipKey, setTipKey] = useState<string | null>(null);
  useEffect(() => { setTipKey(null); }, [sym, tab]);
  const cells = useMemo(() => VPCI_KEYS.flatMap(k => pi?.vpci?.find(c => c.key === k) ?? []), [pi?.vpci]);
  const tip = cells.find(c => c.key === tipKey);

  // The next / previous stock, in the order the lists show them (both list screens stay mounted, so it is read off the page).
  const root = useRef<HTMLDivElement>(null);
  const at = useRef<{ list: string; t: string } | null>(null);
  const step = (dir: 1 | -1) => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('[data-wl-row]') ?? [])].filter(r => !favSlot?.contains(r));   // the Chart tab's Favorites repeats Market's
    if (!rows.length) return;
    const a = at.current;
    let i = a && a.t === sym ? rows.findIndex(r => r.dataset.wlRow === sym && r.dataset.wlList === a.list) : -1;
    if (i < 0) i = rows.findIndex(r => r.dataset.wlRow === sym);
    // A stock on two lists in a row: skip to the next different one.
    let n = i < 0 ? (dir > 0 ? 0 : rows.length - 1) : i + dir;
    while (i >= 0 && n >= 0 && n < rows.length && rows[n].dataset.wlRow === sym) n += dir;
    if (n < 0 || n >= rows.length) { setFlash(dir > 0 ? 'End of your lists' : 'Start of your lists'); return; }
    at.current = { list: rows[n].dataset.wlList ?? '', t: rows[n].dataset.wlRow! };
    go(rows[n].dataset.wlRow!);
  };
  const [favSlot, setFavSlot] = useState<HTMLDivElement | null>(null);   // where the Chart tab's Favorites is drawn
  const touch = useRef<{ x: number; y: number } | null>(null);
  const [find, setFind] = useState<string | null>(null);   // typing a ticker

  // ---- news: the newest headline for the stock on screen
  const [news, setNews] = useState<{ s: string; item: StreetItem | null } | null>(null);
  useEffect(() => {
    if (!ready || fixture || tab !== 'chart') return;
    if (news?.s === sym) return;
    let on = true;
    fetch(`/api/admin/chart/news?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null)).then(j => {
      if (!on || !Array.isArray(j?.items)) return;
      setNews({ s: sym, item: [...(j.items as StreetItem[])].sort((a, b) => Date.parse(b.publishedUtc) - Date.parse(a.publishedUtc))[0] ?? null });
    }).catch(() => {});
    return () => { on = false; };
  }, [ready, fixture, tab, sym, news?.s]);
  const head = news?.s === sym ? news.item : null;

  // ---- Protect (the Smart STP on the position held)
  const [pos, setPos] = useState<BusPos[]>([]);
  useEffect(() => subscribeBroker(s => setPos(s.positions)), []);
  const held = pos.find(x => x.symbol === sym), qty = held?.qty ?? 0;
  const protect = useRef<() => void>(noop);
  protect.current = async () => {
    const r = pi?.smart?.[qty < 0 ? 'short' : 'long'], last = pi?.last;
    if (!pi || !r || last == null) { setFlash(`${sym} chart still loading`); return; }
    if (!r.ok) { setFlash(`No Smart STP for ${sym}: ${r.why}`); return; }
    if (!qty) { setFlash(`No ${sym} position to protect`); return; }
    const px = r.stop < 1 ? r.stop.toFixed(4) : r.stop.toFixed(2);
    const yes = await ask(`Protect ${sym} at ${px}?`, [['Shares', String(Math.abs(qty))], ['From here', `${r.pct.toFixed(1)}%, about $${Math.round(Math.abs(qty) * r.dist).toLocaleString('en-US')}`], ['Why there', `${r.side === 'long' ? 'below' : 'above'} ${r.names.join(' + ')}`]], 'Place stop', false);
    if (!yes) return;
    if (fixture) { setFlash(`Sample mode · stop ${sym} at ${px} (not sent)`); return; }
    setFlash(`Smart STP ${sym} at ${px}…`);
    fetch('/api/admin/broker/hotkey', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: sym, intent: 'sl', at: r.stop, price: last, smart: { side: r.side, names: r.names, atrs: r.atrs, pct: r.pct, tf: pi.tf, avg: held?.avg ?? null, qty } }) })
      .then(x => x.json()).then(j => setFlash(j.message || 'Not sent')).catch(() => setFlash('Not sent — network error'))
      .finally(() => { window.dispatchEvent(new Event('ctt-broker-refresh')); setTimeout(() => window.dispatchEvent(new Event('ctt-broker-refresh')), 1500); });
  };
  useEffect(() => { const f = () => { void protect.current(); }; window.addEventListener('ctt-smart-stop', f); return () => window.removeEventListener('ctt-smart-stop', f); }, []);

  const [want, setWant] = useState<{ side: 'buy' | 'sell'; at: number } | null>(null);
  const trade = (side: 'buy' | 'sell') => { setWant({ side, at: Date.now() }); setTab('trades'); };
  const [alertTab, setAlertTab] = useState<(typeof ALERT_TABS)[number][0]>('sum');

  const screen = (t: Tab) => `absolute inset-0 ${tab === t ? '' : 'invisible pointer-events-none'}`;
  const scroll = 'overflow-y-auto overscroll-contain';

  return (
    <div ref={root} className="ctt-chart ctt-phone fixed inset-0 flex flex-col bg-[var(--bg)] text-[var(--text)] font-sans antialiased" style={{ ...(pal.vars as React.CSSProperties), paddingTop: full ? 0 : 'env(safe-area-inset-top)' }}
      onClickCapture={e => { const r = (e.target as HTMLElement).closest<HTMLElement>('[data-wl-row]'); if (r) at.current = { list: r.dataset.wlList ?? '', t: r.dataset.wlRow! }; }}>
      <style>{`
        .ctt-phone{-webkit-tap-highlight-color:transparent;touch-action:manipulation}
        .ctt-phone [data-wl-row]{height:40px;font-size:12.5px}
        .ctt-phone input:not([type=checkbox]):not([type=color]),.ctt-phone select{font-size:16px!important;height:40px;border-radius:10px;-webkit-appearance:none;appearance:none}
        .ctt-phone select{padding-right:28px;background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' fill='none' stroke='%238a93a6' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M2.5 4.5 6 8l3.5-3.5'/%3E%3C/svg%3E");background-repeat:no-repeat;background-position:right 10px center}
        .ctt-phone [data-ticket] label>span{display:block;margin-bottom:3px}
        .ctt-phone [data-ticket] button{min-height:36px}
        .ctt-phone .pos-rows button{min-height:32px}
      `}</style>
      {ready && (
        <div className="relative min-h-0 flex-1">
          {/* Market and Movers are one list component, so the swipe order runs through both. */}
          <div className={`absolute inset-0 ${scroll} ${tab === 'market' || tab === 'movers' ? '' : 'invisible pointer-events-none'}`}>
            <Watchlists phone show={tab === 'movers' ? 'movers' : 'market'} current={sym} onPick={go} fixture={fixture} favorites={favs} onRemoveFav={toggleFav} favSlot={favSlot} />
          </div>

          {/* ---- Chart ---- */}
          <div className={`${screen('chart')} flex flex-col`}>
            {!full && <>
              <div className="flex h-11 shrink-0 items-center gap-1 px-1"
                onTouchStart={e => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
                onTouchEnd={e => { const s = touch.current; touch.current = null; if (!s) return; const dx = e.changedTouches[0].clientX - s.x, dy = e.changedTouches[0].clientY - s.y; if (Math.abs(dx) > 45 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1); }}>
                <button onClick={() => step(-1)} aria-label="Previous stock" className="h-11 w-10 shrink-0 text-[22px] text-[var(--muted)]">‹</button>
                {find == null ? (
                  <button onClick={() => setFind('')} aria-label={`${sym}, tap to type another ticker`} className="text-[18px] font-semibold">{sym}</button>
                ) : (
                  <form className="min-w-0 flex-1" onSubmit={e => { e.preventDefault(); const v = find; setFind(null); if (v) go(v); }}>
                    <input autoFocus value={find} onChange={e => setFind(e.target.value.toUpperCase())} onBlur={() => setFind(null)} placeholder="Ticker" autoCapitalize="characters" autoCorrect="off" spellCheck={false} enterKeyHint="go"
                      className="w-full rounded-lg bg-[var(--raise)] px-3 font-semibold outline-none" />
                  </form>
                )}
                {find == null && <>
                  <button onClick={() => toggleFav(sym)} aria-pressed={favs.includes(sym)} aria-label={favs.includes(sym) ? 'Remove from Favorites' : 'Add to Favorites'} className={`h-11 w-8 text-[17px] ${favs.includes(sym) ? 'text-[var(--warn)]' : 'text-[var(--faint)]'}`}>{favs.includes(sym) ? '★' : '☆'}</button>
                  <span className="ml-auto text-[16px] font-medium tabular-nums">{fmt(pi?.last)}</span>
                  {pi?.chg != null && <span className="ml-1.5 text-[13px] font-semibold tabular-nums" style={{ color: up ? 'var(--up)' : 'var(--down)' }}>{pi.chg >= 0 ? '+' : ''}{pi.chg.toFixed(2)}%</span>}
                </>}
                <button onClick={() => step(1)} aria-label="Next stock" className="h-11 w-10 shrink-0 text-[22px] text-[var(--muted)]">›</button>
              </div>
              <div className="flex shrink-0 gap-1 px-2 pb-1.5">
                {TFS.map(t => <button key={t} onClick={() => setTf(t)} aria-pressed={tf === t} className={`h-8 flex-1 rounded-lg text-[13px] font-medium ${tf === t ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] text-[var(--muted)]'}`}>{t}</button>)}
              </div>
            </>}
            <div className="flex min-h-[200px] flex-1 flex-col">
              <ChartPane id="phone" sym={sym} tf={tf} active multi={false} phone
                onActivate={noop} onTfChange={(_, t) => setTf(t)} onInfo={setInfo}
                toggles={TOGGLES} studies={[]} setStudies={noop} onEditStudy={noop} onOpenIndicators={noop}
                chartType="candles" scaleMode="normal" autoScale ext magnet={false} drawHidden={false} tool="none" setTool={noop}
                pal={pal} light={theme === 'light'} fixture={fixture} alerts={alerts} addAlert={noop} brief={null}
                compares={NONE} setCompares={noop} bus={bus} syncCross={false} />
            </div>
            {!full && (
              <div className={`shrink-0 max-h-[46%] ${scroll} border-t border-[var(--line)]`}>
                <div ref={setFavSlot} className="px-2 py-1.5 text-[12px]" />
                <div className="grid bg-[var(--raise)] px-1 pt-1.5 pb-1 text-center tabular-nums" style={{ gridTemplateColumns: `repeat(${VPCI_KEYS.length}, minmax(0, 1fr))` }}>
                  {VPCI_KEYS.map(k => { const c = cells.find(x => x.key === k); return (
                    <button key={k} onClick={() => setTipKey(t => (t === k ? null : k))} className={`min-w-0 rounded ${tipKey === k ? 'bg-[var(--panel)]' : ''}`}>
                      <div className="text-[9px] uppercase tracking-[0.04em] text-[var(--muted)]">{k}</div>
                      <div className="truncate text-[12px]" style={{ color: c ? VPCI_TONE_COLOR[c.tone] : 'var(--faint)' }}>{c?.text ?? '—'}</div>
                    </button>
                  ); })}
                </div>
                {tip && <p className="whitespace-pre-line bg-[var(--raise)] px-3 pb-2 text-[11px] leading-[1.5] text-[var(--muted)]">{tip.tip}</p>}
                <div className="space-y-1 px-3 py-2 text-[13px]">
                  <Line k="Scans" v={!pi?.ctx ? 'Loading…' : pi.ctx.hits.length === 0 ? 'Not on any list today' : pi.ctx.hits.map(h => `${h.label}${h.tier ? ` ${h.tier}` : ''} ${h.checks.filter(c => c[1]).length}/${h.checks.length}`).join(' · ')}
                    color={pi?.ctx?.hits[0]?.tier === 'green' ? 'var(--up)' : pi?.ctx?.hits[0]?.tier === 'yellow' ? 'var(--warn)' : undefined} />
                  <Line k="RS · Stage" v={<>{pi?.ctx?.rs ?? '—'} · <span style={{ color: pi?.stage ? stageHex(pi.stage.label) : undefined }}>{pi?.stage?.short || '—'}</span></>} />
                  {head && (head.url
                    ? <a href={head.url} target="_blank" rel="noopener noreferrer" className="block border-t border-[var(--line)] pt-1.5 text-[12px] leading-[1.4] line-clamp-2"><span className="text-[var(--muted)]">{ago(head.publishedUtc)} · </span>{head.title}</a>
                    : <p className="border-t border-[var(--line)] pt-1.5 text-[12px] leading-[1.4] line-clamp-2"><span className="text-[var(--muted)]">{ago(head.publishedUtc)} · </span>{head.title}</p>)}
                </div>
                <div className="sticky bottom-0 flex gap-2 bg-[var(--bg)] px-3 pb-2 pt-1">
                  <button onClick={() => trade('buy')} className="h-9 flex-1 rounded-lg bg-[var(--up)] text-[13px] font-semibold text-white">Buy</button>
                  <button onClick={() => trade('sell')} className="h-9 flex-1 rounded-lg bg-[var(--down)] text-[13px] font-semibold text-white">Sell</button>
                </div>
              </div>
            )}
          </div>

          {/* ---- Trades ---- */}
          <div className={`${screen('trades')} ${scroll}`}>
            <div className="pos-rows flex min-h-full flex-col px-4 pt-3 pb-4 text-[12px] leading-[1.55]">
              <TradePanel sym={sym} last={pi?.last ?? null} fixture={fixture} onPick={go} smart={pi?.smart ?? null} ask={ask} wantSide={want} />
            </div>
          </div>

          {/* ---- Alerts ---- */}
          <div className={`${screen('alerts')} flex flex-col`}>
            <div className="flex shrink-0 gap-1 px-2 py-2">
              {ALERT_TABS.map(([k, n]) => <button key={k} onClick={() => setAlertTab(k)} aria-pressed={alertTab === k} className={`h-9 flex-1 rounded-lg text-[13px] font-medium ${alertTab === k ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] text-[var(--muted)]'}`}>{n}</button>)}
            </div>
            <div className={`min-h-0 flex-1 ${scroll} text-[12.5px] leading-[1.8]`}>
              {alertTab === 'sum' ? <ListingsBody onPick={go} /> : alertTab === 'econ' ? <EconBody fixture={fixture} /> : alertTab === 'earnings' ? <EarningsBody current={sym} onPick={go} fixture={fixture} />
                : alertTab === 'orders' ? <LargeOrdersBody current={sym} onPick={go} fixture={fixture} /> : (
                <div className="px-3">
                  <form className="mb-3 flex items-center gap-2" onSubmit={e => { e.preventDefault(); const p = Number(alertPx), now = pi?.last; if (p > 0 && now != null) addAlert(p, now); else setFlash(now == null ? `${sym} chart still loading` : 'Type a price'); }}>
                    <span className="shrink-0 text-[14px] font-semibold">{sym}</span>
                    <input inputMode="decimal" value={alertPx} onChange={e => setAlertPx(e.target.value.replace(/[^0-9.]/g, ''))} placeholder={pi?.last != null ? `Price (now ${fmt(pi.last)})` : 'Price'} className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--raise)] px-3 outline-none" />
                    <button className="h-[38px] shrink-0 rounded-lg bg-[var(--accent)] px-4 text-[14px] font-semibold text-white">Add</button>
                  </form>
                  {alerts.alerts.length === 0 && <p className="text-[var(--muted)]">No price alerts yet. You get an email when one is hit.</p>}
                  {alerts.alerts.map(a => (
                    <div key={a.id} className="flex items-center border-t border-[var(--line)] text-[14px] tabular-nums">
                      <button onClick={() => go(a.s)} className="h-11 w-20 text-left font-semibold">{a.s}</button>
                      <span style={{ color: a.dir === 'above' ? 'var(--up)' : 'var(--down)' }}>{a.dir === 'above' ? '↑' : '↓'} {fmt(a.price)}</span>
                      <button onClick={() => delAlert(a.id)} aria-label={`Delete the ${a.s} alert`} className="ml-auto h-11 w-11 text-[18px] text-[var(--faint)]">×</button>
                    </div>
                  ))}
                  {alerts.fired.length > 0 && <p className="mt-3 text-[var(--faint)]">Last hit: {alerts.fired.slice(0, 5).map(f => `${f.s} ${f.price}`).join(' · ')}</p>}
                </div>
              )}
            </div>
          </div>

          {flash && <div className="pointer-events-none absolute inset-x-6 bottom-4 z-[80] rounded-xl border border-[var(--line2)] bg-[var(--panel)] px-4 py-2.5 text-center text-[13px] shadow-2xl">{flash}</div>}
        </div>
      )}
      {!full && (
        <nav className="flex shrink-0 border-t border-[var(--line)] bg-[var(--panel)]" style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}>
          {TABS.map(([k, name, icon]) => (
            <button key={k} onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined} className={`flex h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10.5px] ${tab === k ? 'text-[var(--accent)]' : 'text-[var(--muted)]'}`}>
              <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>{name}
            </button>
          ))}
        </nav>
      )}
      <ConfirmHost />
      {ready && !fixture && <CardsHarvester scans={false} />}
    </div>
  );
}

function ago(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
}
function Line({ k, v, color }: { k: string; v: React.ReactNode; color?: string }) {
  return <div className="flex justify-between gap-3"><span className="shrink-0 text-[var(--muted)]">{k}</span><span className="min-w-0 truncate text-right font-medium tabular-nums" style={{ color }}>{v}</span></div>;
}
