/* lib/chart/keyGate.ts — chart and trading hotkeys are off while News or the Trading Desk covers the chart (owner, 26 Dec 2026:
 * "disable the hotkeys when in News or Trading Desk"). They act on the chart's ticker, which those pages hide.
 *
 * One listener, added when this file loads: before any component's, so nothing on the page sees a blocked key first (the
 * order hotkeys, Ctrl-1 / 2 / 3 broker, the Trade panel's boxes, the watchlist's arrows and Delete).
 * Still working: typing in a box, ⇧↑ / ⇧↓ between tabs, Esc, Tab, Enter, Space, and the browser's own shortcuts. */

export type KeyLike = Pick<KeyboardEvent, 'key' | 'code' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'> & { target: EventTarget | null };

/** 'pass' it on, 'block' it, or 'trade': blocked, and worth telling the owner why nothing happened. */
export function gateKey(e: KeyLike): 'pass' | 'block' | 'trade' {
  const el = e.target as HTMLElement | null, box = /^(INPUT|TEXTAREA|SELECT)$/.test(el?.tagName ?? '') || !!el?.isContentEditable;
  const tradeBox = el?.dataset?.hotkeys === 'pass';   // the Trade panel's boxes hand hotkeys to the chart
  const plainShift = e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
  const broker = e.ctrlKey && !e.shiftKey && !e.metaKey && !e.altKey && /^(Digit|Numpad)[123]$/.test(e.code);
  if (box && !tradeBox) return broker ? 'trade' : 'pass';
  if (plainShift && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !box) return 'pass';
  if (broker || (plainShift && (/^[bsfxlptq]$/i.test(e.key) || /^(Digit|Numpad)[123]$/.test(e.code)))) return 'trade';
  if (/^(Escape|Tab|Enter| |Shift|Control|Alt|Meta)$/.test(e.key)) return 'pass';
  if (box && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) return 'pass';   // typing the number itself
  return 'block';
}

let off = false;
export const KEYS_OFF_EVENT = 'ctt-keys-off';
export const setKeysOff = (v: boolean) => { off = v; };

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', e => {
    if (!off) return;
    const g = gateKey(e);
    if (g === 'pass') return;
    e.stopImmediatePropagation();
    if (g === 'trade') { e.preventDefault(); if (!e.repeat) window.dispatchEvent(new Event(KEYS_OFF_EVENT)); }
  }, true);
}
