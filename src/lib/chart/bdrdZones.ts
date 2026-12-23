/* lib/chart/bdrdZones.ts — the strongest BDRD support and resistance, shared by the chart's right
   panel and the zones drawn on the chart itself (owner, 30 Nov 2026). */

/* ---- BDRD summary: the strongest support / resistance zones across the cluster -----------------
   Every unbroken BD / RD level (all timeframes, the chart's own included) below price is support,
   above is resistance. Levels within max(0.15 ATR, 0.15% of price) of each other merge into one
   zone; a zone's strength is the sum of its timeframes' weights (higher timeframes count more).
   The strongest zone each side wins; a tie goes to the nearer one. */
export type Zone = { lo: number; hi: number; tfs: string[]; strength: number; dist: number };
const TF_WEIGHT: Record<string, number> = { '2': 1, '3': 1, '5': 1.5, '15': 2, '45': 2.5, '1H5': 3, '65': 3, D: 4, W: 5 };
type BdrdRow = { tf: string; role: string; bdLevel: number | null; rdLevel: number | null; bdBroken: boolean; rdBroken: boolean };
/** Every unbroken BD / RD level with its timeframe's weight. */
export function bdrdLevels(rows: BdrdRow[], base: { price: number; broken: boolean }[], chartTf: string): { p: number; tf: string; w: number }[] {
  const lv: { p: number; tf: string; w: number }[] = [];
  const baseW = TF_WEIGHT[chartTf] ?? 1;
  for (const b of base) if (!b.broken) lv.push({ p: b.price, tf: `${chartTf} (chart)`, w: baseW });
  for (const r of rows) {
    if (r.role === 'off') continue;
    const tf = r.role === 'base' ? `${r.tf} (chart)` : r.tf, w = TF_WEIGHT[r.tf] ?? 1;
    if (r.bdLevel != null && !r.bdBroken) lv.push({ p: r.bdLevel, tf, w });
    if (r.rdLevel != null && !r.rdBroken) lv.push({ p: r.rdLevel, tf, w });
  }
  return lv;
}
/** The timeframes whose latest BD or RD, broken or not, is at `price` now (owner, 23 Dec 2026: "why are there multiple same time frame BDs or
    RDs?"). Names a zone's label: the zone's other timeframes have a label at their own price. */
export function tfsAt(rows: BdrdRow[], base: { price: number }[], chartTf: string, price: number): string[] {
  const at = (p: number | null) => p != null && Math.abs(p - price) < 1e-6;
  return [...new Set([...(base.some(b => at(b.price)) ? [chartTf] : []), ...rows.filter(r => r.role !== 'off' && (at(r.bdLevel) || at(r.rdLevel))).map(r => r.tf)])];
}
export function bdrdZones(rows: { tf: string; role: string; bdLevel: number | null; rdLevel: number | null; bdBroken: boolean; rdBroken: boolean }[], base: { price: number; broken: boolean }[], chartTf: string, last: number | null, atr: number | null): { support: Zone | null; resistance: Zone | null } {
  if (!last) return { support: null, resistance: null };
  const lv = bdrdLevels(rows, base, chartTf);
  const tol = Math.max((atr ?? 0) * 0.15, last * 0.0015);
  const build = (side: 'S' | 'R'): Zone | null => {
    const xs = lv.filter(l => (side === 'S' ? l.p <= last : l.p > last)).sort((a, b) => (side === 'S' ? b.p - a.p : a.p - b.p));
    const zones: Zone[] = [];
    for (const l of xs) {
      const z = zones.find(q => l.p >= q.lo - tol && l.p <= q.hi + tol);
      if (z) { z.lo = Math.min(z.lo, l.p); z.hi = Math.max(z.hi, l.p); if (!z.tfs.includes(l.tf)) z.tfs.push(l.tf); z.strength += l.w; }
      else zones.push({ lo: l.p, hi: l.p, tfs: [l.tf], strength: l.w, dist: 0 });
    }
    for (const z of zones) z.dist = ((side === 'S' ? z.hi : z.lo) / last - 1) * 100;
    zones.sort((a, b) => b.strength - a.strength || Math.abs(a.dist) - Math.abs(b.dist));
    return zones[0] ?? null;
  };
  return { support: build('S'), resistance: build('R') };
}

