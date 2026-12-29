// scripts/backtest/desk-day.ts — do the Trading Desk's day trades (lib/desk DAY_RULES, 29 Dec 2026) make money?
//
//   NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/backtest/desk-day.ts [news | run]
//
// RULES — fixed 29 Dec 2026, before the first run. The shipped buildDesk picks; nothing is re-implemented here.
//   Every 5th session since Jan 2022, as the Desk would have looked at 11:00 ET: today's bars up to 11:00, 20-day average volume,
//   averages to the day before, and news published before 11:00 (Polygon) put through the site's own headline picker.
//   PICKS: the 3 or 4 names shown. ENTRY at the open of the 11:05 bar. EXIT at 15:55-16:00. 0.05% a side.
//   Second exit: out if it trades under the day's low as of 11:00 ("the case is wrong under"), at that price or worse.
//   COMPARED WITH: QQQ over the same hours; NO NEWS = names that pass every other rule but had no news that explains the move.
//   Also shown: picks with the first version of the "gave back" rule (range since the open, live for 6 minutes on 29 Dec).
//   PASS: average after costs above zero AND above QQQ in BOTH halves (to June 2024, after), and the low end of a 90% interval
//   (whole days redrawn 2,000 times) above zero.
//   NOT INCLUDED: the catalyst routine's graded reads, SEC and FMP headlines, the earnings-within-3-days rule, scan colours, and
//   which scan list a name must be on. Names whose volume dried up after 11:00 are missing (desk-day-jobs.ts).
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { DATA, loadAdjusted } from './cache';
import { polygonKey } from './qullamaggie';
import { buildDesk } from '@/lib/desk';
import { swingFieldsOf } from '@/lib/scans/swingFields';
import { pickBestNews, type PolygonNewsRaw } from '@/lib/indicators/news';

const mode = process.argv[2] ?? 'run', DIR = path.join(DATA, 'minute', 'desk'), NEWS = path.join(DIR, 'news.json'), COST = 0.0005;
const jobs: { sym: string; date: string }[] = JSON.parse(fs.readFileSync(path.join(DIR, 'jobs.json'), 'utf8'));
const read = (date: string, sym: string): number[][] => { try { return JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DIR, date, `${sym}.json.gz`))).toString()); } catch { return []; } };
const c = loadAdjusted(), { sessions, H, C, V } = c, at = new Map(sessions.map((d, i) => [d, i])), Q = c.idOf.get('QQQ')!;
const clock = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false });
const min = (t: number) => { const [h, m] = clock.format(t).split(':').map(Number); return (h % 24) * 60 + m; };
type Cand = { t: string; row: Record<string, unknown>; ret: number; stop: number; range: number };
type Day = { date: string; asOf: number; qqq: number; cands: Cand[] };
const run1 = (bars: number[][]) => { const i = bars.findIndex(b => min(b[0]) >= 665), last = bars[bars.length - 1]; return i > 0 && min(last[0]) >= 720 ? { i, buy: bars[i][1], end: last[4] } : null; };
const days: Day[] = []; let missing = 0, split = 0;
for (const date of [...new Set(jobs.map(j => j.date))].sort()) {
  const d = at.get(date)!, qb = read(date, 'QQQ'), q = run1(qb); if (!q) { missing++; continue; }
  const cut = qb.find(b => min(b[0]) >= 660)![0], day: Day = { date, asOf: cut, qqq: q.end / q.buy - 1, cands: [] };
  for (const { sym } of jobs.filter(j => j.date === date)) {
    const bars = read(date, sym), id = c.idOf.get(sym)!, r = run1(bars), seen = bars.filter(b => b[0] < cut); if (!r || !seen.length) { missing++; continue; }
    if (Math.abs(Math.max(...bars.map(b => b[2])) / H[id][d] - 1) > 0.25) { split++; continue; }
    const prev = C[id][d - 1], price = seen[seen.length - 1][4], hi = Math.max(...seen.map(b => b[2])), lo = Math.min(...seen.map(b => b[3])), vol = seen.reduce((a, b) => a + b[5], 0);
    let v = 0, k = 0; for (let j = d - 20; j < d; j++) if (V[id][j] > 0) { v += V[id][j]; k++; }
    const avg = v / k, chg = (price / prev - 1) * 100; if (chg < 2.5 || vol / avg / 0.3 < 1.8) continue;
    let stop = r.end; for (const b of bars.slice(r.i)) if (b[3] < lo) { stop = Math.min(lo, b[1]); break; }
    const net = (x: number) => (x / r.buy) * (1 - COST) ** 2 - 1, f = swingFieldsOf([...c.barsOf(id, d - 250, d - 1), { h: hi, l: lo, c: price, v: vol }]);
    day.cands.push({ t: sym, ret: net(r.end), stop: net(stop), range: hi > lo ? (price - lo) / (hi - lo) : 1, row: { ticker: sym, price, changePct: chg, vol, avgVol: avg, avgDollarVol: avg * price, dVol: vol * price, dayHigh: hi, dayLow: lo, ...f } });
  }
  days.push(day);
}
const names = days.reduce((a, x) => a + x.cands.length, 0); console.log(`${days.length} sessions ${days[0].date} to ${days[days.length - 1].date}; ${names} name-days near the price and volume rules at 11:00 (${missing} missing, ${split} split mismatch)`);

