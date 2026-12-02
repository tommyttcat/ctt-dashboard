'use client';

/* components/chart/SidePane.tsx — a resizable window in the chart's top row (New listings, Economic events, Earnings). Drag its
 * right edge to resize, double-click to reset; the width is remembered in this browser. */

import React, { useRef, useState } from 'react';

const clamp = (f: number) => Math.min(0.6, Math.max(0.1, f));

export default function SidePane({ id, width, title, sub, action, children }: { id: string; width: number; title: string; sub?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode }) {
  const [w, setW] = useState(() => { try { const v = Number(localStorage.getItem(id)); return v ? clamp(v) : width; } catch { return width; } });
  const box = useRef<HTMLDivElement | null>(null);
  const keep = (f: number) => { setW(f); try { localStorage.setItem(id, String(f)); } catch { /* storage off */ } };
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = e.currentTarget, row = box.current?.parentElement?.getBoundingClientRect(), left = box.current?.getBoundingClientRect().left;
    if (!row || left == null) return;
    el.setPointerCapture(e.pointerId);
    // The other boxes keep their widths and the chart at the end of the row keeps at least 15%.
    const others = [...(box.current?.parentElement?.children ?? [])].slice(0, -1).filter(c => c !== box.current).reduce((n, c) => n + c.getBoundingClientRect().width, 0) / row.width;
    const at = (ev: PointerEvent) => Math.min(clamp((ev.clientX - left) / row.width), Math.max(0.1, 0.85 - others));
    const move = (ev: PointerEvent) => setW(at(ev));
    const up = (ev: PointerEvent) => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); keep(at(ev)); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
  };
  return (
    <div ref={box} className="relative shrink-0 min-w-0 min-h-0 flex flex-col border border-[var(--line)]" style={{ width: `${w * 100}%` }}>
      <div role="separator" aria-orientation="vertical" title="Drag to resize · double-click to reset" onPointerDown={drag} onDoubleClick={() => keep(width)}
        className="group absolute -right-[6px] top-0 bottom-0 z-20 w-[8px] cursor-col-resize touch-none">
        <div className="mx-auto h-full w-px bg-transparent group-hover:bg-[var(--accent)] group-active:bg-[var(--accent)]" />
      </div>
      <div className="h-[26px] shrink-0 flex items-center gap-2 px-2.5 border-b border-[var(--line)] bg-[var(--panel)] text-[11px] select-none whitespace-nowrap overflow-hidden">
        <span className="font-semibold text-[var(--text)]">{title}</span>
        {sub && <span className="text-[var(--muted)]">{sub}</span>}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto py-1 text-[11px]">{children}</div>
    </div>
  );
}
