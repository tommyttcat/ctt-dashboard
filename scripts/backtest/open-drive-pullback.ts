// scripts/backtest/open-drive-pullback.ts — "after the opening drive": buy the first pullback after a strong open (SMB Capital video).
//
//   NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/backtest/open-drive-pullback.ts download   (resumable)
//   NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/backtest/open-drive-pullback.ts run
//
// RULES — fixed 2 Jan 2027, before any minute bar was fetched. The video gives no win rate and draws its levels by hand;
// "through all resistance" is stood in for by a 1-ATR drive that also clears the prior day's high. Longs only.
//   STOCKS: common stock / ADR, real open >= $5, 14-day average dollar volume >= $100M. Every session from 10 Jan 2022.
//   STRONG OPEN (9:30-9:49): high >= open + 1 ATR(14), high > prior day's high, volume >= 25% of a usual full day.
//   PULLBACK: price trades 0.5 ATR or more below the day's high so far. A new high starts the wait again. Trading below the
//     day's open cancels the day.
//   ENTRY: first 5-minute bar finishing 10:00 to 11:00 that closes above its open once the pullback has happened; buy the
//     next minute's open. One trade per stock per day.
//   STOP: 0.1 ATR under the pullback low. TARGETS: 25% at the morning high, 25% another 0.5 ATR up, 50% at the close.
//     A minute that touches both stop and target counts as the stop. Gaps through the stop fill at that minute's open.
//   COSTS: 0.05% a side.
//   COMPARED WITH: QQQ over the same minutes; and every strong open simply bought at 10:00 and held to the close.
//   PASS: average after costs above zero AND above QQQ in BOTH halves (to June 2024, after), and the low end of a 90%
//     interval (whole days redrawn 2,000 times) above zero.
//   ALSO SHOWN, never used to pass: no targets; tight stop (0.1 ATR under the entry bar's low); drive >= 1.5 ATR; gap-ups
//     of 2%+; high above the 20-day high; each year.
//   NOT INCLUDED: the news itself, hand-drawn levels, pre-market highs, discretion, second entries.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { DATA, loadAdjusted, readDay } from './cache';
import { loadReference, refAt } from './reference';
import { polygonKey } from './qullamaggie';

const DIR = path.join(DATA, 'minute', 'opendrive'), KEEP = path.join(DIR, 'bars'), DONE = path.join(DIR, 'done.txt'), FROM = '2022-01-10', COST = 0.0005;
const c = loadAdjusted(), { sessions, syms, O, H, L, C, V } = c, N = sessions.length, at = new Map(sessions.map((d, i) => [d, i]));
type M = number[]; // minute of day ET, o, h, l, c, v
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false });
const dfmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' });
const min = (t: number) => { const [h, m] = fmt.format(t).split(':').map(Number); return (h % 24) * 60 + m; };
const stats = (id: number, d: number) => { let a = 0, v = 0, dv = 0; for (let j = d - 14; j < d; j++) { const p = C[id][j - 1]; if (!(p > 0) || !(C[id][j] > 0)) return null; a += Math.max(H[id][j], p) - Math.min(L[id][j], p); v += V[id][j]; dv += C[id][j] * V[id][j]; } return { atr: a / 14, vol: v / 14, dv: dv / 14 }; };
const file = (s: string, d: string) => path.join(KEEP, d.slice(0, 4), `${s}_${d}.json.gz`);
const get = async (u: string) => { for (let a = 0; a < 4; a++) { const r = await fetch(u, { signal: AbortSignal.timeout(30_000) }).catch(() => null); if (r?.ok) { const b = await r.json().catch(() => null); if (b) return (b.results ?? []) as Record<string, number>[]; } await new Promise(s => setTimeout(s, 1500 * (a + 1))); } return null; };

