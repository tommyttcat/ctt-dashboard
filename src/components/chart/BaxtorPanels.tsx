'use client';

/* components/chart/BaxtorPanels.tsx — the board's other panels: the to-do board, diagrams, pictures and notes (lib/voice/board PanelKind). */
import React, { useState, useSyncExternalStore } from 'react';
import { BOX, layout, type Link } from '@/lib/voice/diagram';
import type { Pic } from '@/lib/voice/pictures';
import type { Src } from '@/lib/voice/study';
import { COLUMNS, browserTasks, type Column } from '@/lib/voice/tasks';

const NAME: Record<Column, string> = { 'to do': 'To do', doing: 'Doing', done: 'Done' };
export function Tasks() {
  const all = useSyncExternalStore(browserTasks.subscribe, browserTasks.get, browserTasks.get), [text, setText] = useState(''), [over, setOver] = useState<Column | null>(null);
  const add = (e: React.FormEvent) => { e.preventDefault(); if (text.trim()) { browserTasks.add(text); setText(''); } };
  return (
    <div>
      <div className="grid gap-3 sm:grid-cols-3">
        {COLUMNS.map(c => { const mine = all.filter(t => t.in === c); return (
          <div key={c} role="list" aria-label={NAME[c]} onDragOver={e => { e.preventDefault(); setOver(c); }} onDragLeave={() => setOver(null)} onDrop={e => { e.preventDefault(); setOver(null); browserTasks.move(e.dataTransfer.getData('text/plain'), c); }}
            className={`min-h-32 rounded-lg p-2 ${over === c ? 'bg-[var(--accent-soft)]' : 'bg-[var(--raise)]'}`}>
            <div className="px-2 py-1 text-[13px] text-[var(--muted)]">{NAME[c]} {mine.length || ''}</div>
            {mine.map(t => (
              <div key={t.id} role="listitem" draggable onDragStart={e => e.dataTransfer.setData('text/plain', t.id)} className="mt-2 flex cursor-grab items-start gap-2 rounded-md bg-[var(--panel)] px-3 py-2 text-[14px] leading-[1.45]">
                <input type="checkbox" checked={c === 'done'} onChange={() => browserTasks.move(t.id, c === 'done' ? 'to do' : 'done')} aria-label={`${t.text}: done`} className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]" />
                <span className={`min-w-0 flex-1 break-words ${c === 'done' ? 'text-[var(--muted)] line-through' : ''}`}>{t.text}</span>
                <button type="button" onClick={() => browserTasks.drop(t.id)} aria-label={`Delete ${t.text}`} className="h-6 w-6 shrink-0 text-[16px] leading-none text-[var(--faint)] hover:text-[var(--text)]">×</button>
              </div>))}
          </div>); })}
      </div>
      <form onSubmit={add} className="mt-3 flex gap-2"><input value={text} onChange={e => setText(e.target.value)} maxLength={160} placeholder="Add a task" aria-label="Add a task" className="h-9 min-w-0 flex-1 rounded-md border border-[var(--line2)] bg-transparent px-3 text-[14px] outline-none placeholder:text-[var(--muted)] focus:border-[var(--accent)]" /><button type="submit" className="h-9 rounded-md bg-[var(--raise)] px-4 text-[14px]">Add</button></form>
    </div>
  );
}
export function Diagram({ links, title }: { links: Link[]; title: string }) {
  const { boxes, w, h } = layout(links), at = new Map(boxes.map(b => [b.t, b]));
  return (
    <svg viewBox={`-4 -24 ${w + 8} ${h + 48}`} className="block w-full" style={{ maxHeight: 520, maxWidth: (w + 8) * 1.15, margin: '0 auto' }} role="img" aria-label={`${title}. ${links.map(l => `${l.from} to ${l.to}${l.label ? `, ${l.label}` : ''}`).join('. ')}`}>
      <defs><marker id="bx-tip" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto-start-reverse"><path d="M0,0L8,4L0,8Z" fill="var(--muted)" /></marker></defs>
      {links.map((l, i) => { const a = at.get(l.from), b = at.get(l.to); if (!a || !b) return null;
        const fwd = b.x > a.x, x1 = fwd ? a.x + BOX.w : a.x + BOX.w / 2, y1 = fwd ? a.y + BOX.h / 2 : a.y + BOX.h, x2 = fwd ? b.x : b.x + BOX.w / 2, y2 = fwd ? b.y + BOX.h / 2 : b.y + BOX.h, m = (x1 + x2) / 2;
        return <g key={i}><path d={fwd ? `M${x1},${y1}C${m},${y1} ${m},${y2} ${x2 - 2},${y2}` : `M${x1},${y1}C${x1},${y1 + 22} ${x2},${y2 + 22} ${x2},${y2 + 2}`} fill="none" stroke="var(--muted)" strokeWidth="1.5" markerEnd="url(#bx-tip)" />
          {l.label && <text x={m} y={(y1 + y2) / 2 + (fwd ? -7 : 20)} textAnchor="middle" fontSize="13" fill="var(--text)" stroke="var(--panel)" strokeWidth="4" paintOrder="stroke">{l.label}</text>}</g>; })}
      {boxes.map(b => <g key={b.t}><title>{b.t}</title><rect x={b.x} y={b.y} width={BOX.w} height={BOX.h} rx="8" fill="var(--raise)" stroke="var(--line2)" /><text x={b.x + BOX.w / 2} textAnchor="middle" fontSize="15" fill="var(--text)">{b.lines.map((t, i) => <tspan key={i} x={b.x + BOX.w / 2} y={b.y + BOX.h / 2 + 5 + (i - (b.lines.length - 1) / 2) * 18}>{t}</tspan>)}</text></g>)}
    </svg>
  );
}
export const Pictures = ({ pics }: { pics: Pic[] }) => (
  <div className={`grid gap-3 ${pics.length > 1 ? 'grid-cols-2' : ''}`}>
    {/* eslint-disable-next-line @next/next/no-img-element -- straight from Wikimedia, so it uses none of our image quota */}
    {pics.map(p => <figure key={p.src} className="min-w-0"><img src={p.src} alt={p.title} referrerPolicy="no-referrer" className="aspect-[3/2] w-full rounded-lg bg-[var(--raise)] object-contain" /><figcaption className="mt-1 truncate text-[12px] text-[var(--muted)]"><a href={p.page} target="_blank" rel="noreferrer" title={p.title} className="hover:text-[var(--text)]">{p.credit}</a></figcaption></figure>)}
  </div>
);
export const NoteLines = ({ text }: { text: string[] }) => (text.length > 1 ? <ul className="list-disc space-y-2 pl-5 text-[16px] leading-[1.5] marker:text-[var(--faint)]">{text.map((t, i) => <li key={i}>{t}</li>)}</ul> : <p className="text-[18px] leading-[1.5]">{text[0]}</p>);
/** The pages an answer came from. They open in the browser. */
export const WebLinks = ({ web }: { web: Src[] }) => (
  <div data-web-links className="text-[13px] text-[var(--muted)]">Sources: {web.map((s, i) => <React.Fragment key={s.url}>{i > 0 && ', '}<a href={s.url} target="_blank" rel="noreferrer" className="text-[var(--accent)] hover:underline">{s.title}</a></React.Fragment>)}</div>
);
