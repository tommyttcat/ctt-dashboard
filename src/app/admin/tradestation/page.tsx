'use client';

/* app/admin/tradestation/page.tsx — signs in to TradeStation again with order-book access, then checks it (owner, 22 Dec 2026).
 * The Trade panel shows its sign-in only while disconnected. The current sign-in stays until this one succeeds. */

import React, { useState } from 'react';
import ConnectTradeStation from '@/components/chart/ConnectTradeStation';

const VARS = { '--muted': '#a1a1aa', '--accent': '#3b82f6', '--line': '#3f3f46', '--raise': '#18181b', '--down': '#ef4444' } as React.CSSProperties;

export default function Page() {
  const [msg, setMsg] = useState(''), [opt, setOpt] = useState<string[]>([]), [busy, setBusy] = useState(false);
  // Options and what GEX needs (owner, 23 Dec 2026), one ticker after the other so only one stream is open.
  const options = async () => {
    setBusy(true); setOpt(['Checking, up to 20 seconds…']);
    const out: string[] = [];
    for (const s of ['QQQ', 'SOXL']) {
      try { const j = await (await fetch(`/api/admin/broker/options?s=${s}`, { cache: 'no-store' })).json(); out.push(j.verdict || `${s}: ${j.error || 'the check did not finish.'}`); }
      catch { out.push(`${s}: the check did not finish. Try again.`); }
      setOpt([...out]);
    }
    setBusy(false);
  };
  const check = async () => {
    setMsg('Connected. Checking the order book…');
    try {
      const j = await (await fetch('/api/admin/broker/depth?s=SOXL', { cache: 'no-store' })).json();
      setMsg(j.depth ? `Order book works: ${j.bids.levels} buy and ${j.asks.levels} sell prices for SOXL, ${j.bids.furthest} to ${j.asks.furthest}. Second feed: ${j.quotes?.depth ? `${j.quotes.bids.levels} buy and ${j.quotes.asks.levels} sell prices, ${j.quotes.bids.furthest} to ${j.quotes.asks.furthest}` : `nothing (${j.quotes?.error || 'no answer'})`}.` : `No order book: ${j.error || 'nothing arrived. Try while the market is open.'}`);
    } catch { setMsg('Connected, but the check did not finish. Try again.'); }
  };
  return (
    <main style={VARS} className="mx-auto min-h-screen max-w-md space-y-3 bg-black p-5 text-[13px] text-zinc-100">
      <h1 className="text-base font-semibold">TradeStation order book</h1>
      <p className="text-[var(--muted)]">Sign in once more so TapeDeck may read the order book and options. Your current connection stays until this one works.</p>
      <ConnectTradeStation env="live" depth options onDone={check} />
      <button onClick={check} className="text-[12px] text-[var(--accent)] hover:underline">Check again</button>
      {msg && <p role="status" className="break-words">{msg}</p>}
      <h2 className="border-t border-[var(--line)] pt-4 text-base font-semibold">TradeStation options and GEX</h2>
      <p className="text-[var(--muted)]">Checks whether options come through with the open interest and gamma GEX needs. It only reads data and can&apos;t place an order. Use it while the market is open.</p>
      <button onClick={options} disabled={busy} className="min-h-10 rounded bg-[var(--accent)] px-4 text-[13px] font-medium text-white disabled:opacity-50">Check options</button>
      <div role="status" className="space-y-1">{opt.map(l => <p key={l} className="break-words">{l}</p>)}</div>
    </main>
  );
}
