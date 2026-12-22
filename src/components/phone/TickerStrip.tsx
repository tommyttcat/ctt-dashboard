'use client';
/* components/phone/TickerStrip.tsx — BTCUSD, ETHUSD, QQQ and SPY across the top of the phone's Market tab
 * (owner, 21 Dec 2026: "can we add BTCUSD, ETHUSD QQQ AND SPX to the Market tab on the phone?").
 *
 *   - BTC / ETH: Coinbase's public ticker websocket, straight from the phone (the dashboard Scorecard does the same).
 *     Change is vs the 24-hour open. No Vercel call, no KV.
 *   - QQQ / SPY: /api/live-quotes?s=QQQ,SPY (Webull, one snapshot call; SPY in place of SPX, owner 21 Dec 2026), edge-cached 15 s, 0 KV, every 15 s
 *     through lib/poll, so a hidden tab asks nothing. One fixed sorted list, so every phone shares one cache entry.
 * Mounted only while the Market tab shows (PhoneApp), so the socket and the poll stop when it does.
 */
import { useEffect, useState } from 'react';
import { poll } from '@/lib/poll';

type Q = { price: number; pct: number };
const CELLS = [
  { id: 'BTC-USD', label: 'BTCUSD', dp: 0 },
  { id: 'ETH-USD', label: 'ETHUSD', dp: 2 },
  { id: 'QQQ', label: 'QQQ', dp: 2 },
  { id: 'SPY', label: 'SPY', dp: 2 },
] as const;
const SAMPLE: Record<string, Q> = { 'BTC-USD': { price: 45024.4, pct: -2.97 }, 'ETH-USD': { price: 1487.27, pct: -3.43 }, QQQ: { price: 612.48, pct: 0.71 }, SPY: { price: 731.3, pct: 0.54 } };

export default function TickerStrip({ fixture = false }: { fixture?: boolean }) {
  const [q, setQ] = useState<Record<string, Q>>(fixture ? SAMPLE : {});

  // Crypto: Coinbase websocket, reconnects after a drop while mounted.
  useEffect(() => {
    if (fixture) return;
    let alive = true, ws: WebSocket | null = null, retry: ReturnType<typeof setTimeout> | null = null;
    const open = () => {
      ws = new WebSocket('wss://ws-feed.exchange.coinbase.com');
      ws.onopen = () => ws?.send(JSON.stringify({ type: 'subscribe', product_ids: ['BTC-USD', 'ETH-USD'], channels: ['ticker'] }));
      ws.onmessage = e => {
        try {
          const m = JSON.parse(e.data);
          const price = Number(m?.price), open24 = Number(m?.open_24h);
          if (m?.type !== 'ticker' || !(price > 0)) return;
          setQ(p => ({ ...p, [m.product_id]: { price, pct: open24 > 0 ? ((price - open24) / open24) * 100 : 0 } }));
        } catch { /* skip */ }
      };
      ws.onclose = () => { if (alive) retry = setTimeout(open, 3000); };
    };
    open();
    return () => { alive = false; if (retry) clearTimeout(retry); ws?.close(); };
  }, [fixture]);

  // QQQ / SPY: the shared live-quotes route.
  useEffect(() => {
    if (fixture) return;
    let alive = true;
    const load = () => fetch('/api/live-quotes?s=QQQ,SPY').then(r => (r.ok ? r.json() : null)).then(j => {
      if (!alive || !j?.quotes) return;
      const next: Record<string, Q> = {};
      for (const s of ['QQQ', 'SPY']) { const x = j.quotes[s]; if (x && x.price > 0) next[s] = { price: x.price, pct: x.pct }; }
      setQ(p => ({ ...p, ...next }));
    }).catch(() => {});
    load();
    const stop = poll(load, 15_000);
    return () => { alive = false; stop(); };
  }, [fixture]);

  return (
    <div className="grid grid-cols-4 border-b border-[var(--line)]">
      {CELLS.map(c => {
        const x = q[c.id];
        const tone = !x ? 'var(--faint)' : x.pct > 0 ? 'var(--up)' : x.pct < 0 ? 'var(--down)' : 'var(--muted)';
        return (
          <div key={c.id} className="min-w-0 px-1.5 py-1.5 text-center">
            <div className="text-[9px] uppercase tracking-[0.04em] text-[var(--muted)]">{c.label}</div>
            <div className="truncate text-[13px] font-medium tabular-nums">{x ? x.price.toLocaleString('en-US', { minimumFractionDigits: c.dp, maximumFractionDigits: c.dp }) : '—'}</div>
            <div className="text-[11px] tabular-nums" style={{ color: tone }}>{x ? `${x.pct > 0 ? '+' : ''}${x.pct.toFixed(2)}%` : '—'}</div>
          </div>
        );
      })}
    </div>
  );
}
