/* lib/chart/squeeze.ts — the FLOAT tile's squeeze colour (owner, 10 Dec 2026: "add float and color code based on chances of
 * squeeze"). Common rules of thumb, NOT tested against outcomes:
 *   high  float under 20M and (short ≥ 20% of float or ≥ 5 days to cover), or the session's volume ≥ the whole float
 *   some  float under 20M, or short ≥ 15% of float, or ≥ 3 days to cover
 * Short interest is FINRA's twice-monthly figure, so it can be weeks old (the tile's hover gives its date). */

export interface FloatInfo { float: number | null; floatIsOutstanding: boolean; shortShares: number | null; daysToCover: number | null; shortDate: string | null }
export type SqueezeTone = 'high' | 'some' | null;

export function squeeze(f: FloatInfo | null, volToday: number | null): { tone: SqueezeTone; shortPct: number | null; rotation: number | null; why: string[] } {
  if (!f?.float) return { tone: null, shortPct: null, rotation: null, why: [] };
  const shortPct = f.shortShares ? (f.shortShares / f.float) * 100 : null;
  const rotation = volToday && volToday > 0 ? volToday / f.float : null;
  const small = f.float < 20e6, dtc = f.daysToCover;
  const why: string[] = [];
  if (small) why.push('float under 20M');
  if (shortPct != null && shortPct >= 15) why.push(`short ${shortPct.toFixed(0)}% of float`);
  if (dtc != null && dtc >= 3) why.push(`${dtc.toFixed(1)} days to cover`);
  if (rotation != null && rotation >= 1) why.push(`${rotation.toFixed(1)}× the float traded this session`);
  const high = (small && ((shortPct ?? 0) >= 20 || (dtc ?? 0) >= 5)) || (rotation ?? 0) >= 1;
  const some = small || (shortPct ?? 0) >= 15 || (dtc ?? 0) >= 3;
  return { tone: high ? 'high' : some ? 'some' : null, shortPct, rotation, why };
}

/** 4.2M, 312M, 1.4B */
export const fmtShares = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(n < 10e6 ? 1 : 0)}M` : `${Math.round(n / 1e3)}K`);
