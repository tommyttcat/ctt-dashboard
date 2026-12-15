'use client';

/* components/phone/PhoneNews.tsx — the phone's News tab (owner, 15 Dec 2026: "also need a news tab"; both, two sections):
 * the charted ticker's headlines, press releases and analyst moves (api/admin/chart/news, the desktop CTT panel's list), then
 * the market headlines (api/news, the /news page's feed). A ticker opens its chart; a headline opens the story.
 *
 * Cost: fetched when the tab opens (again after 2 minutes away, or a new ticker) and on Refresh; no timer. api/news is
 * edge-cached 120 s and flat in users; the ticker list is the panel's route (4 FMP calls, browser-cached 5 minutes). */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { StreetItem } from '@/lib/news/street';

interface MarketItem { id: string; ticker: string; title: string; cleanHeadline?: string; url: string | null; publishedUtc: string; publisher?: string }

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};
const KIND: Record<StreetItem['kind'], string> = { news: '', pr: 'PR', grade: 'Rating', target: 'Target' };

function Head({ children }: { children: React.ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex items-center justify-between bg-[var(--bg)] px-4 pb-1.5 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--muted)]">{children}</div>
  );
}
function Row({ t, title, detail, url, when, by, tag, onPick }: { t: string; title: string; detail?: string | null; url: string | null; when: string; by?: string; tag?: string; onPick: (s: string) => void }) {
  return (
    <div className="flex gap-2.5 border-b border-[var(--line)] px-4 py-2.5">
      <button onClick={() => onPick(t)} className="h-6 shrink-0 rounded-md bg-[var(--raise)] px-1.5 text-[11px] font-semibold text-[var(--accent)]">{t}</button>
      <a href={url ?? undefined} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1 text-[13px] leading-[1.4]">
        <span className="line-clamp-3">{title}</span>
        {detail && <span className="mt-0.5 block text-[12px] text-[var(--muted)]">{detail}</span>}
        <span className="mt-0.5 block text-[11px] text-[var(--faint)]">{ago(when)}{by ? ` · ${by}` : ''}{tag ? ` · ${tag}` : ''}</span>
      </a>
    </div>
  );
}

export default function PhoneNews({ sym, active, fixture, onPick }: { sym: string; active: boolean; fixture: boolean; onPick: (s: string) => void }) {
  const [tk, setTk] = useState<{ s: string; items: StreetItem[] } | null>(null);
  const [mkt, setMkt] = useState<MarketItem[] | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef<{ s: string; at: number } | null>(null);

  const load = useCallback((force: boolean) => {
    if (fixture) { setTk({ s: sym, items: [] }); setMkt([]); return; }
    const l = last.current;
    if (!force && l && l.s === sym && Date.now() - l.at < 120_000) return;
    last.current = { s: sym, at: Date.now() };
    setBusy(true);
    const one = fetch(`/api/admin/chart/news?s=${encodeURIComponent(sym)}`).then(r => (r.ok ? r.json() : null))
      .then(j => setTk({ s: sym, items: Array.isArray(j?.items) ? [...(j.items as StreetItem[])].sort((a, b) => Date.parse(b.publishedUtc) - Date.parse(a.publishedUtc)) : [] }))
      .catch(() => setTk({ s: sym, items: [] }));
    const all = fetch('/api/news').then(r => (r.ok ? r.json() : null))
      .then(j => setMkt(Array.isArray(j?.results) ? j.results as MarketItem[] : []))
      .catch(() => setMkt(m => m ?? []));
    Promise.all([one, all]).finally(() => setBusy(false));
  }, [sym, fixture]);
  useEffect(() => { if (active) void Promise.resolve().then(() => load(false)); }, [active, load]);   // after the render, not inside the effect

  const mine = tk?.s === sym ? tk.items : null;

  return (
    <div className="pb-4">
      <Head>
        <span>{sym} news</span>
        <button onClick={() => load(true)} disabled={busy} className="h-7 rounded-md px-2 text-[12px] font-medium normal-case tracking-normal text-[var(--accent)] disabled:opacity-50">{busy ? 'Loading…' : 'Refresh'}</button>
      </Head>
      {mine == null ? <p className="px-4 py-3 text-[12px] text-[var(--muted)]">Loading…</p>
        : !mine.length ? <p className="px-4 py-3 text-[12px] text-[var(--muted)]">No news for {sym}.</p>
        : mine.slice(0, 15).map(it => <Row key={it.id} t={it.ticker || sym} title={it.title} detail={it.detail} url={it.url} when={it.publishedUtc} by={it.publisher} tag={KIND[it.kind] || undefined} onPick={onPick} />)}
      <Head><span>Market</span></Head>
      {mkt == null ? <p className="px-4 py-3 text-[12px] text-[var(--muted)]">Loading…</p>
        : !mkt.length ? <p className="px-4 py-3 text-[12px] text-[var(--muted)]">No market headlines.</p>
        : mkt.map(it => <Row key={it.id} t={it.ticker} title={it.cleanHeadline || it.title} url={it.url} when={it.publishedUtc} by={it.publisher} onPick={onPick} />)}
    </div>
  );
}
