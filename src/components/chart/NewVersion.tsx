'use client';

/* components/chart/NewVersion.tsx — "New version · tap to refresh" (owner, 3 Dec 2026: an open iPad kept running an old copy of
 * TapeDeck after a fix went out). `build` is the version this page was loaded from; the Trade panel's 15-second read carries the
 * version now live (event ctt-build), so it costs no call of its own. It never refreshes by itself: that stays the owner's tap. */
import React, { useEffect, useState } from 'react';

export default function NewVersion({ build }: { build: string }) {
  const [next, setNext] = useState('');
  const [hidden, setHidden] = useState('');
  useEffect(() => {
    if (!build) return;
    const on = (e: Event) => { const v = (e as CustomEvent<unknown>).detail; if (typeof v === 'string' && v) setNext(v === build ? '' : v); };
    window.addEventListener('ctt-build', on);
    return () => window.removeEventListener('ctt-build', on);
  }, [build]);
  if (!next || next === hidden) return null;
  return (
    <div className="fixed left-1/2 z-[85] flex -translate-x-1/2 items-center rounded-full border border-white/10 bg-[#1a2035] text-[13px] whitespace-nowrap text-slate-200 shadow-2xl bottom-[calc(64px+env(safe-area-inset-bottom))] md:bottom-[calc(44px+env(safe-area-inset-bottom))]">
      <button onClick={() => window.location.reload()} className="h-10 rounded-l-full pl-4 pr-2">New version · <b className="font-semibold text-white">tap to refresh</b></button>
      <button onClick={() => setHidden(next)} aria-label="Not now" className="grid h-10 w-10 place-items-center rounded-r-full text-slate-400">×</button>
    </div>
  );
}
