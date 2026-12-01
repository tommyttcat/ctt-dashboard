'use client';

/* components/chart/TradeBar.tsx — buy / sell / flatten on the CTT chart (owner, 1 Dec 2026).
 *
 * TradeStation (lib/broker/tradestation): buys limit at the ask, sells at the bid, a fixed share count
 * per press (set here, remembered in this browser); flatten exits the whole position with a
 * marketable limit after cancelling the symbol's working orders. SIM unless the server runs TS_ENV=live
 * (the badge says which). Hotkeys ⌥⇧B / ⌥⇧S / ⌥⇧F fire at once — no confirm — on the active chart's
 * ticker; Option+Shift so typing a ticker with Shift held can never send an order.
 *
 * Position: polled every 10 s in market hours (60 s otherwise) while connected — owner-only.
 */

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useState } from 'react';
import { poll, pollMs } from '@/lib/poll';

type Status = { configured: boolean; connected: boolean; env: 'sim' | 'live'; account: string | null; position: { qty: number; avg: number | null; pnl: number | null } | null; error: string | null };
export type Intent = 'buy' | 'sell' | 'flatten';
export interface TradeHandle { send(intent: Intent): void }

const QTY_KEY = 'ctt_trade_qty';

const TradeBar = forwardRef<TradeHandle, { sym: string; fixture: boolean; onNote: (msg: string) => void }>(function TradeBar({ sym, fixture, onNote }, ref) {
  const [st, setSt] = useState<Status | null>(null);
  const [qty, setQty] = useState(100);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const v = Number(localStorage.getItem(QTY_KEY)); if (v > 0) setQty(v); }, []);

  const load = useCallback(() => {
    if (fixture) { setSt({ configured: true, connected: true, env: 'sim', account: 'SIM-DEMO', position: { qty: 0, avg: null, pnl: null }, error: null }); return Promise.resolve(); }
    return fetch(`/api/admin/broker/status?s=${encodeURIComponent(sym)}`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(j => { if (j) setSt(j); }).catch(() => {});
  }, [sym, fixture]);
  useEffect(() => {
    load();
    if (fixture) return;
    return poll(load, pollMs.marketHours(10_000, 60_000));
  }, [load, fixture]);
  // Back from TradeStation's sign-in: say how it went.
  useEffect(() => {
    const b = new URLSearchParams(window.location.search).get('broker');
    if (b) onNote(b === 'connected' ? 'TradeStation connected' : 'TradeStation sign-in failed — try Connect again');
  }, [onNote]);

  const send = useCallback(async (intent: Intent) => {
    if (busy) return;
    if (!st?.connected) { onNote(st?.configured ? 'Connect TradeStation first' : 'TradeStation is not set up yet'); return; }
    if (fixture) { onNote(`Sample mode · ${intent} ${intent === 'flatten' ? '' : qty + ' '}${sym} (not sent)`); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/admin/broker/order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ s: sym, intent, qty }) });
      const j = await r.json().catch(() => ({}));
      onNote(j.message || j.error || `Order failed (${r.status})`);
    } catch {
      onNote('Order not sent — network error');
    } finally {
      setBusy(false);
      load();
    }
  }, [busy, st, fixture, qty, sym, onNote, load]);
  useImperativeHandle(ref, () => ({ send }), [send]);

  if (!st) return null;
  if (!st.configured) return null;   // nothing to show until the API key is in the environment
  if (!st.connected) {
    return (
      <a href="/api/admin/broker/ts/login" title={st.error ?? 'Sign in to TradeStation to trade from the chart'}
        className="ml-2 px-2.5 h-7 grid place-items-center rounded-lg text-[12px] text-[var(--muted)] hover:text-[var(--text)] bg-[var(--raise)]">Connect TradeStation</a>
    );
  }
  const p = st.position;
  return (
    <div className="ml-2 flex items-center gap-1.5 text-[12px] tabular-nums">
      <span title={st.env === 'live' ? `LIVE account ${st.account}` : `TradeStation SIM (paper) account ${st.account}`}
        className={`px-1.5 h-5 grid place-items-center rounded text-[10px] font-semibold tracking-[0.08em] ${st.env === 'live' ? 'bg-[var(--down)] text-white' : 'bg-[var(--raise)] text-[var(--muted)]'}`}>{st.env === 'live' ? 'LIVE' : 'SIM'}</span>
      <input aria-label="Shares per order" title="Shares per buy / sell" type="number" min={1} value={qty}
        onChange={e => { const v = Math.max(1, Math.floor(Number(e.target.value) || 1)); setQty(v); localStorage.setItem(QTY_KEY, String(v)); }}
        className="w-16 h-7 rounded-lg bg-[var(--raise)] px-2 text-right outline-none focus:ring-1 focus:ring-[var(--accent)]" />
      <button disabled={busy} onClick={() => send('buy')} title={`Buy ${qty} at the ask  ·  ⌥⇧B`} className="px-2.5 h-7 rounded-lg font-medium text-white bg-[#2b5bf9] hover:brightness-110 disabled:opacity-50">Buy</button>
      <button disabled={busy} onClick={() => send('sell')} title={`Sell / short ${qty} at the bid  ·  ⌥⇧S`} className="px-2.5 h-7 rounded-lg font-medium text-white bg-[var(--down)] hover:brightness-110 disabled:opacity-50">Sell</button>
      <button disabled={busy} onClick={() => send('flatten')} title="Close the whole position  ·  ⌥⇧F" className="px-2.5 h-7 rounded-lg font-medium bg-[var(--raise)] hover:text-[var(--accent)] disabled:opacity-50">Flat</button>
      <span className="ml-1 min-w-[96px]" title={st.error ?? undefined}>
        {st.error ? <span className="text-[var(--warn)]">TS error</span>
          : !p || p.qty === 0 ? <span className="text-[var(--faint)]">Flat</span>
          : <>
              <span className={p.qty > 0 ? 'text-[var(--up)]' : 'text-[var(--down)]'}>{p.qty > 0 ? '+' : ''}{p.qty}</span>
              {p.avg != null && <span className="text-[var(--muted)]"> @ {p.avg.toFixed(2)}</span>}
              {p.pnl != null && <span style={{ color: p.pnl >= 0 ? 'var(--up)' : 'var(--down)' }}> {p.pnl >= 0 ? '+' : '−'}${Math.abs(p.pnl).toFixed(0)}</span>}
            </>}
      </span>
    </div>
  );
});

export default TradeBar;
