'use client';

/* components/chart/BaxtorSettings.tsx — everything about Baxtor that is set once, behind the gear (owner, 2 Jan 2027: "I don't want to see this, and anything
 * settings related make a settings icon"). Opened only by the gear; nothing in a talk opens it. */
import React, { useEffect, useRef } from 'react';

export const Gear = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0-1.2-2.9H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 2.9-1.2V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.1a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
);
export function Switch({ label, note, on, set, disabled }: { label: string; note: string; on: boolean; set: () => void; disabled?: boolean }) {
  return (
    <div className="flex items-start gap-4 py-2.5">
      <span className="min-w-0 flex-1"><span className="block text-[14px] text-[var(--text)]">{label}</span><span className="block text-[12px] leading-[1.45] text-[var(--muted)]">{note}</span></span>
      <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={set} className={`relative mt-0.5 h-6 w-10 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? 'bg-[var(--accent)]' : 'bg-[var(--line2)]'}`}><span aria-hidden className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${on ? 'translate-x-4' : ''}`} /></button>
    </div>
  );
}
export const Part = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="border-t border-[var(--line)] py-3 first:border-t-0"><h3 className="text-[13px] font-semibold text-[var(--text)]">{title}</h3>{children}</section>;

export default function BaxtorSettings({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null), close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    const was = document.activeElement as HTMLElement | null, key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    box.current?.focus(); window.addEventListener('keydown', key, true);
    return () => { window.removeEventListener('keydown', key, true); was?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4" onPointerDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Baxtor settings" data-baxtor-settings className="flex max-h-[85vh] w-full max-w-[520px] flex-col rounded-2xl border border-[var(--line2)] bg-[var(--panel)] text-[13px] leading-[1.5] text-[var(--text)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] outline-none">
        <div className="flex items-center px-5 pb-2 pt-4"><h2 className="text-[16px] font-semibold">Settings</h2><button type="button" onClick={onClose} aria-label="Close settings" className="-mr-1.5 ml-auto h-8 w-8 rounded-md text-[20px] leading-none text-[var(--muted)] hover:bg-[var(--raise)] hover:text-[var(--text)]">×</button></div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
      </div>
    </div>
  );
}
