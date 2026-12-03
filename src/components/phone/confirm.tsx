'use client';

/* components/phone/confirm.tsx — the phone app's "are you sure?" sheet (owner, 2 Dec 2026). Nothing that trades is sent from the
 * phone until its button is tapped. ask() answers true only for that tap; anything else (Cancel, a tap outside, a second ask) is
 * false. The button wakes up after 0.4 s, so the second half of a double tap can't confirm by accident. */

import React, { useEffect, useState } from 'react';

type Ask = { title: string; lines: [string, string][]; yes: string; danger: boolean; done: (v: boolean) => void };
let show: ((a: Ask | null) => void) | null = null;
let open: Ask | null = null;

export function ask(title: string, lines: [string, string][], yes: string, danger: boolean): Promise<boolean> {
  if (!show) return Promise.resolve(false);   // no sheet on screen: never send
  open?.done(false);
  return new Promise(res => {
    const a: Ask = { title, lines, yes, danger, done: v => { if (open === a) { open = null; show?.(null); } res(v); } };
    open = a; show!(a);
  });
}

export function ConfirmHost() {
  const [a, setA] = useState<Ask | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => { show = setA; return () => { show = null; open?.done(false); open = null; }; }, []);
  useEffect(() => { setReady(false); if (!a) return; const t = setTimeout(() => setReady(true), 400); return () => clearTimeout(t); }, [a]);
  if (!a) return null;
  return (
    <div className="absolute inset-0 z-[90] flex items-end bg-black/60" onClick={() => a.done(false)}>
      <div role="dialog" aria-label={a.title} onClick={e => e.stopPropagation()} className="w-full rounded-t-2xl border-t border-[var(--line2)] bg-[var(--panel)] px-4 pt-4 text-[14px]" style={{ paddingBottom: 'calc(16px + env(safe-area-inset-bottom))' }}>
        <div className="mb-2 text-[17px] font-semibold">{a.title}</div>
        {a.lines.map(([k, v]) => <div key={k} className="flex justify-between gap-4 py-1 tabular-nums"><span className="text-[var(--muted)]">{k}</span><span className="text-right">{v}</span></div>)}
        <div className="mt-4 flex gap-3">
          <button onClick={() => a.done(false)} className="h-12 flex-1 rounded-xl border border-[var(--line2)] font-semibold">Not now</button>
          <button disabled={!ready} onClick={() => a.done(true)} className="h-12 flex-1 rounded-xl font-semibold text-white disabled:opacity-40" style={{ background: a.danger ? 'var(--down)' : 'var(--up)' }}>{a.yes}</button>
        </div>
      </div>
    </div>
  );
}
