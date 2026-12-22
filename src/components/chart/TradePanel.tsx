'use client';

/* The CTT chart's order ticket and account (owner, 1 Dec 2026): TradeStation, or Alpaca paper until its keys are set, through
   /api/admin/broker. Account, the charted symbol's position, a ticket, and every open order with cancel.
   Polls every 15 s while the tab is visible (lib/poll); refreshes at once after each order or cancel.
   Outside regular hours a limit order goes in as a DAY extended-hours order, the only kind Alpaca takes then. */

import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { poll } from '@/lib/poll';
import { limitFromLast, type OrderType } from '@/lib/alpaca';
import EquityLine from './EquityLine';
import ConnectTradeStation from './ConnectTradeStation';
import { clearPl, publishAcct, publishBroker, publishPl } from '@/lib/chart/brokerBus';
import type { LivePos } from '@/lib/broker/streamParse';
import { ExitLag, type Fill } from '@/lib/broker/exitLag';
import { setSmartPrefs } from '@/lib/chart/smartPrefs';
import { subscribeTick } from '@/lib/chart/liveTicks';
import { getQty, setQty as keepQty } from '@/lib/chart/hotQty';
import { FillWatch, StopWatch } from '@/lib/chart/fills';
import { armFillSound, playFill, playStopMove } from '@/lib/chart/fillSound';
import { bq, brokerFetch, getBroker, getTabBroker, serverBroker, serverTabBroker, subscribeBroker, type BrokerId, type TabBroker } from '@/lib/chart/brokerSel';

type Acct = { equity: number | null; lastEquity: number | null; cash: number | null; buyingPower: number | null; status: string | null; blocked: boolean };
type Pos = { symbol: string; qty: number | null; side: string; avg: number | null; last: number | null; value: number | null; pl: number | null; plPct: number | null; dayPl: number | null; pending?: boolean; closing?: boolean };   // closing: an exit filled, TradeStation's list not caught up (lib/broker/exitLag)   // pending: from the fill, before TradeStation's positions list posts it (lib/broker/tsBroker pendingLongs)
type Ord = { id: string; symbol: string; side: string; qty: number | null; filled: number | null; type: string; limit: number | null; stop: number | null; tif: string; ext: boolean; status: string };
type Data = { build?: string; ageMs?: number; configured: boolean; broker?: string; env?: string; connected?: boolean; maxOrderUsd?: number | null; acctTail?: string; error?: string; account?: Acct; positions?: Pos[]; orders?: Ord[]; fills?: Fill[] };

const money = (v: number | null | undefined, dp = 2) => (v == null ? '—' : `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp })}`);
const signed = (v: number | null | undefined) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}$${Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
/* What a burst of quick looks (kick, below) waits to see change: the held quantities, then the working orders. A market order
   still working means its fill hasn't posted, so the looks go on. */
const sigOf = (j: Data) => `${(j.positions ?? []).map(p => `${p.symbol}:${p.qty}`).sort().join(',')}|${(j.orders ?? []).map(o => `${o.id}:${o.status}:${o.filled}`).sort().join(',')}`;
const settled = (base: string, now: string, j: Data | undefined) => base.split('|')[0] !== now.split('|')[0] || (base !== now && !(j?.orders ?? []).some(o => o.type === 'market'));
const tone = (v: number | null | undefined) => (v == null || v === 0 ? 'var(--muted)' : v > 0 ? 'var(--up)' : 'var(--down)');

export function rthNow(): boolean {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date());
  const g = (t: string) => p.find(x => x.type === t)?.value ?? '';
  if (g('weekday') === 'Sat' || g('weekday') === 'Sun') return false;
  const m = Number(g('hour')) * 60 + Number(g('minute'));
  return m >= 570 && m < 960;
}

