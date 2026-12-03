'use client';

/* A crash on TapeDeck reloads the page by itself (owner, 3 Dec 2026: the iPad "keeps going to a reload page"), at most three times in
   two minutes; after that it says what went wrong. Charts, layout and trailing stops are kept in the browser. */
import { useEffect, useState } from 'react';
import { reportCrash } from '@/lib/chart/crashReport';

export default function TapeDeckError({ error }: { error: Error & { digest?: string } }) {
  const [stopped, setStopped] = useState(false);
  useEffect(() => {
    console.error('TapeDeck crashed', error);
    reportCrash('error', error.message, error.stack ?? '');
    let n: number[] = [];
    try { n = (JSON.parse(sessionStorage.getItem('td_reloads') ?? '[]') as number[]).filter(t => Date.now() - t < 120_000); } catch { /* storage off */ }
    if (n.length >= 3) { setStopped(true); return; }
    try { sessionStorage.setItem('td_reloads', JSON.stringify([...n, Date.now()])); } catch { setStopped(true); return; }
    const t = setTimeout(() => window.location.reload(), 600);
    return () => clearTimeout(t);
  }, [error]);
  return (
    <div className="fixed inset-0 z-[200] grid place-items-center bg-[#0b0f17] p-6 text-center text-[14px] text-slate-200">
      {stopped ? (
        <div className="max-w-md space-y-3">
          <p>TapeDeck stopped working. Your orders and positions at the broker are not affected.</p>
          <p className="break-words text-[12px] text-slate-400">{error.message.slice(0, 300)}</p>
          <button onClick={() => { try { sessionStorage.removeItem('td_reloads'); } catch { /* storage off */ } window.location.reload(); }} className="h-9 rounded-lg bg-white/10 px-4">Reload</button>
        </div>
      ) : <p>Reloading TapeDeck…</p>}
    </div>
  );
}
