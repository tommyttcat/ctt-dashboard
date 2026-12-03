/* lib/chart/fitOnce.ts — the VPCI tables' text size, chosen from their measured widths. The size changes the widths and the widths
 * chose the size, so at some chart widths it flipped for ever and React stopped the page ("Maximum update depth exceeded": the iPad's
 * reload page, 3 Dec 2026). Within one layout (`key`) it may now only get smaller, so it always settles. Pure. */
export interface Fit { key: string; px: number; stack: boolean }
export function settle(prev: Fit | null, key: string, px: number, stack: boolean): Fit {
  if (!prev || prev.key !== key) return { key, px, stack };
  // Side by side → stacked happens once; stacked picks its own (often bigger) size, then only shrinks.
  if (stack && !prev.stack) return { key, px, stack: true };
  if (prev.stack && !stack) return prev;
  return px < prev.px ? { key, px, stack: prev.stack } : prev;
}
