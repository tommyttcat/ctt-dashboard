'use client';

/* components/chart/ColorBox.tsx — a colour swatch that opens a boxed palette (owner, 3 Dec 2026: "I want a boxed palette for this"),
 * in place of the browser's own gradient picker. Any other colour can be typed as a hex code. */

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GRAYS = ['#ffffff', '#d1d4dc', '#b2b5be', '#9598a1', '#787b86', '#5d606b', '#434651', '#2a2e39', '#131722', '#000000'];
const BASE = ['#f23645', '#ff9800', '#ffeb3b', '#4caf50', '#089981', '#00bcd4', '#2962ff', '#673ab7', '#9c27b0', '#e91e63'];
/** `k` of the way from a colour to white (k > 0) or black (k < 0). */
const mix = (hex: string, k: number) => `#${[1, 3, 5].map(i => { const v = parseInt(hex.slice(i, i + 2), 16); return Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k)).toString(16).padStart(2, '0'); }).join('')}`;
export const SWATCHES: string[][] = [GRAYS, BASE, ...[0.75, 0.5, 0.25, -0.25, -0.5, -0.7].map(k => BASE.map(c => mix(c, k)))];
const W = 262, H = 258;

export default function ColorBox({ value, onChange, label }: { value: string; onChange: (hex: string) => void; label: string }) {
  const btn = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const [hex, setHex] = useState(value);
  const cur = value.toLowerCase(), open = at != null;
  const place = () => {
    const r = btn.current!.getBoundingClientRect();
    return { x: Math.max(8, Math.min(r.left, window.innerWidth - W - 8)), y: r.bottom + 6 + H > window.innerHeight - 8 ? Math.max(8, r.top - H - 6) : r.bottom + 6 };
  };
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { const t = e.target as Node; if (!pop.current?.contains(t) && !btn.current?.contains(t)) setAt(null); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setAt(null); } };
    const shut = (e: Event) => { if (!pop.current?.contains(e.target as Node)) setAt(null); };
    window.addEventListener('pointerdown', out, true); window.addEventListener('keydown', key, true);
    window.addEventListener('scroll', shut, true); window.addEventListener('resize', shut);
    return () => { window.removeEventListener('pointerdown', out, true); window.removeEventListener('keydown', key, true); window.removeEventListener('scroll', shut, true); window.removeEventListener('resize', shut); };
  }, [open]);
  useLayoutEffect(() => { if (open) pop.current?.querySelector<HTMLElement>('[data-cur]')?.focus({ preventScroll: true }); }, [open]);
  const pick = (c: string) => { onChange(c); setAt(null); };
  return (
    <>
      <button ref={btn} type="button" aria-label={label} aria-expanded={open} onClick={() => { if (open) setAt(null); else { setHex(value); setAt(place()); } }}
        className="grid h-7 w-9 place-items-center rounded border border-[var(--line)] p-0.5"><span className="h-full w-full rounded-[3px]" style={{ background: value }} /></button>
      {at && createPortal(
        <div ref={pop} role="dialog" aria-label={label} onKeyDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()} style={{ left: at.x, top: at.y, width: W }}
          className="fixed z-[120] rounded-xl border border-white/10 bg-[#1a2035] p-2.5 shadow-2xl">
          {SWATCHES.map((row, i) => (
            <div key={i} className={`grid grid-cols-10 gap-1 ${i === 0 ? 'mb-2' : 'mb-1'}`}>
              {row.map(c => (
                <button key={c} type="button" title={c} aria-label={c} data-cur={c === cur ? '' : undefined} onClick={() => pick(c)}
                  className={`h-5 w-5 rounded-[4px] outline-none ring-offset-1 ring-offset-[#1a2035] hover:ring-2 hover:ring-white/60 focus-visible:ring-2 focus-visible:ring-white/60 ${c === cur ? 'ring-2 ring-white' : ''} ${/^#(0|1|2)/.test(c) && i === 0 ? 'border border-white/20' : ''}`} style={{ background: c }} />
              ))}
            </div>
          ))}
          <form className="mt-2 flex items-center gap-2" onSubmit={e => { e.preventDefault(); e.stopPropagation(); const h = hex.trim().replace(/^#?/, '#').toLowerCase(); if (/^#[0-9a-f]{6}$/.test(h)) pick(h); }}>
            <span className="h-6 w-6 shrink-0 rounded-[4px] border border-white/15" style={{ background: /^#?[0-9a-f]{6}$/i.test(hex.trim()) ? hex.trim().replace(/^#?/, '#') : value }} />
            <input value={hex} onChange={e => setHex(e.target.value)} maxLength={7} spellCheck={false} aria-label="Color code" className="h-7 w-24 rounded-md bg-black/25 px-2 text-[12px] tabular-nums text-slate-200 outline-none" />
            <button type="submit" className="ml-auto h-7 rounded-md px-2.5 text-[12px] text-slate-200 hover:bg-white/10">Use</button>
          </form>
        </div>, document.body)}
    </>
  );
}
