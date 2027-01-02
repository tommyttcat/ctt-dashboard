/* lib/topd.ts — TopD: a short list of fast, well-known growth names with what each one costs (owner, 2 Jan 2027, from a posted table).
 * Pure; api/admin/chart/topd fetches. The list is kept by hand: change TOPD to change it. Not a buy signal and not tested.
 *
 * NTM = the next twelve months, blended by date from the analysts' forecasts for the two fiscal years it spans. Growth compares it with
 * the twelve months before, from the same forecast series. EV and free cash flow are the last twelve months reported. */

export interface TopName { t: string; ipo?: number }   // ipo = offer price from the SEC filing, for names that listed in 2026
export const TOPD: TopName[] = ['SNDK', 'NTSK', 'LSCC', 'MU', 'BE', 'RBRK', 'AMD', 'NET', 'MRVL', 'ANET', 'COHR', 'AVGO', 'NBIS', 'TSLA', 'CLS', 'APP', 'NVDA', 'CRDO'].map((t): TopName => ({ t }))
  .concat([{ t: 'ANT', ipo: 83 }, { t: 'SPCX', ipo: 135 }]);

export interface Est { date: string; revenueAvg: number; epsAvg: number }
export interface Bar { date: string; high: number; low: number; close: number }
/** `bases`: the price each year's change is measured from. A multiple is null when unknown and 'neg' when there is no profit or cash. */
export type Mult = number | 'neg' | null;
export interface TopRow {
  t: string; ipo: boolean; price: number | null; bases: { year: number; from: number; to: number | null }[];
  adr: number | null; beta: number | null; growth: number | null; evRev: number | null; pe: Mult; peg: number | null; evFcf: Mult;
}
const ok = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Next twelve months against the twelve before. Null without a forecast for each fiscal year needed. */
export function forward(est: Est[], today: string): { rev: number; eps: number; growth: number | null; epsGrowth: number | null } | null {
  const e = est.filter(x => x?.date && ok(x.revenueAvg) && ok(x.epsAvg)).sort((a, b) => a.date.localeCompare(b.date)), i = e.findIndex(x => x.date >= today);
  if (i < 0 || !e[i + 1]) return null;
  const left = Math.min(1, (Date.parse(e[i].date) - Date.parse(today)) / 864e5 / 365);
  const mix = (k: 'revenueAvg' | 'epsAvg', j: number) => left * e[j][k] + (1 - left) * e[j + 1][k];
  const rev = mix('revenueAvg', i), eps = mix('epsAvg', i), rev0 = i ? mix('revenueAvg', i - 1) : 0, eps0 = i ? mix('epsAvg', i - 1) : 0;
  return rev > 0 ? { rev, eps, growth: rev0 > 0 ? (rev / rev0 - 1) * 100 : null, epsGrowth: eps0 > 0 ? (eps / eps0 - 1) * 100 : null } : null;
}

export function topRow(n: TopName, today: string, d: { est: Est[]; ev: number | null; evFcf: number | null; beta: number | null; bars: Bar[] }): TopRow {
  const b = d.bars.filter(x => x?.date && x.close > 0 && x.low > 0).sort((x, y) => x.date.localeCompare(y.date)), last = b[b.length - 1], f = forward(d.est, today);
  const price = last?.close ?? null, recent = b.slice(-20), bases: TopRow['bases'] = [];
  if (last) for (const year of [+last.date.slice(0, 4), +last.date.slice(0, 4) - 1]) {
    const inYear = b.filter(x => x.date.startsWith(String(year))), before = b.filter(x => x.date < String(year)).pop();
    const from = before?.close ?? (n.ipo && inYear.length ? n.ipo : null);
    if (from && inYear.length) bases.push({ year, from, to: bases.length ? inYear[inYear.length - 1].close : null });   // the newest year runs to the live price
  }
  const pe = f && price ? price / f.eps : null, g = f?.epsGrowth ?? null;
  return {
    t: n.t, ipo: n.ipo != null, price, bases,
    adr: recent.length >= 10 ? r1((recent.reduce((a, x) => a + x.high / x.low - 1, 0) / recent.length) * 100) : null,
    beta: d.beta ? r1(d.beta) : null,   // 0 = too new to have one
    growth: f?.growth != null ? r1(f.growth) : null, evRev: f && d.ev ? r1(d.ev / f.rev) : null,
    pe: pe == null ? null : pe > 0 ? r1(pe) : 'neg',
    peg: pe != null && pe > 0 && g != null && g > 0 && g < 300 ? Math.round((pe / g) * 100) / 100 : null,   // from next to nothing, growth says nothing
    evFcf: !d.evFcf ? null : d.evFcf > 0 ? r1(d.evFcf) : 'neg',
  };
}

export type TopKey = 't' | 'chg' | 'year' | 'adr' | 'beta' | 'growth' | 'evRev' | 'pe' | 'peg' | 'evFcf';
export const yearChange = (b: TopRow['bases'][number] | undefined, price: number | null): number | null => { const to = b?.to ?? price; return b && to ? (to / b.from - 1) * 100 : null; };
/** Missing and negative values always come last, whichever way the column runs. */
export function sortTop<T>(rows: T[], val: (r: T) => string | number | null, up: boolean): T[] {
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b), bx = x == null || x === 'neg', by = y == null || y === 'neg';
    if (bx || by) return bx === by ? 0 : bx ? 1 : -1;
    const c = typeof x === 'string' ? x.localeCompare(String(y)) : x! - (y as number);
    return up ? c : -c;
  });
}
