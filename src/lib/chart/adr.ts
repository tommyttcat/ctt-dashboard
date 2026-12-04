/* lib/chart/adr.ts — ADR%, the average daily range (owner, 4 Dec 2026: "can we add ADR here"): the mean of high ÷ low − 1 over the
 * last 20 completed daily bars, in %. Today's bar is left out while it is still forming (dateOf(bar) === today), so a quiet
 * morning doesn't drag the number down. Null with fewer than `n` completed bars. Pure. */

export function adrPct(daily: { t: number; h: number; l: number }[], today: string, dateOf: (t: number) => string, n = 20): number | null {
  const done = daily.length && dateOf(daily[daily.length - 1].t) === today ? daily.slice(0, -1) : daily;
  const last = done.slice(-n).filter(b => b.l > 0 && b.h >= b.l);
  if (last.length < n) return null;
  return (last.reduce((s, b) => s + b.h / b.l, 0) / n - 1) * 100;
}
