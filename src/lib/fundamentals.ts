/* lib/fundamentals.ts — one company's business in a few numbers, for Baxtor (owner, 2 Jan 2027: "a top level analyst"). Pure; the route fetches. */
export interface EarnRow { date?: string; epsActual?: number | null; epsEstimated?: number | null; revenueActual?: number | null; revenueEstimated?: number | null }
const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null), r1 = (v: number | null) => (v == null ? null : Math.round(v * 10) / 10);
const grew = (a: number | null, b: number | null) => (a != null && b != null && b > 0 ? r1((a / b - 1) * 100) : null), pct = (v: unknown) => r1(n(v) == null ? null : (v as number) * 100);
export function fundamentals(s: string, earn: EarnRow[], ratio: Record<string, unknown>, target: Record<string, unknown>, today: string) {
  const rows = [...earn].filter(e => e.date).sort((a, b) => b.date!.localeCompare(a.date!)), past = rows.filter(e => n(e.epsActual) != null), next = rows.filter(e => e.date! >= today && n(e.epsActual) == null).pop();
  const quarter = (e: EarnRow) => {   // the same quarter a year before: reported 320 to 410 days earlier
    const y = past.find(o => { const d = (Date.parse(e.date!) - Date.parse(o.date!)) / 864e5; return d > 320 && d < 410; });
    return { reported: e.date!, eps: n(e.epsActual), epsExpected: n(e.epsEstimated), beatEps: n(e.epsActual) != null && n(e.epsEstimated) != null ? e.epsActual! > e.epsEstimated! : null, revenue: n(e.revenueActual), revenueExpected: n(e.revenueEstimated),
      revenueGrowthPct: grew(n(e.revenueActual), n(y?.revenueActual)), epsGrowthPct: grew(n(e.epsActual), n(y?.epsActual)) };
  };
  const pe = n(ratio.priceToEarningsRatioTTM);
  return { s, quarters: past.slice(0, 4).map(quarter), next: next ? { date: next.date!, epsExpected: n(next.epsEstimated), revenueExpected: n(next.revenueEstimated) } : null,
    pe: pe != null && pe > 0 ? r1(pe) : null, lossMaking: pe != null && pe < 0, priceToSales: r1(n(ratio.priceToSalesRatioTTM)), grossMarginPct: pct(ratio.grossProfitMarginTTM), netMarginPct: pct(ratio.netProfitMarginTTM), debtToEquity: r1(n(ratio.debtToEquityRatioTTM)),
    target: n(target.targetConsensus) ? { average: n(target.targetConsensus), high: n(target.targetHigh), low: n(target.targetLow) } : null };
}
export type Fundamentals = ReturnType<typeof fundamentals>;
