/* lib/chart/earnings.ts — past and next earnings reports for the CTT chart's E markers (owner, 2 Dec 2026, after
 * TradingView's). Pure rules; the route does the fetching.
 *   FMP   report date, EPS and revenue against the forecast (no time of day, no quarter)
 *   SEC   the 8-K with item 2.02 (results) filed that day gives the time; the 10-Q / 10-K that follows gives the quarter.
 * Companies that file no 8-K (most foreign ones) get a date and no time. */

export type Report = {
  date: string;              // YYYY-MM-DD, New York
  at: number | null;         // when the results 8-K reached the SEC (ms)
  period: string | null;     // quarter end, YYYY-MM
  eps: number | null; epsEst: number | null; rev: number | null; revEst: number | null;
};
export type Filings = { results: number[]; periods: { filed: string; end: string }[] };   // ms times · filing date → quarter end

const num = (v: unknown) => { const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
const etDate = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(t);
export const etMinutes = (t: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(t).map(x => [x.type, x.value])); return Number(p.hour) * 60 + Number(p.minute); };
const days = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5;
const plus3 = (end: string) => { const [y, m] = end.split('-').map(Number); return new Date(Date.UTC(y, m - 1 + 3, 1)).toISOString().slice(0, 7); };

/** The SEC company-submissions columns → only what is needed here. */
export function readFilings(recent: unknown): Filings {
  const r = recent as Record<string, unknown[]> | null | undefined, out: Filings = { results: [], periods: [] };
  (r?.form ?? []).forEach((f, i) => {
    if (f === '8-K' && String(r!.items?.[i] ?? '').includes('2.02')) { const t = Date.parse(String(r!.acceptanceDateTime?.[i] ?? '')); if (Number.isFinite(t)) out.results.push(t); }
    if ((f === '10-Q' || f === '10-K') && /^\d{4}-\d{2}-\d{2}$/.test(String(r!.reportDate?.[i] ?? ''))) out.periods.push({ filed: String(r!.filingDate?.[i] ?? ''), end: String(r!.reportDate![i]) });
  });
  return out;
}

/** FMP's `earnings` rows + the filings → reports, newest first. */
export function mergeReports(rows: unknown[], f: Filings, today = etDate(Date.now())): Report[] {
  const seen = new Set<string>(), out: Report[] = [];
  for (const row of rows as Record<string, unknown>[]) {
    const date = String(row?.date ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || seen.has(date)) continue;
    seen.add(date);
    // Several results 8-Ks on one day: the first is the release. A filing on another day says nothing about the time.
    const at = f.results.filter(t => etDate(t) === date).sort((a, b) => a - b)[0] ?? null;
    // The quarter: the 10-Q / 10-K filed with or after this report (within 75 days); else the last one + 3 months.
    const own = f.periods.filter(p => p.end < date && p.filed >= date && days(date, p.filed) <= 75).sort((a, b) => a.filed.localeCompare(b.filed))[0];
    const last = f.periods.filter(p => p.filed < date).sort((a, b) => b.end.localeCompare(a.end))[0];
    const gap = last ? days(last.end, date) : 0;
    const period = own ? own.end.slice(0, 7) : last && gap > 95 && gap < 190 ? plus3(last.end) : null;
    // FMP keeps old rows with no figures at all (SPY, QQQ): not a report.
    if (date < today && num(row.epsActual) == null && num(row.epsEstimated) == null && num(row.revenueActual) == null && num(row.revenueEstimated) == null) continue;
    out.push({ date, at, period, eps: num(row.epsActual), epsEst: num(row.epsEstimated), rev: num(row.revenueActual), revEst: num(row.revenueEstimated) });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
}

export type Result = 'beat' | 'miss' | 'inline' | null;
export const surprise = (a: number | null, e: number | null) => (a == null || e == null ? null : { d: a - e, pct: e ? ((a - e) / Math.abs(e)) * 100 : null });
/** Earnings decide the marker's colour; with no earnings forecast, revenue does. */
export function resultOf(r: Report): Result {
  const s = surprise(r.eps, r.epsEst) ?? surprise(r.rev, r.revEst);
  return !s ? null : Math.abs(s.d) < 1e-9 ? 'inline' : s.d > 0 ? 'beat' : 'miss';
}
export const session = (at: number | null): 'pre' | 'post' | 'day' | null => { if (at == null) return null; const m = etMinutes(at); return m < 570 ? 'pre' : m >= 960 ? 'post' : 'day'; };

/** Which bar a report sits on. `dates` = each bar's New York date. null = not on this chart. May be past the last bar
 *  (a coming report on a daily chart, counted in weekdays). */
export function barFor(r: Report, bars: { t: number }[], dates: string[], tf: 'intraday' | 'D' | 'W'): number | null {
  const n = bars.length;
  if (!n || r.date < dates[0]) return null;
  if (tf === 'W') {
    for (let i = n - 1; i >= 0; i--) if (dates[i] <= r.date) return days(dates[i], r.date) < 7 ? i : null;
    return null;
  }
  if (r.date > dates[n - 1]) {
    if (tf !== 'D') return null;
    let k = 0;
    for (let t = Date.parse(`${dates[n - 1]}T00:00:00Z`) + 864e5; t <= Date.parse(`${r.date}T00:00:00Z`); t += 864e5) { const w = new Date(t).getUTCDay(); if (w !== 0 && w !== 6) k++; }
    return k <= 60 ? n - 1 + k : null;
  }
  let first = -1, at = -1, last = -1;
  for (let i = n - 1; i >= 0 && dates[i] >= r.date; i--) if (dates[i] === r.date) { if (last < 0) last = i; first = i; if (at < 0 && r.at != null && bars[i].t <= r.at) at = i; }
  if (first < 0) return null;
  if (tf === 'D') return first;
  return r.at != null ? (at >= 0 ? at : first) : r.eps == null && r.rev == null ? last : first;   // no time known: the day's first bar; not out yet: the newest
}

/** Sample reports (localhost sample mode only). */
export function sampleReports(now: number): Report[] {
  const d = (back: number) => { const x = new Date(now - back * 864e5); while (x.getUTCDay() === 0 || x.getUTCDay() === 6) x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
  const mk = (back: number, hm: string, eps: number | null, epsEst: number, rev: number | null, revEst: number): Report => ({ date: d(back), at: eps == null ? null : Date.parse(`${d(back)}T${hm}:00-05:00`), period: new Date(now - (back + 33) * 864e5).toISOString().slice(0, 7), eps, epsEst, rev, revEst });
  return [mk(-14, '16:05', null, 0.64, null, 1.8e9), mk(1, '16:06', 0.57, 0.599, 1735375000, 1654941000), mk(92, '16:08', 0.62, 0.4468, 1546793000, 1483224000), mk(184, '07:30', 0.39, 0.39, 1390951000, 1323816000)];
}
