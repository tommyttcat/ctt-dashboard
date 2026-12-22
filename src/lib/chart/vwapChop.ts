/* lib/chart/vwapChop.ts — how many times today's regular session has crossed VWAP, on 3-minute closes (owner, 21 Dec 2026:
 * "my big losses I was over trading on days that had VWAP chop"). The same count as the 19 Dec fills check: 3m closes vs the
 * session VWAP, regular hours only. 4+ is the chop warning there, from one week of the owner's trades: UNTESTED beyond that week.
 */
import { etClock, type Bar } from './indicators';
import { resampleIntraday } from './resample';

export const VWAP_CHOP_AT = 4;

/** Crosses on the latest session day in `m1` (1-minute bars), or null with no regular-hours bars yet. */
export function vwapCrosses(m1: Bar[]): number | null {
  if (!m1.length) return null;
  const day = etClock(m1[m1.length - 1].t).date;
  const rth = m1.filter(b => { const k = etClock(b.t); return k.date === day && k.mins >= 570 && k.mins < 960; });
  if (!rth.length) return null;
  // Session VWAP at the end of each minute (typical price × volume).
  const vwAt = new Map<number, number>();
  let pv = 0, vol = 0;
  for (const b of rth) { pv += ((b.h + b.l + b.c) / 3) * b.v; vol += b.v; if (vol > 0) vwAt.set(b.t, pv / vol); }
  const m3 = resampleIntraday(rth, 3);
  let n = 0, side = 0, i = 0;
  for (const b of m3) {
    // VWAP at this 3m bar's last minute.
    let vw: number | undefined;
    while (i < rth.length && rth[i].t < b.t + 180_000) { vw = vwAt.get(rth[i].t) ?? vw; i++; }
    if (vw == null) continue;
    const s = b.c > vw ? 1 : b.c < vw ? -1 : 0;
    if (s !== 0) { if (side !== 0 && s !== side) n++; side = s; }
  }
  return n;
}
