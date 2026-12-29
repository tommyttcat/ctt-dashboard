/* lib/chart/turnScan.ts — reversal alerts for Favorites whose charts are not open (owner, 29 Dec 2026: "alerts should be on favorites
 * too"). The same 5-minute marks an open chart draws, worked out on the server (api/admin/chart/turns).
 *
 * One alert a reversal: the + that confirms a dot, not the dot itself. Each ticker makes about 4 dots and 4 of these a day, so both
 * steps on every favourite would ring all day. An open chart still alerts on both. */
import { bdrd } from './bdrd';
import { STUDIES } from './studies';
import { turnsNow, type TurnEvent } from './turnWatch';
import type { Bar } from './indicators';

export const SCAN_FRESH = 5 * 60_000;   // a sweep of 30 names takes two minutes, so a bar stays news until the next one closes
const macdx = STUDIES.find(s => s.id === 'ctt-macdx')!;

/** The confirmed reversal on the last finished 5-minute bar, if there is one. */
export function turnScan(sym: string, bars: Bar[], now: number): TurnEvent | null {
  if (bars.length < 60) return null;
  const { baseDots } = bdrd({ chart: bars, chartTf: 5, m5: bars, now, opts: { extendedHours: true, extreme: 20 } });
  const g = macdx.compute(bars, {}).glyphs ?? [];
  const cross = { up: g.find(x => x.below)?.i ?? -1, down: g.find(x => !x.below)?.i ?? -1 };
  return turnsNow(sym, '5m', 5, bars, baseDots, cross, now, SCAN_FRESH).find(e => e.step === 'cross') ?? null;
}
