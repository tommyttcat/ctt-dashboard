// scripts/backtest/leads-recheck.ts — a stricter second look at two past leads: panic buying and washed-out stocks.
//
// Run from trade-dash:  LONG=1 npx tsx scripts/backtest/leads-recheck.ts
// Local bars only, no network, no KV.
//
// RULES — fixed 26 Dec 2026 BEFORE running.
//   Washed out = 20% or fewer of stocks above their 40-day average at a close (panic.ts P2).
//   A. Index: buy the next open, hold 10 sessions, no overlap, 0.05% costs. Luck check: slide the whole washed-out
//      calendar to 5,000 random starting points (keeps its clustering) and count how often that does as well.
//      PASS: beats any-day in both 2015-2020 (never used to find it) and 2021 on, and luck 5% or less, SPY AND QQQ.
//   B. Stocks: oversold-bounce.ts's universe and entry, held 5 sessions, 0.10% costs, on days after a washed-out
//      close. One vote per SELL-OFF (washed-out days within 10 sessions of each other), not per trade. Compared with
//      buying every stock in that universe at the open on the same days.
//      PASS: average sell-off above zero with t 2+, positive in 60%+ of sell-offs, AND beats the plain universe in both halves.

import { listSessions, readDay } from './cache';

const CUT = '2021-01-01';
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const med = (a: number[]) => [...a].sort((x, y) => x - y)[a.length >> 1];
const tOf = (a: number[]) => { const m = mean(a); return m / Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1) / a.length); };
const f = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(2)}%`;

const S = listSessions(), N = S.length;
const px: Record<string, { o: number; c: number }[]> = { SPY: [], QQQ: [] };
const t40: (number | null)[] = [], c40 = new Map<string, number[]>();
type H = { h: number[]; l: number[]; c: number[]; v: number[] };
const hist = new Map<string, H>(), last = new Map<string, number>();
type Pos = { t: string; d: number; e: number; pick: boolean; c: number };
let open: Pos[] = []; const done: { d: number; r: number; pick: boolean }[] = [];
for (let d = 0; d < N; d++) {
  const rows = readDay('adj', S[d]); let above = 0, total = 0;
  const wash = d > 0 && t40[d - 1] != null && t40[d - 1]! <= 20;
  const close = new Map(rows.map(r => [r[0], r[4]] as [string, number]));
  open = open.filter(p => { const c = close.get(p.t); if (c && c > 0) p.c = c; if (d - p.d < 5) return true; done.push({ d: p.d, r: (p.c / p.e - 1 - 0.001) * 100, pick: p.pick }); return false; });
  for (const [t, o, h, l, c, v] of rows) {
    if (t === 'SPY' || t === 'QQQ') px[t].push({ o, c });
    if (!(c > 0)) continue;
    const k = c40.get(t) ?? []; c40.set(t, k); k.push(c); if (k.length > 41) k.shift();
    if (k.length === 41) { total++; if (c > (k.reduce((a, b) => a + b, 0) - k[0]) / 40) above++; }
    const x = hist.get(t) ?? { h: [], l: [], c: [], v: [] }; hist.set(t, x); const n = x.c.length;
    if (n >= 20 && o > 0) {
      let adr = 0, dv = 0; for (let i = n - 20; i < n; i++) { adr += x.h[i] / x.l[i] - 1; dv += x.c[i] * x.v[i]; } adr /= 20; dv /= 20;
      if (x.c[n - 1] >= 10 && dv >= 100e6 && adr >= 0.06 && adr <= 0.15) {
        const lvl = Math.max(...x.h.slice(-5)) * (1 - 1.5 * adr), hit = l <= lvl && d - (last.get(t) ?? -9) >= 5;
        if (hit) last.set(t, d);
        if (wash) { open.push({ t, d, e: o, pick: false, c }); if (hit) open.push({ t, d, e: Math.min(o, lvl), pick: true, c }); }
      }
    }
    x.h.push(h); x.l.push(l); x.c.push(c); x.v.push(v); if (n >= 21) { x.h.shift(); x.l.shift(); x.c.shift(); x.v.shift(); }
  }
  t40.push(total >= 100 ? (100 * above) / total : null);
}
console.log(`${S[0]} to ${S[N - 1]}, ${N} sessions; washed-out closes: ${t40.filter(v => v != null && v <= 20).length}`);

// A. index
const sig = t40.map(v => v != null && v <= 20), M = N - 41;
for (const T of ['SPY', 'QQQ']) {
  const ret = (d: number) => (d + 10 < N ? (px[T][d + 10].c / px[T][d + 1].o - 1) * 100 - 0.05 : null);
  const R = Array.from({ length: N }, (_, d) => ret(d));
  const run = (shift: number) => { const out: { d: number; r: number }[] = []; let busy = -1; for (let i = 0; i < M; i++) { const d = 41 + i; if (d <= busy || !sig[41 + ((i + shift) % M)]) continue; const r = R[d]; if (r == null) continue; out.push({ d, r }); busy = d + 10; } return out; };
  const real = run(0), avg = mean(real.map(x => x.r)); let as = 0; const K = 5000;
  for (let k = 0; k < K; k++) { const r = run(20 + Math.floor(Math.random() * (M - 40))); if (r.length && mean(r.map(x => x.r)) >= avg) as++; }
  const part = (lo: boolean) => { const a = real.filter(x => (S[x.d] < CUT) === lo).map(x => x.r), b: number[] = []; for (let d = 41; d < N; d++) if ((S[d] < CUT) === lo && R[d] != null) b.push(R[d]!); return `${f(mean(a))} (${a.length}, ${Math.round(100 * a.filter(x => x > 0).length / a.length)}% win) vs any day ${f(mean(b))}`; };
  console.log(`A ${T}: avg ${f(avg)} n ${real.length} | 2015-20 ${part(true)} | 2021 on ${part(false)} | luck ${(100 * as / K).toFixed(1)}%`);
}

// B. stocks, one vote per sell-off
const days = [...new Set(done.map(x => x.d))].sort((a, b) => a - b), ep = new Map<number, number>(); let e = 0;
days.forEach((d, i) => { if (i && d - days[i - 1] > 10) e++; ep.set(d, e); });
const rowsB = Array.from({ length: e + 1 }, (_, k) => { const a = done.filter(x => ep.get(x.d) === k), p = a.filter(x => x.pick).map(x => x.r), u = a.filter(x => !x.pick).map(x => x.r); return { from: S[days.find(d => ep.get(d) === k)!], n: p.length, p: p.length ? mean(p) : NaN, m: p.length ? med(p) : NaN, u: mean(u) }; }).filter(x => x.n >= 5);
for (const x of rowsB) console.log(`  ${x.from} picks ${String(x.n).padStart(4)} avg ${f(x.p).padStart(8)} median ${f(x.m).padStart(8)} | whole universe ${f(x.u).padStart(8)}`);
for (const [name, a] of [['ALL', rowsB], ['2015-20', rowsB.filter(x => x.from < CUT)], ['2021 on', rowsB.filter(x => x.from >= CUT)]] as const) {
  if (a.length < 2) continue; const p = a.map(x => x.p), g = a.map(x => x.p - x.u);
  console.log(`B ${name}: ${a.length} sell-offs, picks ${f(mean(p))} t ${tOf(p).toFixed(1)}, up in ${Math.round(100 * p.filter(x => x > 0).length / p.length)}% | over the universe ${f(mean(g))} t ${tOf(g).toFixed(1)}`);
}