if (mode === 'news') {
  const key = polygonKey(), have: Record<string, PolygonNewsRaw[]> = fs.existsSync(NEWS) ? JSON.parse(fs.readFileSync(NEWS, 'utf8')) : {};
  const queue = days.flatMap(x => x.cands.map(k => ({ id: `${k.t}|${x.date}`, t: k.t, asOf: x.asOf }))).filter(x => !have[x.id]); let bad = 0; console.log(`${queue.length} news reads`);
  const work = async () => { for (let j = queue.shift(); j; j = queue.shift()) {
    const u = `https://api.polygon.io/v2/reference/news?ticker=${encodeURIComponent(j.t)}&published_utc.gte=${new Date(j.asOf - 120 * 3.6e6).toISOString()}&published_utc.lt=${new Date(j.asOf).toISOString()}&order=desc&limit=20&apiKey=${key}`;
    let ok = false; for (let a = 0; a < 3 && !ok; a++) { const r = await fetch(u, { signal: AbortSignal.timeout(20_000) }).catch(() => null); if (r?.ok) { have[j.id] = ((await r.json()).results ?? []); ok = true; } else await new Promise(s => setTimeout(s, 1500 * (a + 1))); }
    if (!ok) bad++; await new Promise(s => setTimeout(s, 350));
  } };
  Promise.all(Array.from({ length: 8 }, work)).then(() => { fs.writeFileSync(NEWS, JSON.stringify(have)); console.log(`news done, ${bad} failed`); });
} else {
  const news: Record<string, PolygonNewsRaw[]> = JSON.parse(fs.readFileSync(NEWS, 'utf8'));
  const P = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`, avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const above = (d: number) => { let a = 0, n = 0; for (let id = 0; id < C.length; id++) { if (!(C[id][d] >= 5) || !(V[id][d] >= 100_000)) continue; let s = 0, k = 0; for (let j = d - 39; j <= d; j++) if (C[id][j] > 0) { s += C[id][j]; k++; } if (k < 35) continue; n++; if (C[id][d] > s / k) a++; } return (a / n) * 100; };
  type T = { date: string; t: string; ret: number; stop: number; qqq: number }; const picks: T[] = [], none: T[] = [], first: T[] = []; let withNews = 0;
  for (const x of days) {
    const d = at.get(x.date)! - 1; let s = 0; for (let j = d - 199; j <= d; j++) s += C[Q][j]; const exposure = { qqq: C[Q][d], sma200: s / 200, breadth: above(d) };
    const rows = x.cands.map(k => { const n = pickBestNews(news[`${k.t}|${x.date}`], k.t, x.asOf); if (n?.causal) withNews++; return { ...k.row, thesis: n?.title ?? null, newsCausal: n?.causal ?? null }; });
    const desk = (r: Record<string, unknown>[]) => buildDesk({ scans: [{ src: 'sip', label: 'Stocks in Play', rows: r, tierOf: () => null }], catalysts: null, exposure, asOf: x.asOf, today: x.date }).day.map(i => i.t);
    const add = (to: T[], ts: string[]) => ts.forEach(t => { const k = x.cands.find(z => z.t === t)!; to.push({ date: x.date, t, ret: k.ret, stop: k.stop, qqq: x.qqq }); });
    add(picks, desk(rows)); add(first, desk(rows.filter((_, i) => x.cands[i].range >= 0.5)));
    /* the same rules with a stand-in headline, for names that had no news that explains the move */
    for (const [i, r] of rows.entries()) if (!(r.newsCausal === true && r.thesis)) add(none, desk([{ ...r, thesis: 'Wins a large order', newsCausal: true }]).filter(t => t === x.cands[i].t));
  }
  const line = (name: string, a: T[]) => console.log(`${name.padEnd(18)} n=${String(a.length).padStart(4)}  to close ${P(avg(a.map(z => z.ret)))} (up ${(100 * a.filter(z => z.ret > 0).length / a.length).toFixed(0)}%)  with the stop ${P(avg(a.map(z => z.stop)))}  QQQ ${P(avg(a.map(z => z.qqq)))}`);
  console.log(`news that explains the move: ${withNews} of ${names}`); const h1 = (z: T) => z.date < '2024-07-01', h2 = (z: T) => !h1(z);
  line('PICKS', picks); line('  to June 2024', picks.filter(h1)); line('  after', picks.filter(h2)); for (const y of ['2022', '2023', '2024', '2025', '2026']) line(`  ${y}`, picks.filter(z => z.date.startsWith(y)));
  line('NO NEWS', none); line('  to June 2024', none.filter(h1)); line('  after', none.filter(h2)); line('first version', first);
  const g = [...new Set(picks.map(z => z.date))].map(k => { const a = picks.filter(z => z.date === k); return { s: a.reduce((q, z) => q + z.ret, 0), n: a.length }; }), out: number[] = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 2000; i++) { let s = 0, n = 0; for (let k = 0; k < g.length; k++) { const m = g[Math.floor(rnd() * g.length)]; s += m.s; n += m.n; } out.push(s / n); } out.sort((a, b) => a - b);
  const rs = picks.map(z => z.ret).sort((a, b) => a - b); console.log(`median ${P(rs[rs.length >> 1])}, 90% interval [${P(out[100])}, ${P(out[1900])}], worst ${P(rs[0])}, best ${P(rs[rs.length - 1])}, without the best 5 ${P(avg(rs.slice(0, -5)))}`);
  const ok = [picks.filter(h1), picks.filter(h2)].every(a => avg(a.map(z => z.ret)) > 0 && avg(a.map(z => z.ret)) > avg(a.map(z => z.qqq))) && out[100] > 0; console.log('VERDICT', ok ? 'PASS' : 'FAIL');
}
