'use client';

/* components/chart/ConnectTradeStation.tsx — signs the Trade panel in to TradeStation (owner, 2 Dec 2026). The sign-in
 * happens on TradeStation's own page; the owner pastes back the address it ends on. No password ever comes here. */

import React, { useState } from 'react';

export default function ConnectTradeStation({ env, onDone, depth, options }: { env: string; onDone: () => void; depth?: boolean; options?: boolean }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const connect = async () => {
    setBusy(true); setErr('');
    try {
      const r = await fetch('/api/admin/broker/ts/connect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { setUrl(''); onDone(); } else setErr(j.error || 'Could not connect');
    } catch { setErr('Could not reach the server'); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 pb-2">
      {!depth && <p className="text-[var(--muted)]">TradeStation ({env === 'live' ? 'LIVE, real money' : 'practice account'}) is not connected.</p>}
      <ol className="list-decimal space-y-1 pl-4 text-[var(--muted)]">
        <li><a href={`/api/admin/broker/ts/login${options ? '?options=1' : ''}`} target="_blank" rel="noopener noreferrer" className="text-[var(--accent)] hover:underline">Open TradeStation sign-in</a> and sign in.</li>
        <li>You land on a page that won&apos;t load. That&apos;s expected. Copy its whole address.</li>
        <li>Paste it here within a minute or so:</li>
      </ol>
      <div className="flex gap-1.5">
        <input value={url} onChange={e => setUrl(e.target.value)} placeholder="http://localhost:31022/?code=…" autoComplete="off" spellCheck={false}
          className="h-7 min-w-0 flex-1 rounded-md border border-[var(--line)] bg-[var(--raise)] px-2 text-[11px] outline-none focus:border-[var(--accent)]" />
        <button onClick={connect} disabled={busy || !url.trim()} className="h-7 rounded-md bg-[var(--accent)] px-2.5 text-[11px] font-semibold text-white disabled:opacity-40">{busy ? 'Connecting…' : 'Connect'}</button>
      </div>
      {err && <p className="text-[11px] text-[var(--down)]">{err}</p>}
    </div>
  );
}
