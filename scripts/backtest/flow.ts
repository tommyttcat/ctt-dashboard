// scripts/backtest/flow.ts — does Flow mode (src/lib/chart/flow.ts) say anything useful?
//   NODE_OPTIONS=--max-old-space-size=8192 npx tsx scripts/backtest/flow.ts download | run
// RULES — fixed 2 Jan 2027 before any result was seen; settings are the chart's own, not tuned.
//   INTRADAY: 5m and 15m bars, 4:00-20:00 ET as on the chart, 2022 on. Signals acted on 9:30-15:30 only, at the next bar's open.
//   DAILY: every stock with $100M+ a day (20-day average), price $5+, next day's open.
//   SIGNALS: shift; break (the structure break after a shift); zone (first return to a zone that still holds).
//   MEASURED: move in the signal's direction over the next 12 bars (10 on the daily), stopping at the day's close intraday, minus what
//     the same ticker did on average from any bar (daily: what all those stocks did from the same day).
//   FLIP TRADE: in at the shift, out at the next shift or the day's close; 0.02% a side intraday, 0.05% daily (up to 60 days).
//   PASS: edge above zero in both halves (to June 2024, after) and the low end of a 90% range (days redrawn) above zero.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { DATA, loadAdjusted } from './cache';
import { polygonKey } from './qullamaggie';
import { flow } from '../../src/lib/chart/flow';
import type { Bar } from '../../src/lib/chart/indicators';
const DIR = path.join(DATA, 'minute', 'flow'), SYMS = ['SOXL', 'SOXS', 'QQQ', 'SPY', 'NVDA', 'TSLA', 'AMD'], MID = '2024-07-01';
type Raw = [number, number, number, number, number, number];
async function download() {
  fs.mkdirSync(DIR, { recursive: true }); const key = polygonKey(), end = new Date().toISOString().slice(0, 10);
  await Promise.all(SYMS.map(async s => {
    const f = path.join(DIR, `${s}.json.gz`); if (fs.existsSync(f)) return; const out: Raw[] = [];
    for (let a = Date.parse('2022-01-03'); a < Date.parse(end); a += 45 * 864e5) {
      const from = new Date(a).toISOString().slice(0, 10), to = new Date(Math.min(a + 44 * 864e5, Date.parse(end))).toISOString().slice(0, 10);
      let j: { results?: Record<string, number>[]; next_url?: string } | null = null;
      for (let t = 0; t < 5 && !j; t++) { const r = await fetch(`https://api.polygon.io/v2/aggs/ticker/${s}/range/5/minute/${from}/${to}?adjusted=true&sort=asc&limit=50000&apiKey=${key}`, { signal: AbortSignal.timeout(60_000) }).catch(() => null); if (r?.ok) j = await r.json(); else await new Promise(z => setTimeout(z, 2000 * (t + 1))); }
      if (!j) throw new Error(`${s} ${from} failed`); if (j.next_url) throw new Error(`${s} ${from} cut short`);
      for (const x of j.results ?? []) out.push([x.t, x.o, x.h, x.l, x.c, x.v]);
    }
    fs.writeFileSync(f, zlib.gzipSync(JSON.stringify(out))); console.log(s, out.length);
  }));
}
const F = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hour12: false });
const offs = new Map<number, number>(), et = (t: number) => { const u = Math.floor(t / 864e5); let o = offs.get(u); if (o == null) offs.set(u, o = 17 - Number(F.format(u * 864e5 + 17 * 36e5))); return new Date(t - o * 36e5).toISOString(); };
type E = { d: string; v: number }; const P = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(3)}%`, avg = (a: E[]) => a.reduce((s, x) => s + x.v, 0) / a.length;
let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
function line(name: string, e: E[], raw?: E[]) {
  if (e.length < 30) { console.log(name.padEnd(26), 'n', e.length, 'too few'); return; }
  const g = [...e.reduce((m, x) => { const q = m.get(x.d) ?? [0, 0]; q[0] += x.v; q[1]++; return m.set(x.d, q); }, new Map<string, number[]>()).values()], o: number[] = [];
  for (let i = 0; i < 1000; i++) { let s = 0, n = 0; for (let k = 0; k < g.length; k++) { const q = g[Math.floor(rnd() * g.length)]; s += q[0]; n += q[1]; } o.push(s / n); } o.sort((a, b) => a - b);
  const A = e.filter(x => x.d < MID), B = e.filter(x => x.d >= MID), ok = avg(A) > 0 && avg(B) > 0 && o[50] > 0, w = raw ?? e;
  console.log(name.padEnd(26), `n ${String(e.length).padStart(6)}  win ${(100 * w.filter(x => x.v > 0).length / w.length).toFixed(0)}%  avg ${P(avg(e))}  90% [${P(o[50])}, ${P(o[950])}]  halves ${P(avg(A))} / ${P(avg(B))}  ${ok ? 'PASS' : 'fail'}`);
}
const KINDS = ['shift', 'break', 'zone'] as const;
function signals(bars: Bar[]) {
  const r = flow(bars, false), out: { k: typeof KINDS[number]; i: number; up: boolean }[] = [];
  for (const s of r.shifts) out.push({ k: 'shift', i: s.i, up: s.up });
  for (const b of r.breaks) out.push({ k: 'break', i: b.at, up: b.up });
  for (const z of r.zones) for (let i = z.known + 1; i < (z.end ?? bars.length); i++) if (z.demand ? bars[i].l <= z.hi : bars[i].h >= z.lo) { out.push({ k: 'zone', i, up: z.demand }); break; }
  return { r, out };
}
function intraday(tf: 5 | 15) {
  const all: Record<string, E[]> = {}, allRaw: Record<string, E[]> = {}, add = (o: Record<string, E[]>, k: string, e: E) => (o[k] ??= []).push(e);
  for (const s of SYMS) {
    const raw: Raw[] = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DIR, `${s}.json.gz`))).toString()), bars: Bar[] = [];
    for (const [t, o, h, l, c, v] of raw) { const q = Math.floor(t / (tf * 6e4)) * tf * 6e4, b = bars[bars.length - 1]; if (b && b.t === q) { b.h = Math.max(b.h, h); b.l = Math.min(b.l, l); b.c = c; b.v += v; } else bars.push({ t: q, o, h, l, c, v }); }
    const clk = bars.map(b => et(b.t)), day = clk.map(x => x.slice(0, 10)), m = clk.map(x => Number(x.slice(11, 13)) * 60 + Number(x.slice(14, 16))), n = bars.length, eod: number[] = new Array(n).fill(-1);
    for (let i = n - 1, e = -1; i >= 0; i--) { if (i === n - 1 || day[i] !== day[i + 1]) e = -1; if (e < 0 && m[i] < 960 && m[i] >= 570) e = i; eod[i] = e; }
    const can = (i: number) => m[i] >= 570 && m[i] + tf <= 930 && i + 1 < n && day[i + 1] === day[i], fwd = (i: number) => bars[Math.min(i + 12, eod[i])].c / bars[i + 1].o - 1;
    let sum = 0, cnt = 0; for (let i = 0; i < n; i++) if (can(i) && eod[i] > i) { sum += fwd(i); cnt++; } const base = sum / cnt, { r, out } = signals(bars);
    for (const x of out) { if (!can(x.i) || eod[x.i] <= x.i) continue; const g = x.up ? 1 : -1, f = fwd(x.i); add(all, x.k, { d: day[x.i], v: g * (f - base) }); add(allRaw, x.k, { d: day[x.i], v: g * f }); add(all, `${s} ${x.k}`, { d: day[x.i], v: g * (f - base) }); add(allRaw, `${s} ${x.k}`, { d: day[x.i], v: g * f }); }
    r.shifts.forEach((x, j) => { if (!can(x.i) || eod[x.i] <= x.i) return; const nx = r.shifts[j + 1]?.i ?? n, px = nx < eod[x.i] ? bars[nx + 1].o : bars[eod[x.i]].c, v = (x.up ? 1 : -1) * (px / bars[x.i + 1].o - 1) - 0.0004; add(all, 'flip trade', { d: day[x.i], v }); add(all, `${s} flip trade`, { d: day[x.i], v }); });
  }
  console.log(`\n== ${tf}m, ${SYMS.join(' ')} ==`); for (const k of [...KINDS, 'flip trade']) line(k, all[k], allRaw[k]);
  for (const s of SYMS) for (const k of [...KINDS, 'flip trade']) line(`  ${s} ${k}`, all[`${s} ${k}`] ?? [], allRaw[`${s} ${k}`]);
}
function daily() {
  const c = loadAdjusted(), { sessions, syms, O, H, L, C, V } = c, N = sessions.length, S: number[] = new Array(N).fill(0), K: number[] = new Array(N).fill(0), ev: { k: string; d: number; up: boolean; f: number }[] = [], flips: E[] = [], longs: E[] = [];
  for (let id = 0; id < syms.length; id++) {
    const idx: number[] = []; for (let d = 0; d < N; d++) if (C[id][d] > 0 && O[id][d] > 0) idx.push(d); if (idx.length < 100) continue;
    const dv = idx.map(d => C[id][d] * V[id][d]), liq: boolean[] = []; let q = 0; for (let j = 0; j < idx.length; j++) { q += dv[j]; if (j >= 20) q -= dv[j - 20]; liq[j] = j >= 19 && q / 20 >= 100e6 && C[id][idx[j]] >= 5; } if (!liq.some(Boolean)) continue;
    const bars: Bar[] = idx.map(d => ({ t: d, o: O[id][d], h: H[id][d], l: L[id][d], c: C[id][d], v: V[id][d] })), f = (j: number) => bars[j + 10].c / bars[j + 1].o - 1, sane = (x: number) => x > -0.9 && x < 3;
    for (let j = 0; j + 10 < bars.length; j++) if (liq[j] && sane(f(j))) { S[idx[j]] += f(j); K[idx[j]]++; }
    const { r, out } = signals(bars); for (const x of out) if (liq[x.i] && x.i + 10 < bars.length && sane(f(x.i))) ev.push({ k: x.k, d: idx[x.i], up: x.up, f: f(x.i) });
    r.shifts.forEach((x, j) => { if (!liq[x.i] || x.i + 1 >= bars.length) return; const e = Math.min(r.shifts[j + 1]?.i ?? bars.length, x.i + 60, bars.length - 2), px = bars[e + 1].o / bars[x.i + 1].o - 1; if (e <= x.i || !sane(px)) return; const z = { d: sessions[idx[x.i]], v: (x.up ? 1 : -1) * px - 0.001 }; flips.push(z); if (x.up) longs.push(z); });
  }
  console.log(`\n== daily, liquid stocks, ${sessions[0]} to ${sessions[N - 1]} ==`);
  for (const k of KINDS) for (const up of [true, false]) { const e = ev.filter(x => x.k === k && x.up === up), g = up ? 1 : -1; line(`${k} ${up ? 'up' : 'down'}`, e.map(x => ({ d: sessions[x.d], v: g * (x.f - S[x.d] / K[x.d]) })), e.map(x => ({ d: sessions[x.d], v: g * x.f }))); }
  line('flip trade both', flips); line('flip trade long', longs);
}
if (process.argv[2] === 'download') void download(); else { intraday(5); intraday(15); daily(); }