async function download() {
  const ref = loadReference(), key = polygonKey(); fs.mkdirSync(KEEP, { recursive: true });
  const done = new Set(fs.existsSync(DONE) ? fs.readFileSync(DONE, 'utf8').split('\n') : []), jobs: { s: string; d: string; atr: number; o: number }[] = [];
  /* a stock whose day never got 1 ATR above its open cannot have done so by 9:50, so this cut loses nothing */
  for (let d = at.get(FROM)!; d < N; d++) { const real = new Map(readDay('unadj', sessions[d]).map(r => [r[0], r[1]]));
    for (let id = 0; id < syms.length; id++) { if (!(H[id][d] > H[id][d - 1]) || !((real.get(syms[id]) ?? 0) >= 5)) continue; const k = stats(id, d); if (!k || k.dv < 100e6 || H[id][d] < O[id][d] + 0.97 * k.atr) continue;
      const t = (refAt(ref, syms[id], sessions[d])?.type || '').toUpperCase(); if (t !== 'CS' && t !== 'ADRC') continue; jobs.push({ s: syms[id], d: sessions[d], atr: k.atr, o: O[id][d] }); } }
  const q = jobs.filter(j => !done.has(`${j.s}|${j.d}`)); console.log(`${jobs.length} stock-days, ${q.length} to fetch`);
  if (!fs.existsSync(path.join(DIR, 'qqq.json'))) { const out: Record<string, M[]> = {}; for (let d = at.get(FROM)!; d < N; d += 40) { const r = await get(`https://api.polygon.io/v2/aggs/ticker/QQQ/range/1/minute/${sessions[d]}/${sessions[Math.min(N - 1, d + 39)]}?adjusted=true&sort=asc&limit=50000&apiKey=${key}`); if (!r) throw new Error('QQQ failed'); for (const x of r) { const m = min(x.t); if (m >= 570 && m < 960) (out[dfmt.format(x.t)] ??= []).push([m, x.o, x.h, x.l, x.c, x.v]); } } fs.writeFileSync(path.join(DIR, 'qqq.json'), JSON.stringify(out)); console.log(`QQQ days ${Object.keys(out).length}`); }
  let n = 0, kept = 0, bad = 0; const t0 = Date.now();
  const work = async () => { for (let j = q.shift(); j; j = q.shift()) {
    const r = await get(`https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(j.s)}/range/1/minute/${j.d}/${j.d}?adjusted=true&sort=asc&limit=50000&apiKey=${key}`);
    if (!r) { if (++bad > 300) { console.log('too many failures'); process.exit(1); } continue; }
    const b: M[] = r.map(x => [min(x.t), x.o, x.h, x.l, x.c, x.v]).filter(x => x[0] >= 570 && x[0] < 960);
    /* keep only days with at least a 0.9 ATR drive by 9:50, measured as a share of the open so a later split cannot matter */
    const f = b.filter(x => x[0] < 590); if (f.length && Math.max(...f.map(x => x[2])) / f[0][1] - 1 >= 0.9 * j.atr / j.o) { fs.mkdirSync(path.dirname(file(j.s, j.d)), { recursive: true }); fs.writeFileSync(file(j.s, j.d), zlib.gzipSync(JSON.stringify(b))); kept++; }
    fs.appendFileSync(DONE, `${j.s}|${j.d}\n`); if (++n % 5000 === 0) console.log(`${n} done, ${kept} kept, ${bad} failed, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  } };
  await Promise.all(Array.from({ length: 16 }, work)); console.log(`download done: ${n}, kept ${kept}, failed ${bad}`);
}

type T = { s: string; d: string; in: number; buy: number; stop: number; hi: number; atr: number; ret: number; hold: number; tight: number; qqq: number; drive: number; gap: number; hi20: boolean; how: string };
type D = { s: string; d: string; ten: number; qten: number; above: boolean };
/** Walk minutes from i; legs = [share, price] targets, the rest goes at the close. */
const walk = (b: M[], i: number, stop: number, legs: [number, number][]) => { let left = 1, sum = 0, how = 'close'; const t = [...legs]; for (let k = i; k < b.length; k++) { if (b[k][3] <= stop) { how = left < 1 ? 'part, then stop' : 'stop'; return { out: sum + left * Math.min(stop, b[k][1]), how }; } while (t.length && b[k][2] >= t[0][1]) { const [w, p] = t.shift()!; sum += w * Math.max(p, k > i ? b[k][1] : p); left -= w; } } return { out: sum + left * b[b.length - 1][4], how: left < 1 ? 'part, then close' : how }; };

function run() {
  const qqq: Record<string, M[]> = JSON.parse(fs.readFileSync(path.join(DIR, 'qqq.json'), 'utf8')), trades: T[] = [], drives: D[] = []; let short = 0, noPull = 0, failed = 0, odd = 0;
  for (const y of fs.readdirSync(KEEP).sort()) for (const f of fs.readdirSync(path.join(KEEP, y)).sort()) {
    const m = f.match(/^(.+)_(\d{4}-\d{2}-\d{2})\.json\.gz$/); if (!m) continue; const [, s, date] = m, d = at.get(date)!, id = c.idOf.get(s)!, raw: M[] = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(KEEP, y, f))).toString()), q = qqq[date];
    if (!q || raw.length < 150 || raw[0][0] > 571 || raw[raw.length - 1][0] < 770) { short++; continue; }
    /* later splits: put the minute bars on the daily cache's scale */
    const ratio = Math.max(...raw.map(x => x[2])) / H[id][d]; const sc = Math.abs(ratio - 1) < 0.03 ? 1 : ratio; if (sc !== 1) odd++; const b = raw.map(x => [x[0], x[1] / sc, x[2] / sc, x[3] / sc, x[4] / sc, x[5] * sc]);
    const k = stats(id, d)!, o = b[0][1], first = b.filter(x => x[0] < 590), hi1 = Math.max(...first.map(x => x[2]));
    if (hi1 < o + k.atr || !(hi1 > H[id][d - 1]) || first.reduce((a, x) => a + x[5], 0) < 0.25 * k.vol) continue;
    const qa = (t: number) => q.find(x => x[0] >= t)?.[1] ?? NaN, qEnd = q[q.length - 1][4], iTen = b.findIndex(x => x[0] >= 600), close = b[b.length - 1][4]; if (iTen < 0) { short++; continue; }
    drives.push({ s, d: date, ten: close / b[iTen][1] * (1 - COST) ** 2 - 1, qten: qEnd / qa(600) - 1, above: close > hi1 });
    let hi = -1, lo = Infinity, sig: M[] | null = null, dead = false, iIn = -1;
    for (let i = 0; i < b.length && b[i][0] < 660; i++) { const x = b[i];
      if (x[3] < o && x[0] >= 590) { dead = true; break; }
      if (x[2] > hi) { hi = x[2]; lo = x[4]; } else lo = Math.min(lo, x[3]);
      const endBar = (x[0] + 1) % 5 === 0 || (b[i + 1] && Math.floor(b[i + 1][0] / 5) !== Math.floor(x[0] / 5)); const finish = Math.floor(x[0] / 5) * 5 + 5;
      if (!endBar || finish < 600 || finish > 660) continue; const g = b.filter(z => Math.floor(z[0] / 5) === Math.floor(x[0] / 5));
      if (hi - lo >= 0.5 * k.atr && g[g.length - 1][4] > g[0][1] && i + 1 < b.length) { sig = g; iIn = i + 1; break; } }
    if (!sig) { dead ? failed++ : noPull++; continue; }
    const buy = b[iIn][1], stop = lo - 0.1 * k.atr; if (!(buy > stop)) { failed++; continue; }
    const legs: [number, number][] = [[0.25, Math.max(hi, buy)], [0.25, Math.max(hi, buy) + 0.5 * k.atr]], net = (x: number) => x / buy * (1 - COST) ** 2 - 1, r = walk(b, iIn, stop, legs), ts = Math.min(...sig.map(z => z[3])) - 0.1 * k.atr;
    let h20 = 0; for (let j = d - 20; j < d; j++) if (H[id][j] > h20) h20 = H[id][j];
    trades.push({ s, d: date, in: b[iIn][0], buy, stop, hi, atr: k.atr, ret: net(r.out), how: r.how, hold: net(walk(b, iIn, stop, []).out), tight: net(walk(b, iIn, Math.min(ts, buy * 0.9999), legs).out), qqq: qEnd / qa(b[iIn][0]) - 1, drive: (hi1 - o) / k.atr, gap: o / C[id][d - 1] - 1, hi20: hi1 > h20 });
  }
  const P = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`, avg = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN, med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
  const ci = <X extends { d: string }>(a: X[], v: (x: X) => number) => { const g = [...a.reduce((m, z) => { const e = m.get(z.d) ?? [0, 0]; e[0] += v(z); e[1]++; return m.set(z.d, e); }, new Map<string, number[]>()).values()], out: number[] = []; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 2000; i++) { let s = 0, n = 0; for (let k = 0; k < g.length; k++) { const m = g[Math.floor(rnd() * g.length)]; s += m[0]; n += m[1]; } out.push(s / n); } out.sort((x, y) => x - y); return [out[100], out[1900]]; };
  const line = (n: string, a: T[], v: (x: T) => number = x => x.ret) => { const r = a.map(v), i = ci(a, v); console.log(`${n.padEnd(20)} n ${String(a.length).padStart(5)}  avg ${P(avg(r))}  median ${P(med(r))}  win ${(100 * r.filter(x => x > 0).length / r.length).toFixed(0)}%  QQQ ${P(avg(a.map(x => x.qqq)))}  90% [${P(i[0])}, ${P(i[1])}]`); };
  const h1 = (x: { d: string }) => x.d < '2024-07-01', h2 = (x: { d: string }) => !h1(x);
  console.log(`strong opens ${drives.length}; trades ${trades.length} on ${new Set(trades.map(x => x.d)).size} days; no pullback/green bar by 11:00 ${noPull}; lost the open ${failed}; short or missing bars ${short}; rescaled for splits ${odd}`);
  line('ALL', trades); line('  to June 2024', trades.filter(h1)); line('  after', trades.filter(h2)); for (const y of ['2022', '2023', '2024', '2025', '2026']) line(`  ${y}`, trades.filter(x => x.d.startsWith(y)));
  for (const [n, a] of [['bought at 10:00', drives], ['  to June 2024', drives.filter(h1)], ['  after', drives.filter(h2)]] as const) { const i = ci(a, x => x.ten); console.log(`${n.padEnd(20)} n ${String(a.length).padStart(5)}  avg ${P(avg(a.map(x => x.ten)))}  median ${P(med(a.map(x => x.ten)))}  win ${(100 * a.filter(x => x.ten > 0).length / a.length).toFixed(0)}%  QQQ ${P(avg(a.map(x => x.qten)))}  90% [${P(i[0])}, ${P(i[1])}]`); }
  console.log(`closed above the first-20-minute high: ${(100 * avg(drives.map(x => +x.above))).toFixed(0)}% of strong opens`);
  for (const [n, a, v] of [['no targets', trades, (x: T) => x.hold], ['tight stop', trades, (x: T) => x.tight], ['drive 1.5 ATR+', trades.filter(x => x.drive >= 1.5), undefined], ['gap 2%+', trades.filter(x => x.gap >= 0.02), undefined], ['above 20-day high', trades.filter(x => x.hi20), undefined]] as [string, T[], ((x: T) => number) | undefined][]) { line(n, a, v); line('  to June 2024', a.filter(h1), v); line('  after', a.filter(h2), v); }
  const how = new Map<string, number>(); trades.forEach(x => how.set(x.how, (how.get(x.how) ?? 0) + 1)); console.log([...how].map(([a, n]) => `${a} ${(100 * n / trades.length).toFixed(0)}%`).join(', '));
  const r = trades.map(x => x.ret).sort((a, b) => a - b); console.log(`average stop distance ${P(avg(trades.map(x => x.stop / x.buy - 1)))}; worst ${P(r[0])}, best ${P(r[r.length - 1])}, without the best 10 ${P(avg(r.slice(0, -10)))}; before costs ${P(avg(trades.map(x => (x.ret + 1) / (1 - COST) ** 2 - 1)))}`);
  const ok = [trades.filter(h1), trades.filter(h2)].every(a => avg(a.map(x => x.ret)) > 0 && avg(a.map(x => x.ret)) > avg(a.map(x => x.qqq))) && ci(trades, x => x.ret)[0] > 0; console.log('VERDICT', ok ? 'PASS' : 'FAIL');
  fs.writeFileSync(path.join(DIR, 'trades.json'), JSON.stringify(trades));
}
if (process.argv[2] === 'download') download(); else run();
