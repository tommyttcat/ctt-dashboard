'use client';

import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';

const POPUP_W = 288; // w-72 = 18rem = 288px
const EDGE = 8;
const GAP = 6;      // distance between the dot and the panel
const MAX_H = 520;  // tallest the panel gets before it scrolls

/* `children`, when given, replaces the "?" dot as the hover target — so a
   badge or a pill can open the same panel instead of falling back to the
   browser's native `title` tooltip. Without it nothing changes. */
/* `block` (12 Oct 2026): render the hover target as a block <div> carrying `className`, so a
   whole row can open the panel without falling back to a native title. Clicks are not
   swallowed in block mode, so the row stays clickable. */
export default function InfoDot({ text, content, children, block, className, as = 'div', onClick, place = 'auto' }: { text?: string; content?: React.ReactNode; children?: React.ReactNode; block?: boolean; className?: string; as?: 'div' | 'tr'; onClick?: React.MouseEventHandler;
  /** 'above': open over the target when there's room (the CTT chart's watchlist rows, so the pop-up never
      covers the rows you move down to — owner, 1 Dec 2026); 'auto': whichever side has more room. */
  place?: 'auto' | 'above' }) {
  const [show, setShow] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(null);
  const dotRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (show && dotRef.current) {
      const rect = dotRef.current.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      /* Open on whichever side has more room and let the panel use that
         room (capped), instead of a fixed 240px that clipped long tooltips
         like TAPE DIR mid-row. overflow-y-auto stays as the last resort. */
      const spaceAbove = rect.top - GAP - EDGE;
      const spaceBelow = vh - rect.bottom - GAP - EDGE;
      const above = place === 'above' ? spaceAbove >= 160 || spaceAbove > spaceBelow : spaceAbove > spaceBelow;
      const maxHeight = Math.min(MAX_H, Math.max(120, above ? spaceAbove : spaceBelow));
      let left = rect.left + rect.width / 2 - POPUP_W / 2;
      if (left < EDGE) left = EDGE;
      if (left + POPUP_W > vw - EDGE) left = vw - EDGE - POPUP_W;
      setPos({
        left,
        maxHeight,
        ...(above
          ? { bottom: vh - rect.top + GAP }
          : { top: rect.bottom + GAP }),
      });
    } else {
      setPos(null);
    }
  }, [show, place]);

  const popup = show && pos && createPortal(
    <span
      className="fixed z-[9999] w-72 overflow-y-auto px-3.5 py-2.5 rounded-lg bg-[#1a2035] border border-white/10 shadow-2xl text-[10px] leading-[1.6] text-slate-300 normal-case tracking-normal font-normal whitespace-normal text-left"
      style={pos}
    >
      {content ?? (text ? text.split('\n').map((line, i, arr) => (
        <React.Fragment key={i}>{line}{i < arr.length - 1 && <br />}</React.Fragment>
      )) : null)}
    </span>,
    document.body,
  );

  if (block) {
    /* `as="tr"` makes a table row the hover target (the scan tables' colour reasons). With no
       text or content the panel never opens, so an untinted row shows nothing. */
    const has = !!(content || text);
    const Tag = as;
    return (
      <Tag className={className} ref={dotRef as React.RefObject<HTMLTableRowElement & HTMLDivElement>} onClick={onClick}
        /* Over the ticker chip only its chart pop-up shows (13 Oct 2026): the row panel stands
           down while the pointer is inside a [data-chart-hover] target, and comes back off it. */
        onMouseOver={(e) => { if (!has) return; const onChart = !!(e.target as HTMLElement).closest?.('[data-chart-hover]'); setShow(!onChart); }}
        onMouseLeave={() => setShow(false)}>
        {children}
        {popup}
      </Tag>
    );
  }
  return (
    <span
      className={children ? 'relative inline-flex cursor-help' : 'relative ml-1 inline-flex'}
      ref={dotRef as React.RefObject<HTMLSpanElement>}
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
      onClick={(e) => { e.stopPropagation(); setShow(s => !s); }}
    >
      {children ?? <span className="text-[8px] text-slate-600 border border-white/10 rounded-full w-[11px] h-[11px] leading-[10px] text-center shrink-0 cursor-help hover:text-slate-400 hover:border-white/20 transition-colors">?</span>}
      {popup}
    </span>
  );
}