export default function TradePanel({ sym, last, fixture, onPick, slid = false, ask, wantSide = null, onBroker, bothOk = false }: { sym: string; last: number | null; fixture: boolean; onPick?: (s: string) => void; slid?: boolean;
  /** Pick this tab's broker (owner, 10 Dec 2026: one tab TradeStation, another Webull). Unset: no switch shown. */
  onBroker?: (b: TabBroker) => void;
  /** Offer TS+WB (Both mode): the big chart only; the phone picks one broker. */
  bothOk?: boolean;
  /** The phone app: every order, cancel and close is confirmed here first. Unset: fires at once, as on the big chart. */
  ask?: (title: string, lines: [string, string][], yes: string, danger: boolean) => Promise<boolean>;
  wantSide?: { side: 'buy' | 'sell'; at: number } | null }) {
  const [d, setD] = useState<Data | null>(null);
  /* The broker this tab trades (lib/chart/brokerSel). A switch starts the panel over: nothing of one account may show on the other. */
  const broker = useSyncExternalStore(subscribeBroker, getBroker, serverBroker);
  const tabB = useSyncExternalStore(subscribeBroker, getTabBroker, serverTabBroker), both = tabB === 'both';
  /* The other account's positions, listed under this one's whichever account the tab shows (owner, 14 Dec 2026: "if both accounts
     have trades they need to be listed at all times"; before, only Both mode read Webull). Read every 15 s, paused while the tab is
     hidden. Cost: one read of the other account per 15 s per open TapeDeck tab (Webull's skips open orders); no KV beyond the
     sign-in token; owner only, flat in users. */
  const other: BrokerId = !both && broker === 'wb' ? 'ts' : 'wb';
  type SidePos = { symbol: string; qty: number; avg: number | null; pl: number | null };
  // Each account's last full read (the panel's own, or this side read): a Ctrl-1 / Ctrl-2 flip draws it at once (see load below).
  const lastRead = useRef<Partial<Record<BrokerId, { j: Data; at: number }>>>({});
  const [wbSide, setWbSide] = useState<{ b: BrokerId; equity: number | null; tail: string | null; pos: SidePos[]; orders: Ord[] } | null>(null);
  useEffect(() => {
    if (fixture) return;
    let on = true;   // a read of the account the tab now shows is ignored below (sideB), so nothing needs clearing here
    // A full read (orders too), so the row shows its stop and a flip to this account has its stop lines ready (owner, 14 Dec 2026).
    const load = () => brokerFetch(bq('/api/admin/broker', other), { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => {
      if (on && j?.account) lastRead.current[other] = { j: j as Data, at: Date.now() };
      if (on && j?.account) setWbSide({ b: other, equity: j.account.equity ?? null, tail: j.acctTail ?? null, pos: (j.positions ?? []) as SidePos[], orders: (j.orders ?? []) as Ord[] });
    }).catch(() => {});
    load();
    const stop = poll(load, 15_000);
    const now = () => { setTimeout(load, 2500); };   // after a hotkey order (CttChart dispatches ctt-broker-refresh)
    window.addEventListener('ctt-broker-refresh', now);
    return () => { on = false; stop(); window.removeEventListener('ctt-broker-refresh', now); };
  }, [other, both, fixture]);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [qty, setQty] = useState('');
  const [type, setType] = useState<OrderType>('limit');
  // Typed prices belong to the symbol they were typed for; a new symbol starts from its last trade.
  const [limitIn, setLimitIn] = useState<{ s: string; v: string } | null>(null);
  const [stopIn, setStopIn] = useState<{ s: string; v: string } | null>(null);
  // Untouched, the limit follows the last trade with the side's offset (buy +, sell −; lib/alpaca limitFromLast).
  const limit = limitIn?.s === sym ? limitIn.v : last != null ? limitFromLast(last, side).toFixed(2) : '';
  const stop = stopIn?.s === sym ? stopIn.v : '';
  const setLimit = (v: string) => setLimitIn({ s: sym, v });
  const setStop = (v: string) => setStopIn({ s: sym, v });
  const [tif, setTif] = useState<'day' | 'gtc'>('day');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const rth = rthNow();

  /* A sound when an order fills (lib/chart/fills, fillSound). */
  const fills = useRef<FillWatch | null>(null), stops = useRef<StopWatch | null>(null);
  useEffect(() => (fixture ? undefined : armFillSound()), [fixture]);

  const sig = useRef(''), dRef = useRef<Data | undefined>(undefined), burst = useRef<{ base: string; until: number; t: ReturnType<typeof setTimeout> | null } | null>(null);
  /* What TradeStation's position stream says, ahead of its account reads (owner, 10 Dec 2026: stops and flattens still "10 seconds
     or more"; logs: 9 reads over 10 s after a market flatten, both its positions and order lists unchanged). The stream's
     quantity is shown while the reads still say what they said when the stream moved; a read that moves, or 30 s, ends it. */
  const restRef = useRef<Data | null>(null), streamQ = useRef(new Map<string, { qty: number; base: number; avg: number | null; at: number }>());
  const view = (j: Data): Data => {
    if (!streamQ.current.size || !j.positions) return j;
    const now = Date.now(), got = new Map(j.positions.map(p => [p.symbol, p.qty ?? 0]));
    for (const [s, o] of streamQ.current) if ((got.get(s) ?? 0) !== o.base || now - o.at > 30_000) streamQ.current.delete(s);
    if (!streamQ.current.size) return j;
    const positions: Pos[] = j.positions.flatMap(p => {
      const o = streamQ.current.get(p.symbol);
      if (!o) return [p];
      if (!o.qty || !p.qty) return [];
      const f = o.qty / p.qty;
      return [{ ...p, qty: o.qty, side: o.qty < 0 ? 'short' : 'long', value: p.value != null ? p.value * f : null, pl: p.pl != null ? p.pl * f : null, dayPl: null, closing: Math.abs(o.qty) < Math.abs(p.qty), pending: Math.abs(o.qty) > Math.abs(p.qty) }];
    });
    for (const [s, o] of streamQ.current) if (!got.has(s) && o.qty && o.avg) positions.push({ symbol: s, qty: o.qty, side: o.qty < 0 ? 'short' : 'long', avg: o.avg, last: o.avg, value: Math.abs(o.qty) * o.avg, pl: 0, plPct: 0, dayPl: null, pending: true });
    // Flat by the stream: the exit orders the reads still list were cancelled by the flatten or filled as the stop; not drawn.
    const orders = (j.orders ?? []).filter(o => { const l = streamQ.current.get(o.symbol); return !(l && l.qty === 0 && o.side === (l.base > 0 ? 'sell' : 'buy')); });
    return { ...j, positions, orders };
  };
  const show = useCallback((rest: Data, began: number) => {
      const j = view(rest);
      setD(j);
      if (j.build) window.dispatchEvent(new CustomEvent('ctt-build', { detail: j.build }));   // NewVersion
      // The chart panes draw these as price lines (lib/chart/brokerBus).
      if (j.account) (fills.current ??= new FillWatch()).all(j.positions ?? [], began).forEach(f => playFill(f.dir));
      if (j.account) (stops.current ??= new StopWatch()).all(j.positions ?? [], j.orders ?? []).forEach(m => playStopMove(m.symbol));
      if (j.account) publishBroker({ orders: j.orders ?? [], positions: j.positions ?? [] });
      if (j.account) { sig.current = sigOf(j); dRef.current = j; }
      if (j.account) publishAcct(`${brokerLabel(j)}${j.acctTail ? ` ··${j.acctTail}` : ''}`);
  }, []);
  const seqRef = useRef({ sent: 0, shown: 0 }), exitLag = useRef<ExitLag | null>(null);
  /* Switching TS ⇄ WB (owner, 14 Dec 2026: "there's lag when I swing from TS to WB ... the display of the order"): the last read of
     each account is kept, shown the moment the tab switches back (if under 45 s old; the other account is read every 15 s), and the first read after the switch skips
     the Webull spacing queue (brokerFetch priority) instead of waiting behind the Both-mode reads. */
  const delayFirst = useRef(false), jumpQueue = useRef(false), retryLeft = useRef(0), loadRef = useRef<() => void>(() => {});
  /* Webull: a plain read may be one another device made up to 4 s ago (the 15 s refresh, a tab flip); after an order or a fill (`live`, the
     default) it is asked anew. A refused one is tried once more 2.2 s later, not left to the next 15 s refresh (22 Dec 2026). */
  const again = useRef(false);
  const load = useCallback((live = true) => {
    if (fixture) return;
    const began = Date.now(), seq = ++seqRef.current.sent;
    const b = broker, pri = jumpQueue.current;
    jumpQueue.current = false;
    brokerFetch(bq(live && b === 'wb' ? '/api/admin/broker?live=1' : '/api/admin/broker', b), { cache: 'no-store' }, pri).then(r => r.json()).then((raw: Data) => {
      // Reads overlap after an order: an older answer arriving last must not undo a newer one.
      if (seq < seqRef.current.shown || b !== getBroker()) return;   // or the tab moved to the other broker meanwhile
      // Webull allows 2 account reads per 2 s: a refused read keeps what is on screen rather than blanking the panel.
      if (b === 'wb' && !raw.account && (dRef.current?.account || pri)) {
        console.warn('[wb] read refused', raw.error);
        // Just switched to Webull and refused: try again in 1.2 s (up to 4 times) rather than wait for the 15 s refresh.
        if (pri && retryLeft.current-- > 0) { jumpQueue.current = true; setTimeout(() => loadRef.current(), 1200); }
        else if (!pri && !again.current) { again.current = true; setTimeout(() => loadRef.current(), 2200); }
        return;
      }
      seqRef.current.shown = seq; again.current = false;
      let j = raw;
      if (raw.account && raw.positions) {
        const adj = (exitLag.current ??= new ExitLag()).apply(new Map(raw.positions.map(p => [p.symbol, p.qty ?? 0])), raw.fills ?? []);
        if (adj.size) j = {
          ...raw,
          positions: raw.positions.flatMap(p => {
            const n = adj.get(p.symbol);
            if (n == null) return [p];
            if (!n || !p.qty) return [];
            const f = n / p.qty;
            return [{ ...p, qty: n, value: p.value != null ? p.value * f : null, pl: p.pl != null ? p.pl * f : null, dayPl: null, closing: true }];
          }),
          // Flat now: an exit order TradeStation is still cancelling is not drawn.
          orders: (raw.orders ?? []).filter(o => !(adj.get(o.symbol) === 0 && o.status === 'pending_cancel')),
        };
      }
      restRef.current = j;
      if (j.account) lastRead.current[b] = { j, at: Date.now() };
      show(j, began - (raw.ageMs ?? 0));   // as old as it really is: the order stream's newer word stands
    }).catch(() => { if (b === getBroker()) setD(prev => prev ?? { configured: true, error: 'no answer' }); });
  }, [fixture, show, broker]);
  // Broker switched: forget everything the other account showed (positions, orders, stream corrections, sounds' memory).
  const shownBroker = useRef(broker);
  useEffect(() => {
    if (shownBroker.current === broker) return;
    shownBroker.current = broker;
    seqRef.current.shown = seqRef.current.sent;
    exitLag.current = null; fills.current = null; stops.current = null; streamQ.current.clear(); sig.current = ''; dRef.current = undefined; restRef.current = null;
    jumpQueue.current = true; retryLeft.current = 4;
    clearPl();   // the other account's streamed P&L off the chart's position tag at once
    // The saved read is drawn as it was (no fill / stop-move sounds from it: those watches start again from the fresh read).
    const kept = lastRead.current[broker];
    if (kept) {   // however old: the fresh read (first in the queue, 1.5 s later so an order fired right after the flip reads first) replaces it
      delayFirst.current = true;
      restRef.current = kept.j; dRef.current = kept.j; setD(kept.j);
      publishBroker({ orders: kept.j.orders ?? [], positions: kept.j.positions ?? [] });
      publishAcct(`${brokerLabel(kept.j)}${kept.j.acctTail ? ` ··${kept.j.acctTail}` : ''}`);
    } else { publishBroker({ orders: [], positions: [] }); publishAcct(''); setD(null); }
  }, [broker]);
  useEffect(() => () => publishBroker({ orders: [], positions: [] }), []);   // panel closed: no stale lines
  /* After an order goes out, look again quickly until the account changes (owner, 9 Dec 2026: "when orders execute, it takes a
     bit to update"): TradeStation can post a fill after the 1.5 s second look, and the next 15 s refresh was the only catch.
     Up to 6 extra reads over 8 s per order, stopping at the first change; the position stream also opens for 20 s (expecting). */
  const [expecting, setExpecting] = useState(false);
  const expectT = useRef<ReturnType<typeof setTimeout> | null>(null);
  /* Webull's order-events stream is open (owner, 14 Dec 2026: "cut them"): fills and cancels arrive by themselves, so an order needs
     one read (its new order line; Webull sends no event for a placed order), not a burst. Webull refused the burst's reads (2 / 2 s). */
  const wbLive = useRef(false);
  const kick = useCallback(() => {
    if (fixture) return;
    setExpecting(true);
    if (expectT.current) clearTimeout(expectT.current);
    expectT.current = setTimeout(() => setExpecting(false), 20_000);
    if (burst.current) { burst.current.until = Date.now() + 8_000; return; }   // already looking: just look a little longer
    const b = burst.current = { base: sig.current, until: Date.now() + 8_000, t: null as ReturnType<typeof setTimeout> | null };
    const gaps = broker === 'wb' ? (wbLive.current ? [1200] : [2500, 2500, 3000]) : [400, 600, 1000, 1500, 2000, 2500];   // Webull: 2 reads / 2 s
    let i = 0;
    const next = () => {
      if (burst.current !== b) return;
      if (settled(b.base, sig.current, dRef.current) || Date.now() > b.until || i >= gaps.length) { burst.current = null; return; }
      b.t = setTimeout(() => { load(); next(); }, gaps[i++]);
    };
    next();
  }, [fixture, load, broker]);
  useEffect(() => () => { if (burst.current?.t) clearTimeout(burst.current.t); burst.current = null; if (expectT.current) clearTimeout(expectT.current); }, []);
  useEffect(() => { loadRef.current = load; }, [load]);
  useEffect(() => {
    const plain = () => load(false);
    const later = delayFirst.current ? setTimeout(plain, 1500) : null;
    delayFirst.current = false;
    if (!later) plain();
    const stop = poll(plain, 15_000);
    return () => { if (later) clearTimeout(later); stop(); };
  }, [load]);
  /* Each held stock's last price, once a second, in the charts' one shared request: the positions' value and profit move with
     it (owner, 3 Dec 2026: "slow at updating"); the broker's own figures come every 15 s. */
  const [ticks, setTicks] = useState<Record<string, { p: number; at: number; tsAt?: number }>>({});
  // The other account's tickers too (its rows' value and P&L move with the price; owner, 14 Dec 2026).
  const heldKey = [...new Set([...(d?.positions ?? []).map(p => p.symbol), ...(wbSide?.pos ?? []).filter(x => x.qty).map(x => x.symbol)])].filter(s => /^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)).sort().join(',');
  useEffect(() => {
    if (fixture || !heldKey) return;
    const offs = heldKey.split(',').map(s => subscribeTick(s, t => setTicks(prev => (prev[s]?.tsAt && Date.now() - prev[s].tsAt! < 6_000 ? prev : prev[s]?.p === t.p && Date.now() - prev[s].at < 5_000 ? prev : { ...prev, [s]: { p: t.p, at: Date.now() } }))));
    return () => offs.forEach(f => f());
  }, [heldKey, fixture]);
  /* The broker's own position stream (api/admin/broker/stream): its last price runs 1-2 s ahead of FMP's. Open only while something
     is held or an order is waiting (its fill rings at once); the ticks above carry on if it drops. Out of sight it stays open in
     one tab only (a browser lock), so a stop filling behind another tab still rings. */
  const waiting = (d?.orders?.length ?? 0) > 0;
  const want = (d?.positions ?? []).length > 0 || waiting || expecting;   // this account's own positions (heldKey also has the other's)
  useEffect(() => {
    // TradeStation's position stream, or Webull's order events made into the same messages (api/admin/broker/stream?b=wb).
    const sb: 'ts' | 'wb' | null = d?.broker === 'tradestation' ? 'ts' : d?.broker === 'webull' ? 'wb' : null;
    if (fixture || !want || !sb) return;
    let es: EventSource | null = null, fails = 0, lead = false, test = false;
    try { test = !!sessionStorage.getItem('ctt_squawk_skip'); } catch { /* storage off */ }
    const lock = new AbortController();
    if (!test && navigator.locks) void navigator.locks.request(sb === 'wb' ? 'ctt-fills-wb' : 'ctt-fills', { signal: lock.signal }, () => new Promise<void>(res => { lead = true; open(); lock.signal.addEventListener('abort', () => res()); })).catch(() => { /* this tab closed first */ });
    const open = () => {
      if (es || (document.hidden && !lead) || fails > 5 || lock.signal.aborted) return;
      /* Webull: the stream starts from the positions on screen (owner, 14 Dec 2026: "why is it slow?"): its own positions read on
         every opening (each Ctrl-1/2 flip) took one of Webull's 2-per-2-s reads from the order fired right after. */
      const held = sb === 'wb' ? (restRef.current?.positions ?? []).filter(x => x.qty).map(x => `${x.symbol}:${x.qty}:${x.avg ?? ''}`).join(',') : null;
      es = new EventSource(bq(held != null && restRef.current?.account ? `/api/admin/broker/stream?held=${encodeURIComponent(held)}` : '/api/admin/broker/stream', sb));
      es.onopen = () => { if (sb === 'wb') wbLive.current = true; };   // the route answers 200 only once Webull accepted the subscription
      es.onmessage = e => {
        let p: LivePos;
        try { p = JSON.parse(e.data as string); } catch { return; }
        fails = 0;
        if (p.symbol === '?') { load(); kick(); return; }   // a position closed that the stream couldn't name: read now
        if ((p as LivePos & { refresh?: boolean }).refresh) { load(); return; }   // Webull: an order cancelled, moved or refused
        const f = fills.current?.stream(p.symbol, p.qty, Date.now());
        if (f) playFill(f.dir);
        // The stream moved before the reads did: show it now (see view above).
        const rest = restRef.current, sq = p.gone ? 0 : p.qty;
        if (rest?.positions && sq != null) {
          const base = rest.positions.find(x => x.symbol === p.symbol)?.qty ?? 0, had = streamQ.current.get(p.symbol);
          if (sq !== base && had?.qty !== sq) { streamQ.current.set(p.symbol, { qty: sq, base, avg: p.avg ?? had?.avg ?? null, at: Date.now() }); show(rest, Date.now()); }
          else if (sq === base && had) { streamQ.current.delete(p.symbol); show(rest, Date.now()); }
        }
        if (f || p.gone) { load(); if (!(sb === 'wb' && wbLive.current)) kick(); }   // a stop that hit: the panel and the chart's lines catch up now, not in 15 s
        if (p.gone) return;
        if (p.pl != null && getBroker() === sb) publishPl(p.symbol, p.pl);   // a closing stream of the other account can't paint this one
        if (p.last != null) setTicks(prev => ({ ...prev, [p.symbol]: { p: p.last as number, at: Date.now(), tsAt: Date.now() } }));
      };
      es.onerror = () => { if (sb === 'wb') wbLive.current = false; fails++; if (es?.readyState === EventSource.CLOSED || fails > 5) { es?.close(); es = null; } };
    };
    const close = () => { es?.close(); es = null; if (sb === 'wb') wbLive.current = false; };
    const vis = () => { if (document.hidden) { if (!lead) close(); } else { fails = 0; open(); } };
    open();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock.abort(); close(); };
  }, [want, fixture, d?.broker, load, kick]);
  /* Shares per ⇧B / ⇧S press, one count per ticker, remembered in this browser (lib/chart/hotQty, read by CttChart's hotkeys). */
  const [, bumpQty] = useState(0);
  const hotQty = getQty(sym);
  // The chart's hotkeys refresh this at once (CttChart dispatches ctt-broker-refresh after each press).
  /* ⇧L limit mode (ctt_trade_limit), flipped by CttChart's hotkey or the chip below. */
  const [limitMode, setLimitMode] = useState(() => typeof window !== 'undefined' && localStorage.getItem('ctt_trade_limit') === '1');
  useEffect(() => {
    // An order on Webull with its stream open: skip the read at the same moment (it collided with the order's own reads); kick's 1.2 s read draws it.
    const on = (e: Event) => { const order = (e as CustomEvent).detail !== 'prefs'; if (!(order && broker === 'wb' && wbLive.current)) load(); if (order) kick(); setLimitMode(localStorage.getItem('ctt_trade_limit') === '1'); bumpQty(x => x + 1); };
    window.addEventListener('ctt-broker-refresh', on);
    return () => window.removeEventListener('ctt-broker-refresh', on);
  }, [load, kick, broker]);


  useEffect(() => { if (wantSide) setSide(wantSide.side); }, [wantSide]);
  useEffect(() => { setSmartPrefs({ side: side === 'buy' ? 'long' : 'short' }); }, [side]);
  const [closing, setClosing] = useState<Set<string>>(() => new Set());
  const send = async (init: RequestInit, url = '/api/admin/broker', lock = true) => {
    if (lock) setBusy(true);
    setNote(null);
    try {
      const r = await brokerFetch(bq(url, broker), { ...init, headers: { 'Content-Type': 'application/json' } });
      const j = await r.json().catch(() => ({}));
      setNote(r.ok ? { ok: true, text: j.message || (j.status ? `Order placed · ${String(j.status).replace(/_/g, ' ')}` : 'Done') } : { ok: false, text: j.error || j.message || `Refused (${r.status})` });
      // Alpaca lists a new order a beat after accepting it: refresh now and again shortly.
      load(); setTimeout(load, 1500); if (r.ok) kick();
      return r.ok;
    } finally { if (lock) setBusy(false); }
  };

  // Which account this is, always in sight: real money reads LIVE in red.
  const live = d?.env === 'live' || broker === 'wb' || both, where = d ? brokerLabel(d) : broker === 'wb' ? 'Webull LIVE' : 'TradeStation';
  // Short on screen (owner, 10 Dec 2026: "label it TS and WB", "this can be smaller"); the full name stays in the hover.
  // Both mode reads "TS+WB LIVE" alone; each account then gets its own line below (owner, 10 Dec 2026: "both are selected but it show WB live").
  const short = both ? 'TS+WB LIVE' : where.replace('TradeStation', 'TS').replace('Webull', 'WB').replace(' practice', ' SIM');
  const head = (
    <h3 title={live ? `${broker === 'wb' ? 'Webull' : 'TradeStation'} live account: real money` : 'Simulated money'} className="mb-1 flex shrink-0 items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--faint)]">
      Trade<span title={both ? 'Hotkeys go to TradeStation AND Webull: real money at both' : `${where}${d?.acctTail ? ` ··${d.acctTail}` : ''}`} className={`whitespace-nowrap text-[9px] tracking-[0.08em] ${live ? 'rounded bg-[var(--down)] px-1 leading-[14px] text-white' : ''}`}>{live ? short : `· ${short}`}{!both && d?.acctTail ? ` ··${d.acctTail}` : ''}</span>
      {onBroker && !fixture && (
        <span className={`ml-auto flex normal-case tracking-normal ${ask ? 'gap-2' : 'overflow-hidden rounded border border-[var(--line)]'}`} title="This chart tab's broker. Each tab keeps its own.">
          {(bothOk ? ['ts', 'wb', 'both'] as const : ['ts', 'wb'] as const).map(b => (
            <button key={b} onClick={() => onBroker(b)} title={b === 'ts' ? 'TradeStation · Ctrl-1' : b === 'wb' ? 'Webull · Ctrl-2' : 'Both: ⇧B ⇧S ⇧F ⇧P ⇧T go to TradeStation AND Webull, each with its own ⇧Q shares · Ctrl-3'}
              className={`${ask ? `w-16 py-1.5 text-[12px] rounded-md border ${tabB === b ? 'border-transparent' : 'border-[var(--line2)] bg-[var(--raise)]'}` : 'px-1.5 py-px text-[10px]'} font-medium ${tabB === b ? (b === 'both' ? 'bg-[var(--down)] text-white' : 'bg-[var(--accent)] text-white') : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>
              {b === 'ts' ? 'TS' : b === 'wb' ? 'WB' : 'TS+WB'}
            </button>
          ))}
        </span>
      )}
    </h3>
  );
  if (fixture) return <>{head}<p className="mb-2 text-[var(--muted)]">Trading is off in sample mode.</p></>;
  if (!d) return <>{head}<p className="text-[var(--muted)]">Loading the account…</p></>;
  if (d.broker === 'tradestation' && d.connected === false) return <>{head}<ConnectTradeStation env={d.env ?? 'sim'} onDone={load} /></>;
  if (!d.configured) return <>{head}<p className="text-[var(--muted)]">No broker is set up.</p></>;
  if (d.error && !d.account) return <>{head}<p className="text-[var(--down)]">{d.error}</p></>;

  /* Between the broker's reads (15 s) the account moves with each held stock's live price (owner, 3 Dec 2026: "this updates slow");
     every read puts the broker's own figure back. */
  const drift = (d.positions ?? []).reduce((sum, p) => {
    const tk = ticks[p.symbol];
    return tk && Date.now() - tk.at < 20_000 && p.last != null && p.qty ? sum + (tk.p - p.last) * p.qty : sum;
  }, 0);
  const a = { ...d.account!, equity: d.account!.equity != null ? Math.round((d.account!.equity + drift) * 100) / 100 : null };
  const dayPl = a.equity != null && a.lastEquity != null ? a.equity - a.lastEquity : null;
  const dayPct = dayPl != null && a.lastEquity ? (dayPl / a.lastEquity) * 100 : null;   // of yesterday's closing equity
  const orders = d.orders ?? [];
  const n = Number(qty);
  const needsLimit = type === 'limit' || type === 'stop_limit';
  const needsStop = type === 'stop' || type === 'stop_limit';
  const ext = !rth && type === 'limit';
  /* Close (= ⇧F flatten) for a row of the positions grid. Both mode: a TradeStation row also flattens Webull's position in that ticker. */
  const closePos = async (p: Pos) => {
    const here = p.symbol === sym;
                    /* Both mode (owner, 11 Dec 2026: "make the panel Close button flatten both"): this row is TradeStation's; Close also
                       flattens Webull's position in the same ticker, when it has one. */
                    const wbPos = both && wbSide?.b === 'wb' ? wbSide.pos.find(x => x.symbol === p.symbol && x.qty) : undefined;
                    if (ask && !(await ask(`Close ${p.symbol}${wbPos ? ' at both' : ''}?`, [
                      [wbPos ? 'TS shares' : 'Shares', `${Math.abs(p.qty ?? 0)} ${(p.qty ?? 0) < 0 ? 'short' : 'long'}`],
                      ...(wbPos ? [['WB shares', `${Math.abs(wbPos.qty)} ${wbPos.qty < 0 ? 'short' : 'long'}`] as [string, string]] : both ? [['WB shares', 'none seen yet (Webull is read every 15 s); flattens whatever it holds'] as [string, string]] : []),
                      ['Profit or loss', wbPos ? `TS ${signed(p.pl)} · WB ${signed(wbPos.pl)}` : signed(p.pl)], ['Also', 'cancels its open orders'],
                      ['Account', both ? 'TradeStation AND Webull' : where]], 'Close it', true))) return;
                    setClosing(c => new Set(c).add(p.symbol));
                    const body = JSON.stringify({ symbol: p.symbol, intent: 'flatten', price: here ? last ?? p.last : p.last });
                    try {
                      /* Both mode always sends to both (owner, 11 Dec 2026: Close in Both mode on the phone too): Webull's line is read every
                         15 s, so a fresh Webull fill may not be in it yet; a flatten where Webull holds nothing just says so. */
                      if (!both) await send({ method: 'POST', body }, '/api/admin/broker/hotkey', false);
                      else {
                        const one = (b: BrokerId) => brokerFetch(bq('/api/admin/broker/hotkey', b), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
                          .then(r => r.json().then(j => ({ ok: r.ok, m: String(j.message || j.error || (r.ok ? 'Done' : `Refused (${r.status})`)) }))).catch(() => ({ ok: false, m: 'network error' }));
                        const [t, w] = await Promise.all([one(broker), one('wb')]);
                        setNote({ ok: t.ok && w.ok, text: `TS: ${t.m}  ·  WB: ${w.m.replace(/^WEBULL · /, '')}` });
                        load(); setTimeout(load, 1500); kick();
                        window.dispatchEvent(new Event('ctt-broker-refresh'));
                      }
                    }
                    finally { setClosing(c => { const n = new Set(c); n.delete(p.symbol); return n; }); }
  };
  const blockedExt = !rth && type !== 'limit';
  const lim = Number(limit), stp = Number(stop);
  const ok = Number.isInteger(n) && n > 0 && (!needsLimit || lim > 0) && (!needsStop || stp > 0) && !blockedExt && !busy && !a.blocked;
  const estPx = needsLimit ? lim : last;
  const label = `${live ? 'LIVE · ' : ''}${side === 'buy' ? 'Buy' : 'Sell'} ${Number.isInteger(n) && n > 0 ? n : '…'} ${sym}`
    + (type === 'market' ? ' · market' : type === 'limit' ? ` · limit ${lim > 0 ? lim.toFixed(2) : '…'}` : type === 'stop' ? ` · stop ${stp > 0 ? stp.toFixed(2) : '…'}` : ` · stop ${stp > 0 ? stp.toFixed(2) : '…'} lmt ${lim > 0 ? lim.toFixed(2) : '…'}`)
    + (ext ? ' · ext' : '');
  const field = 'h-7 w-full rounded-md bg-[var(--raise)] border border-[var(--line)] px-2 text-[12px] tabular-nums outline-none focus:border-[var(--accent)]';

  /* The whole panel is pinned to the bottom of the column, the ticket last (owner, 2 Dec 2026: "always in the same
     spot"): every line under the Buy / Sell buttons keeps its height, and the orders scroll in their own box. */
  const ticket = (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      {/* Ticket */}
      <div className="space-y-1.5">
        <div className="grid grid-cols-2 gap-1 rounded-lg bg-[var(--raise)] p-0.5">
          {(['buy', 'sell'] as const).map(s => (
            <button key={s} onClick={() => setSide(s)}
              className={`h-7 rounded-md text-[12px] font-semibold ${side === s ? (s === 'buy' ? 'bg-[var(--up)] text-white' : 'bg-[var(--down)] text-white') : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>{s === 'buy' ? 'Buy' : 'Sell'}</button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Shares</span>
            <input data-hotkeys="pass" inputMode="numeric" value={qty} onChange={e => setQty(e.target.value.replace(/[^0-9]/g, ''))} placeholder="0" className={field} /></label>
          <label className="block"><span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Type</span>
            <select data-hotkeys="pass" value={type} onChange={e => setType(e.target.value as OrderType)} className={field}>
              <option value="limit">Limit</option><option value="market">Market</option><option value="stop">Stop</option><option value="stop_limit">Stop limit</option>
            </select></label>
          {needsStop && <label className="block"><span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Stop</span>
            <input data-hotkeys="pass" inputMode="decimal" value={stop} onChange={e => setStop(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0.00" className={field} /></label>}
          {needsLimit && <label className="block"><span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Limit</span>
            <input data-hotkeys="pass" inputMode="decimal" value={limit} onChange={e => setLimit(e.target.value.replace(/[^0-9.]/g, ''))} placeholder="0.00" className={field} /></label>}
          <label className="block"><span className="text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Time</span>
            <select data-hotkeys="pass" value={ext ? 'day' : tif} disabled={ext} onChange={e => setTif(e.target.value as 'day' | 'gtc')} className={field}>
              <option value="day">Day</option><option value="gtc">GTC</option>
            </select></label>
        </div>
        <div className="flex items-baseline justify-between text-[11px] text-[var(--muted)] tabular-nums">
          <span>{estPx && Number.isInteger(n) && n > 0 ? `≈ ${money(estPx * n, 0)}` : ' '}</span>
          <span>{blockedExt ? 'Outside regular hours: limit orders only' : ext ? 'Extended hours (day limit)' : ''}</span>
        </div>
        <button disabled={!ok} onClick={async () => {
          if (ask && !(await ask(`${side === 'buy' ? 'Buy' : 'Sell'} ${n} ${sym}?`, [
            ['Order', type === 'market' ? 'Market' : type === 'limit' ? `Limit ${lim.toFixed(2)}` : type === 'stop' ? `Stop ${stp.toFixed(2)}` : `Stop ${stp.toFixed(2)}, limit ${lim.toFixed(2)}`],
            ['About', estPx ? money(estPx * n, 0) : '—'], ['Good for', ext ? 'Today, extended hours' : tif === 'day' ? 'Today' : 'Until canceled'], ['Account', where],
          ], 'Send', side === 'sell'))) return;
          const sent = await send({ method: 'POST', body: JSON.stringify({ symbol: sym, side, qty: n, type, limit: needsLimit ? lim : undefined, stop: needsStop ? stp : undefined, tif: ext ? 'day' : tif, ext }) });
          if (sent) setQty('');
        }}
          className={`w-full h-8 rounded-lg text-[12px] font-semibold text-white disabled:opacity-40 ${side === 'buy' ? 'bg-[var(--up)]' : 'bg-[var(--down)]'}`}>{label}</button>
        {/* Always one line, so a message never moves the ticket; the whole of it on hover. */}
        <p className="h-[16px] truncate text-[11px] leading-[16px]" title={note?.text} style={{ color: note?.ok ? 'var(--up)' : 'var(--down)' }}>{note?.text}</p>
      </div>

      {/* Hotkeys: not on the phone, which has no keyboard (owner, 2 Dec 2026). */}
      {!ask && <div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
        <label className="flex items-center gap-1.5"><span className="whitespace-nowrap text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Hotkey shares</span>
          <input data-hotkeys="pass" inputMode="numeric" value={hotQty} placeholder="0"
            onChange={e => { const v = e.target.value.replace(/[^0-9]/g, ''); keepQty(sym, v.slice(0, 6)); bumpQty(x => x + 1); }}
            className="h-7 w-16 rounded-md bg-[var(--raise)] border border-[var(--line)] px-2 text-right text-[12px] tabular-nums outline-none focus:border-[var(--accent)]" /></label>
        <button onClick={() => { const v = !limitMode; setLimitMode(v); try { localStorage.setItem('ctt_trade_limit', v ? '1' : '0'); } catch { /* storage off */ } }}
          title="⇧L — limit mode: ⇧B / ⇧S send limits from the last price (buys up to 0.2% above, sells 0.05% below, min 1¢) instead of market orders. Outside regular hours they are always limits priced that way."
          className={`h-6 px-1.5 rounded-md text-[10px] font-semibold tracking-[0.06em] ${limitMode ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--raise)] text-[var(--faint)]'}`}>{limitMode ? 'LMT' : 'MKT'}</button>
        {/* Peel 25 / 50 / 75 % of the active chart's position, then the stop again for the rest (owner, 19 Dec 2026). */}
        <span className="ml-auto flex gap-1">
          {[25, 50, 75].map((v, i) => (
            <button key={v} onClick={() => window.dispatchEvent(new CustomEvent('ctt-peel', { detail: v }))}
              title={`⇧${i + 1} — peel ${v}% of the active chart's position (rounded to 5 shares), then the stop again for the rest`}
              className="h-6 px-1.5 rounded-md bg-[var(--down)] text-[10px] font-semibold text-white opacity-90 hover:opacity-100">P{v}</button>
          ))}
        </span>
      </div>}
      {/* Open orders, every symbol: last, under the hotkeys (owner, 2 Dec 2026). Takes any spare room, so the slider moves the
          account and the ticket together ("slider should move both"). */}
      <div className="flex flex-1 flex-col">
          <div className="mb-1 text-[10px] uppercase tracking-[0.12em] text-[var(--faint)]">Open orders · {orders.length}</div>
          <div data-orders className="shrink-0 grow basis-[40px] space-y-0.5 overflow-y-auto overscroll-contain">
            {orders.length === 0 && <p className="text-[11px] text-[var(--muted)]">No open orders.</p>}
            {orders.map(o => (
              <div key={o.id} className="flex items-center gap-2 text-[11px] tabular-nums">
                <span className="font-semibold" style={{ color: o.side === 'buy' ? 'var(--up)' : 'var(--down)' }}>{o.side === 'buy' ? 'B' : 'S'}</span>
                <span className="font-semibold">{o.symbol}</span>
                <span className="text-[var(--muted)] truncate">{o.filled ? `${o.filled}/` : ''}{o.qty} · {o.type.replace('_', ' ')}{o.stop != null ? ` ${o.stop}` : ''}{o.limit != null ? ` ${o.limit}` : ''}{o.ext ? ' · ext' : ''} · {o.status.replace('_', ' ')}</span>
                {/* Already cancelled on our side; Alpaca hasn't finished it (two after-hours sells sent after 8 pm on 1 Dec sat
                    like this all of 2 Dec). Another cancel does nothing, so no × — say so instead. */}
                {o.status === 'pending_cancel'
                  ? <span className="ml-auto shrink-0 text-[10px] text-[var(--faint)]" title="Cancel already sent — Alpaca hasn't finished it and won't take another. It still holds the shares. A day order expires at the end of its day; resetting the paper account in Alpaca's dashboard clears it at once.">stuck at Alpaca</span>
                  : <button disabled={busy} onClick={async () => { if (ask && !(await ask(`Cancel this ${o.symbol} order?`, [['Order', `${o.side === 'buy' ? 'Buy' : 'Sell'} ${o.qty ?? ''} ${o.type.replace('_', ' ')}`], ['Account', where]], 'Cancel order', true))) return; send({ method: 'DELETE' }, `/api/admin/broker?id=${o.id}`); }} title="Cancel this order"
                  className="ml-auto w-5 h-5 grid place-items-center rounded text-[var(--faint)] hover:text-[var(--down)] hover:bg-[var(--raise)] disabled:opacity-40">×</button>}
              </div>
            ))}
          </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {head}
      {live && !d.maxOrderUsd && <p className="shrink-0 text-[11px] text-[var(--down)]">Opening orders are off: {d.broker === 'webull' ? 'WEBULL_MAX_ORDER_USD' : 'TS_MAX_ORDER_USD'} is not set.</p>}
      {/* On a short window this part scrolls, never the ticket under it. */}
      <div className="min-h-0 shrink space-y-2 overflow-y-auto overscroll-contain">
      {/* Account */}
      <div className="grid grid-cols-2 gap-1.5">
        {([
          ['Equity', money(a.equity, 0), undefined, undefined],
          ['Buying pwr', money(a.buyingPower, 0), undefined, undefined],
          ['Day P&L', signed(dayPl), tone(dayPl), 'Equity now minus equity at the last close'],
          ['Day P&L %', dayPct == null ? '—' : `${dayPct >= 0 ? '+' : '−'}${Math.abs(dayPct).toFixed(2)}%`, tone(dayPct), "Today's P&L as a percent of equity at the last close"],
        ] as const).map(([label, value, color, tip]) => (
          <div key={label} title={tip} className="min-w-0 rounded-lg bg-[var(--raise)] px-2.5 py-[5px]">
            <div className="text-[10px] uppercase leading-[13px] tracking-[0.12em] text-[var(--faint)]">{label}</div>
            <div className="truncate text-[12px] font-semibold leading-[17px] tabular-nums" style={{ color }}>{value}</div>
          </div>
        ))}
      </div>
      <EquityLine equity={a.equity} lastClose={a.lastEquity} />


      </div>
      <div data-ticket className="flex shrink-0 grow flex-col">{ticket}</div>
      {(() => {
        /* Positions, one grid at the bottom of the panel, the same on TradeStation, Webull and Both (owner, 14 Dec 2026: "it should be
           like that for all three"; spacing "as equal as possible", not bold, account digits dropped). One line per position: broker,
           account value (first line only; not on the phone, its Equity tile has it), ticker (click to chart), shares, average, P&L, its working order (a stop is the amber price, "Stop" in the hover), Close.
           Flat → "flat". Both: TradeStation's lines, then Webull's from its 15-second read (Webull's line shows no orders). */
        type Line = { key: string; tag: string; color: string; equity: string | null; p: Pos | null; title: string; stop: Ord[]; onClose?: () => void };
        const tick = (raw: Pos): Pos => {
          const tk = ticks[raw.symbol];
          return tk && Date.now() - tk.at < 20_000 && raw.avg != null && raw.qty
            ? { ...raw, last: tk.p, value: tk.p * raw.qty, pl: (tk.p - raw.avg) * raw.qty, plPct: raw.avg ? ((tk.p - raw.avg) * raw.qty) / (raw.avg * Math.abs(raw.qty)) * 100 : raw.plPct } : raw;
        };
        const mine = d.broker === 'webull' ? { tag: 'WB', color: 'text-[var(--warn)]' } : d.broker === 'tradestation' ? { tag: 'TS', color: 'text-[var(--accent)]' } : { tag: 'PA', color: 'text-[var(--muted)]' };
        const lines: Line[] = [];
        const held = (d.positions ?? []).filter(x => x.qty);
        (held.length ? held : [null]).forEach((raw, i) => lines.push({
          key: `a${raw?.symbol ?? ''}`, ...mine, equity: i ? null : money(a.equity, 0), p: raw ? tick(raw) : null, title: where,
          stop: raw ? orders.filter(o => o.symbol === raw.symbol) : [], onClose: raw ? () => { void closePos(raw); } : undefined,
        }));
        // The other account: always listed, "flat" when it holds nothing (owner, 14 Dec 2026: "this should always show both accounts").
        const sideB = wbSide && wbSide.b !== (d.broker === 'webull' ? 'wb' : 'ts') ? wbSide : null;
        const oHeld = (sideB?.pos ?? []).filter(x => x.qty);
        const oName = other === 'wb' ? 'Webull' : 'TradeStation', oKey = other;
        {
          (oHeld.length ? oHeld : [null]).forEach((x, i) => lines.push({
            key: `w${x?.symbol ?? ''}`, tag: other === 'wb' ? 'WB' : 'TS', color: other === 'wb' ? 'text-[var(--warn)]' : 'text-[var(--accent)]', equity: i ? null : sideB ? money(sideB.equity, 0) : '…',
            p: x ? tick({ symbol: x.symbol, qty: x.qty, side: x.qty < 0 ? 'short' : 'long', avg: x.avg, last: null, value: null, pl: x.pl, plPct: null, dayPl: null }) : null,
            title: `${oName}, read every 15 s. Close here flattens ${oName} only.`, stop: x ? (sideB?.orders ?? []).filter(o => o.symbol === x.symbol) : [],
            onClose: x ? () => {
              void (async () => {
                if (ask && !(await ask(`Close ${x.symbol} at ${oName}?`, [['Shares', `${Math.abs(x.qty)} ${x.qty < 0 ? 'short' : 'long'}`], ['Profit or loss', signed(x.pl)], ['Also', 'cancels its open orders'], ['Account', `${oName} LIVE`]], 'Close it', true))) return;
                setClosing(c => new Set(c).add(`${oKey}:${x.symbol}`));
                try {
                  const r = await brokerFetch(bq('/api/admin/broker/hotkey', other), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: x.symbol, intent: 'flatten', price: x.symbol === sym ? last : null }) });
                  const j = await r.json().catch(() => ({}));
                  setNote({ ok: r.ok, text: `${other === 'wb' ? 'WB' : 'TS'}: ${String(j.message || j.error || (r.ok ? 'Done' : `Refused (${r.status})`)).replace(/^WEBULL · /, '')}` });
                  window.dispatchEvent(new Event('ctt-broker-refresh'));
                } finally { setClosing(c => { const n = new Set(c); n.delete(`${oKey}:${x.symbol}`); return n; }); }
              })();
            } : undefined,
          }));
        }
        return <>
          <div className={`shrink-0 grid ${ask ? 'grid-cols-[repeat(7,auto)]' : 'grid-cols-[repeat(8,auto)]'} justify-between gap-x-1.5 gap-y-1 mb-2 overflow-x-auto text-[11px] font-light text-[var(--text)] tabular-nums whitespace-nowrap`}>
            {lines.map(l => {
              const p = l.p, busyK = l.key.startsWith('w') ? `${other}:${p?.symbol}` : p?.symbol ?? '';
              return (
                <div key={l.key} title={l.title} className="col-span-full grid grid-cols-subgrid items-center rounded bg-[var(--raise)] px-1.5 py-0.5">
                  <span className={l.color}>{l.equity != null ? l.tag : ''}</span>
                  {!ask && <span>{l.equity ?? ''}</span>}
                  {p ? <>
                    <button onClick={() => onPick?.(p.symbol)} title={`Chart ${p.symbol}`} className="text-left hover:underline">{p.symbol}</button>
                    <span title={p.value != null ? `Market value ${money(Math.abs(p.value), 0)}` : undefined}>{(p.qty ?? 0) < 0 ? 'S' : 'L'} {Math.abs(p.qty ?? 0).toLocaleString()}</span>
                    <span>{p.avg != null ? `@ ${p.avg.toFixed(2)}` : ''}</span>
                    {/* The position's dollar value at the live price, in orange (owner, 14 Dec 2026: "this needs to show $ amount of position", "make that amount orange"). */}
                    <span className="text-[var(--warn)]">{(() => { const v = p.value ?? (p.avg != null && p.qty ? p.avg * p.qty : null); return v != null ? money(Math.abs(v), 0) : ''; })()}</span>
                    <span style={{ color: tone(p.pl) }} title={p.plPct != null ? `${p.plPct >= 0 ? '+' : ''}${p.plPct.toFixed(1)}%` : undefined}>{p.pl != null ? money(p.pl) : ''}</span>
                    {l.onClose ? <button disabled={closing.has(busyK)} onClick={l.onClose} title={`Close ${p.symbol} (⇧F): cancel its open orders and flatten the position`} aria-label={`Close ${p.symbol}`}
                      // A × like the open-orders row (owner, 14 Dec 2026): the word "Close" pushed past the panel's edge.
                      className="px-1 rounded text-[var(--down)] opacity-80 hover:opacity-100 hover:bg-[var(--panel)] disabled:opacity-40">{closing.has(busyK) ? '…' : '×'}</button> : <span />}
                  </> : <span className="col-span-6 text-[var(--muted)]">{l.equity === '…' ? '' : 'flat'}</span>}
                </div>
              );
            })}
          </div>
        </>;
      })()}
    </div>
  );
}

/** Which account, in words: real money says LIVE. */
function brokerLabel(j: { broker?: string; env?: string }): string {
  if (j.broker === 'webull') return 'Webull LIVE';
  if (j.broker === 'tradestation') return j.env === 'live' ? 'TradeStation LIVE' : 'TradeStation practice';
  return 'Alpaca paper';
}
