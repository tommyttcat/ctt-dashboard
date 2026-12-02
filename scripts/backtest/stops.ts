// scripts/backtest/stops.ts — where should a stop go? (2 Dec 2026, owner: "deep dive on stops… never on a .00 or .10")
//
//   NODE_OPTIONS=--max-old-space-size=12288 npx tsx scripts/backtest/stops.ts cents
//   NODE_OPTIONS=--max-old-space-size=12288 npx tsx scripts/backtest/stops.ts levels
//
// Local bars only, no network, no KV. RULES, fixed before the first run:
//
// CENTS   Real (unadjusted) daily bars, stocks $5-$1000 that traded $20M+ that day. Where do the day's LOW and HIGH land by
//   cents (.00 … .99)? A sell stop at cents s is "hit by a hair" when the low lands on s or within 2 cents under it. A cents
//   ending is BANNED when its hair-hit rate is 10%+ above the average in BOTH halves (split 2024-06-30). Highs mirror (buy stops).
//
// CLOSE   (added later on 2 Dec 2026, rules fixed before it ran; owner's pasted notes) npx tsx … stops.ts close
//   Same entries and levels as POLICY. Ways to get out: TOUCH = the resting stop above. CLOSE1 / CLOSE5 = out at the next minute's
//   open after a 1- / 5-minute candle CLOSES past the stop price, less 0.02%. BOTH = CLOSE5 with a resting stop 0.25 ATR further as
//   a backstop. Buffers 0, 0.10, 0.20. Reported per half: out %, shaken out %, average % a trade, the average and the worst 1% of
//   the LOSERS as a multiple of the planned loss (1.00 = lost what was planned). Better = in BOTH halves fewer shake-outs than
//   TOUCH at the same buffer, average % no worse, and worst-1% loss under 2x the plan.
//   SWEEPS by time: of the first tests of yesterday's / opening-range levels, the share that poked 0.02-0.25 ATR past and were back
//   0.25 ATR on the good side within 30 minutes ("sweep and reclaim"), by time of day, real levels beside the fake one.
//
// LEVELS  Regular-hours 1-minute bars already on disk (scanner names and gappers, so active stocks; not a random sample).
//   Levels: yesterday's low / high (from 9:30), the 15-minute opening range low / high (from 9:45), whole dollars (unsplit
//   names), and for comparison a FAKE level (the real one shifted 0.37 ATR away) that means nothing.
//   A test of a low: price was 0.15+ daily ATR above it since it was known, then a minute trades at or under it. First one a day.
//   HOLD = it gets 0.25 ATR above the level before 0.50 ATR under it. POKE = how far under it went first, in ATR.
//   (a minute that does both counts as a break). Out: for each buffer, how many HOLDs would have stopped you out anyway.
//
// POLICY  Neutral entry: at 10:00 ET, long if above the day's VWAP else short. Stop from the nearest of opening range / yesterday /
//   the day's extreme that is 0.15-1.0 ATR away, moved past it by a buffer; with and without dodging banned cents. Out at the
//   stop (worse of the stop and that minute's open, plus 0.02%) or the 15:59 close. Reported: stopped %, SHAKEN OUT % (stopped,
//   then the close was back on the good side of the entry), average % a trade, and average $ when each trade risks $100.
//   ADOPT a buffer only if, in BOTH halves, it has fewer shake-outs than today's 0.04 ATR and its $100-risk average is no worse.

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { DATA, loadAdjusted, listSessions, readDay } from './cache';

const SPLIT = '2024-06-30';
const half = (d: string) => (d <= SPLIT ? 0 : 1);
const pct = (a: number, b: number) => (b ? ((100 * a) / b).toFixed(1) : '—');

function cents() {
  const lo = [0, 1].map(() => new Float64Array(100)), hi = [0, 1].map(() => new Float64Array(100)), op = [0, 1].map(() => new Float64Array(100));
  const byPx: Record<string, { lo: Float64Array; hi: Float64Array }> = {};
  for (const d of listSessions()) {
    const h = half(d);
    for (const [, o, hh, l, c, v] of readDay('unadj', d)) {
      if (!(c >= 5 && c <= 1000) || c * v < 20e6 || !(l > 0) || !(hh > l)) continue;
      const cl = Math.round(l * 100) % 100, ch = Math.round(hh * 100) % 100, co = Math.round(o * 100) % 100;
      if (Math.abs(l * 100 - Math.round(l * 100)) < 0.02) lo[h][cl]++;
      if (Math.abs(hh * 100 - Math.round(hh * 100)) < 0.02) hi[h][ch]++;
      op[h][co]++;
      const b = c < 20 ? '$5-20' : c < 100 ? '$20-100' : '$100+';
      byPx[b] ??= { lo: new Float64Array(100), hi: new Float64Array(100) };
      byPx[b].lo[cl]++; byPx[b].hi[ch]++;
    }
  }
  const sum = (a: Float64Array) => a.reduce((x, y) => x + y, 0);
  console.log('lows', sum(lo[0]), sum(lo[1]));
  const rel = (a: Float64Array, c: number) => (100 * a[c]) / sum(a);   // 1.00 = fair share
  const show = (name: string, f: (c: number) => string) => console.log(name.padEnd(26), [0, 1, 2, 3, 5, 9, 10, 20, 25, 40, 49, 50, 51, 60, 75, 80, 90, 95, 97, 98, 99].map(c => `.${String(c).padStart(2, '0')} ${f(c)}`).join('  '));
  show('LOW share, first half', c => rel(lo[0], c).toFixed(2)); show('LOW share, second half', c => rel(lo[1], c).toFixed(2));
  show('HIGH share, first half', c => rel(hi[0], c).toFixed(2)); show('HIGH share, second half', c => rel(hi[1], c).toFixed(2));
  show('OPEN share (baseline)', c => rel(op[1], c).toFixed(2));
  for (const b of Object.keys(byPx)) { show(`LOW ${b}`, c => rel(byPx[b].lo, c).toFixed(2)); show(`HIGH ${b}`, c => rel(byPx[b].hi, c).toFixed(2)); }
  const hairLo = (a: Float64Array, s: number) => (a[s] + a[(s + 99) % 100] + a[(s + 98) % 100]) / (3 * sum(a) / 100);   // sell stop at s: low on s, s-1, s-2
  const hairHi = (a: Float64Array, s: number) => (a[s] + a[(s + 1) % 100] + a[(s + 2) % 100]) / (3 * sum(a) / 100);
  const banLo: number[] = [], banHi: number[] = [], table: [number, number, number, number, number][] = [];
  for (let s = 0; s < 100; s++) {
    const a = [hairLo(lo[0], s), hairLo(lo[1], s), hairHi(hi[0], s), hairHi(hi[1], s)] as const;
    if (a[0] >= 1.1 && a[1] >= 1.1) banLo.push(s);
    if (a[2] >= 1.1 && a[3] >= 1.1) banHi.push(s);
    table.push([s, ...a]);
  }
  console.log('BANNED sell-stop cents', banLo.join(' ')); console.log('BANNED buy-stop cents', banHi.join(' '));
  const fmt = (r: number[]) => `.${String(r[0]).padStart(2, '0')} ${r.slice(1).map(x => x.toFixed(2)).join('/')}`;
  console.log('safest sell-stop', [...table].sort((x, y) => Math.max(x[1], x[2]) - Math.max(y[1], y[2])).slice(0, 12).map(fmt).join('  '));
  console.log('worst sell-stop ', [...table].sort((x, y) => Math.min(y[1], y[2]) - Math.min(x[1], x[2])).slice(0, 12).map(fmt).join('  '));
  console.log('safest buy-stop ', [...table].sort((x, y) => Math.max(x[3], x[4]) - Math.max(y[3], y[4])).slice(0, 12).map(fmt).join('  '));
  console.log('worst buy-stop  ', [...table].sort((x, y) => Math.min(y[3], y[4]) - Math.min(x[3], x[4])).slice(0, 12).map(fmt).join('  '));
  fs.writeFileSync(path.join(DATA, 'replay', 'stops_cents.json'), JSON.stringify({ banLo, banHi, table }));
}

type M = [number, number, number, number, number, number];   // t o h l c v
const FMT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const offCache = new Map<string, number>();
/** Minutes after midnight ET; the offset is looked up once a day. */
function etMin(t: number, date: string): number {
  let off = offCache.get(date);
  if (off == null) { const p = Object.fromEntries(FMT.formatToParts(t).map(x => [x.type, x.value])); off = Number(p.hour) * 60 + Number(p.minute) - Math.floor(t / 60000) % 1440; offCache.set(date, off); }
  return ((Math.floor(t / 60000) % 1440) + off + 1440) % 1440;
}

function files(): Map<string, string> {
  const root = path.join(DATA, 'minute'), out = new Map<string, string>();
  const walk = (dir: string, sym: string | null) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      if (f.isDirectory()) { walk(path.join(dir, f.name), sym); continue; }
      const m = /^([A-Z][A-Z0-9.]*)_(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(f.name);
      if (m && !out.has(`${m[1]}|${m[2]}`)) out.set(`${m[1]}|${m[2]}`, path.join(dir, f.name));
    }
  };
  walk(root, null);
  return out;
}

function levels() {
  const c = loadAdjusted(), { sessions, idOf, H, L, C } = c;
  const sIdx = new Map(sessions.map((d, i) => [d, i]));
  const fl = files();
  console.log('stock-days on disk', fl.size);
  // real closes by day, to know which names are unsplit since (adjusted = real)
  const real = new Map<string, Map<string, number>>();
  const days = new Set([...fl.keys()].map(k => k.split('|')[1]));
  for (const d of days) if (sIdx.has(d)) real.set(d, new Map(readDay('unadj', d).map(r => [r[0], r[4]])));
  const ban = JSON.parse(fs.readFileSync(path.join(DATA, 'replay', 'stops_cents.json'), 'utf8')) as { banLo: number[]; banHi: number[] };
  const banLo = new Set(ban.banLo), banHi = new Set(ban.banHi);

  type Ev = { type: string; h: 0 | 1; early: boolean; hold: boolean | null; poke: number };
  const evs: Ev[] = [];
  const BUF = [0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4];
  type P = { n: number; stop: number; shake: number; sumPct: number; sumUsd: number; sqUsd: number };
  const pol = new Map<string, P>();
  const add = (k: string, stopped: boolean, shaken: boolean, r: number, usd: number) => { const p = pol.get(k) ?? { n: 0, stop: 0, shake: 0, sumPct: 0, sumUsd: 0, sqUsd: 0 }; p.n++; if (stopped) p.stop++; if (shaken) p.shake++; p.sumPct += r; p.sumUsd += usd; p.sqUsd += usd * usd; pol.set(k, p); };
  let used = 0, skipped = 0;
  for (const [k, file] of fl) {
    const [sym, date] = k.split('|');
    const id = idOf.get(sym), s = sIdx.get(date);
    if (id == null || s == null || s < 16) { skipped++; continue; }
    let rows: M[];
    try { rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString()); } catch { skipped++; continue; }
    const b = rows.filter(r => { const m = etMin(r[0], date); return m >= 570 && m < 960; });
    if (b.length < 200) { skipped++; continue; }
    // daily ATR(14) to yesterday, simple mean of true ranges
    let tr = 0, ok = true;
    for (let j = s - 14; j < s; j++) { const h = H[id][j], l = L[id][j], p = C[id][j - 1]; if (!(h > 0) || !(p > 0)) { ok = false; break; } tr += Math.max(h - l, Math.abs(h - p), Math.abs(l - p)); }
    if (!ok) { skipped++; continue; }
    const atr = tr / 14, pdl = L[id][s - 1], pdh = H[id][s - 1];
    // same price basis as the daily bars?
    let dl = Infinity, dh = 0; for (const r of b) { dl = Math.min(dl, r[3]); dh = Math.max(dh, r[2]); }
    if (!(atr > 0) || Math.abs(dh / H[id][s] - 1) > 0.02 || Math.abs(dl / L[id][s] - 1) > 0.02 || pdl < 1) { skipped++; continue; }
    const rc = real.get(date)?.get(sym), unsplit = rc != null && Math.abs(rc / C[id][s] - 1) < 0.001;
    used++;
    const h = half(date) as 0 | 1;
    const mins = b.map(r => etMin(r[0], date));
    let orl = Infinity, orh = 0; for (let i = 0; i < b.length && mins[i] < 585; i++) { orl = Math.min(orl, b[i][3]); orh = Math.max(orh, b[i][2]); }

    const test = (type: string, level: number, from: number, long: boolean) => {
      const sg = long ? 1 : -1;
      let armed = false;
      for (let i = 0; i < b.length; i++) {
        if (mins[i] < from) continue;
        const bad = long ? b[i][3] : b[i][2], good = long ? b[i][2] : b[i][3];
        if (!armed) { if (sg * (bad - level) <= 0) { if (sg * (b[i][1] - level) <= 0) return; } if (sg * (good - level) >= 0.15 * atr && sg * (bad - level) > 0) armed = true; continue; }
        if (sg * (bad - level) > 0) continue;
        // the test starts here
        let poke = 0, hold: boolean | null = null;
        for (let q = i; q < b.length; q++) {
          const bb = long ? b[q][3] : b[q][2], gg = long ? b[q][2] : b[q][3];
          poke = Math.max(poke, (sg * (level - bb)) / atr);
          if (poke >= 0.5) { hold = false; break; }
          if (q > i && (sg * (gg - level)) / atr >= 0.25) { hold = true; break; }
        }
        evs.push({ type, h, early: mins[i] < 600, hold, poke });
        return;
      }
    };
    test('yesterday', pdl, 570, true); test('yesterday', pdh, 570, false);
    if (orh > orl && orl < Infinity) { test('opening range', orl, 585, true); test('opening range', orh, 585, false); }
    test('fake', pdl - 0.37 * atr, 570, true); test('fake', pdh + 0.37 * atr, 570, false);
    if (unsplit) {
      const at10 = b.find((_, i) => mins[i] >= 600)?.[1];
      if (at10 && at10 >= 5) { test('whole dollar', Math.floor(at10 - 0.15 * atr), 600, true); test('whole dollar', Math.ceil(at10 + 0.15 * atr), 600, false); }
    }

    // ---- policy
    const e = mins.findIndex(m => m >= 600);
    if (e > 20) {
      let pv = 0, vv = 0, lo = Infinity, hiD = 0;
      for (let i = 0; i < e; i++) { pv += ((b[i][2] + b[i][3] + b[i][4]) / 3) * b[i][5]; vv += b[i][5]; lo = Math.min(lo, b[i][3]); hiD = Math.max(hiD, b[i][2]); }
      const entry = b[e][1], long = entry > pv / vv, sg = long ? 1 : -1;
      const cand = (long ? [orl, pdl, lo] : [orh, pdh, hiD]).map(p => ({ p, d: (sg * (entry - p)) / atr })).filter(x => x.d >= 0.15 && x.d <= 1).sort((x, y) => x.d - y.d)[0];
      if (cand && unsplit) {
        const last = b[b.length - 1][4];
        for (const buf of BUF) for (const dodge of [0, 1]) {
          let stop = Math.round((cand.p - sg * buf * atr) * 100) / 100;
          if (dodge) { const bad = long ? banLo : banHi; for (let t = 0; t < 25 && bad.has(((Math.round(stop * 100) % 100) + 100) % 100); t++) stop = Math.round((stop - sg * 0.01) * 100) / 100; }
          const dist = sg * (entry - stop);
          if (!(dist > 0)) continue;
          let out = last, stopped = false;
          for (let i = e; i < b.length; i++) if (sg * ((long ? b[i][3] : b[i][2]) - stop) <= 0) { const o = i === e ? stop : b[i][1]; out = sg * (o - stop) < 0 ? o : stop; stopped = true; break; }
          const net = sg * (out - entry) - entry * 0.0002 * 2;
          add(`${buf}|${dodge}|${h}`, stopped, stopped && sg * (last - entry) > 0, (100 * net) / entry, (100 / dist) * net);
        }
      }
    }
  }
  console.log('used', used, 'skipped', skipped);
  console.log('\nTESTS OF A LEVEL — hold % and how many HOLDs poked past each buffer (ATR). halves: to', SPLIT, '/ after');
  for (const type of ['yesterday', 'opening range', 'whole dollar', 'fake']) for (const when of ['all', 'early', 'late']) {
    for (const h of [0, 1]) {
      const x = evs.filter(z => z.type === type && z.h === h && (when === 'all' || z.early === (when === 'early')));
      const done = x.filter(z => z.hold != null), holds = done.filter(z => z.hold);
      console.log(`${type.padEnd(14)} ${when.padEnd(5)} h${h + 1} tests ${String(x.length).padStart(6)}  hold ${pct(holds.length, done.length)}%  shaken at buffer: ${BUF.map(bf => `${bf}:${pct(holds.filter(z => z.poke > bf).length, holds.length)}`).join(' ')}`);
    }
  }
  console.log('\nCHANCE IT STILL HOLDS once it has poked this far (all levels but fake | fake)');
  for (const h of [0, 1]) for (const f of [0, 1]) {
    const x = evs.filter(z => z.h === h && z.hold != null && (z.type === 'fake') === !!f);
    console.log(`h${h + 1} ${f ? 'fake' : 'real'} ${BUF.map(bf => { const y = x.filter(z => z.poke > bf); return `${bf}:${pct(y.filter(z => z.hold).length, y.length)}`; }).join(' ')}`);
  }
  console.log('\nPOLICY (10:00 entry, out at the stop or the close)');
  for (const h of [0, 1]) for (const dodge of [0, 1]) for (const buf of BUF) {
    const p = pol.get(`${buf}|${dodge}|${h}`);
    if (!p) continue;
    const m = p.sumUsd / p.n, se = Math.sqrt(Math.max(0, p.sqUsd / p.n - m * m) / p.n);
    console.log(`h${h + 1} ${dodge ? 'dodge' : 'plain'} buffer ${String(buf).padEnd(4)} n ${p.n} stopped ${pct(p.stop, p.n)}% shaken ${pct(p.shake, p.n)}% avg ${(p.sumPct / p.n).toFixed(4)}% $100-risk ${m.toFixed(2)} ±${se.toFixed(2)}`);
  }
}

function closeStops() {
  const c = loadAdjusted(), { sessions, idOf, H, L, C } = c;
  const sIdx = new Map(sessions.map((d, i) => [d, i])), fl = files();
  type Q = { n: number; out: number; shake: number; sum: number; mult: number[] };
  const q = new Map<string, Q>();
  const sw = new Map<string, { n: number; sweep: number; brk: number }>();
  const slot = (m: number) => (m < 585 ? '9:30-9:45' : m < 600 ? '9:45-10:00' : m < 630 ? '10:00-10:30' : m < 690 ? '10:30-11:30' : m < 810 ? '11:30-1:30' : m < 930 ? '1:30-3:30' : '3:30-4:00');
  let used = 0;
  for (const [k, file] of fl) {
    const [sym, date] = k.split('|'), id = idOf.get(sym), s = sIdx.get(date);
    if (id == null || s == null || s < 16) continue;
    let rows: M[]; try { rows = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString()); } catch { continue; }
    const b = rows.filter(r => { const m = etMin(r[0], date); return m >= 570 && m < 960; });
    if (b.length < 200) continue;
    let tr = 0, ok = true;
    for (let j = s - 14; j < s; j++) { const h = H[id][j], l = L[id][j], p = C[id][j - 1]; if (!(h > 0) || !(p > 0)) { ok = false; break; } tr += Math.max(h - l, Math.abs(h - p), Math.abs(l - p)); }
    if (!ok) continue;
    const atr = tr / 14, pdl = L[id][s - 1], pdh = H[id][s - 1];
    let dl = Infinity, dh = 0; for (const r of b) { dl = Math.min(dl, r[3]); dh = Math.max(dh, r[2]); }
    if (!(atr > 0) || Math.abs(dh / H[id][s] - 1) > 0.02 || Math.abs(dl / L[id][s] - 1) > 0.02 || pdl < 1) continue;
    used++;
    const h = half(date), mins = b.map(r => etMin(r[0], date));
    let orl = Infinity, orh = 0; for (let i = 0; i < b.length && mins[i] < 585; i++) { orl = Math.min(orl, b[i][3]); orh = Math.max(orh, b[i][2]); }

    const sweep = (type: string, level: number, from: number, long: boolean) => {
      const sg = long ? 1 : -1; let armed = false;
      for (let i = 0; i < b.length; i++) {
        if (mins[i] < from) continue;
        const bad = long ? b[i][3] : b[i][2], good = long ? b[i][2] : b[i][3];
        if (!armed) { if (sg * (bad - level) <= 0) { if (sg * (b[i][1] - level) <= 0) return; } if (sg * (good - level) >= 0.15 * atr && sg * (bad - level) > 0) armed = true; continue; }
        if (sg * (bad - level) > 0) continue;
        let poke = 0, r: 'sweep' | 'break' | null = null;
        for (let x = i; x < b.length && mins[x] <= mins[i] + 30; x++) {
          poke = Math.max(poke, (sg * (level - (long ? b[x][3] : b[x][2]))) / atr);
          if (poke > 0.25) { r = 'break'; break; }
          if (x > i && (sg * ((long ? b[x][2] : b[x][3]) - level)) / atr >= 0.25) { if (poke >= 0.02) r = 'sweep'; break; }
        }
        const key = `${type}|${slot(mins[i])}|${h}`, z = sw.get(key) ?? { n: 0, sweep: 0, brk: 0 };
        z.n++; if (r === 'sweep') z.sweep++; if (r === 'break') z.brk++; sw.set(key, z);
        return;
      }
    };
    for (const long of [true, false]) {
      const p = long ? pdl : pdh, o = long ? orl : orh, sg = long ? -1 : 1;
      sweep('real', p, 570, long); if (orh > orl && orl < Infinity) sweep('real', o, 585, long); sweep('fake', p + sg * 0.37 * atr, 570, long);
    }

    const e = mins.findIndex(m => m >= 600);
    if (e <= 20) continue;
    let pv = 0, vv = 0, lo = Infinity, hiD = 0;
    for (let i = 0; i < e; i++) { pv += ((b[i][2] + b[i][3] + b[i][4]) / 3) * b[i][5]; vv += b[i][5]; lo = Math.min(lo, b[i][3]); hiD = Math.max(hiD, b[i][2]); }
    const entry = b[e][1], long = entry > pv / vv, sg = long ? 1 : -1;
    const cand = (long ? [orl, pdl, lo] : [orh, pdh, hiD]).map(p => ({ p, d: (sg * (entry - p)) / atr })).filter(x => x.d >= 0.15 && x.d <= 1).sort((x, y) => x.d - y.d)[0];
    if (!cand) continue;
    const last = b[b.length - 1][4];
    for (const buf of [0, 0.1, 0.2]) {
      const stop = cand.p - sg * buf * atr, dist = sg * (entry - stop);
      if (!(dist > 0)) continue;
      for (const mode of ['touch', 'close1', 'close5', 'both'] as const) {
        const hard = mode === 'touch' ? stop : mode === 'both' ? stop - sg * 0.25 * atr : null;
        let out = last, hit = false;
        for (let i = e; i < b.length; i++) {
          if (hard != null && sg * ((long ? b[i][3] : b[i][2]) - hard) <= 0) { const o = i === e ? hard : b[i][1]; out = sg * (o - hard) < 0 ? o : hard; hit = true; break; }
          const atClose = mode === 'close1' || ((mode === 'close5' || mode === 'both') && mins[i] % 5 === 4);
          if (atClose && sg * (b[i][4] - stop) < 0 && i + 1 < b.length) { out = b[i + 1][1]; hit = true; break; }
        }
        const net = sg * (out - entry) - entry * 0.0004, key = `${mode}|${buf}|${h}`, z = q.get(key) ?? { n: 0, out: 0, shake: 0, sum: 0, mult: [] };
        z.n++; z.sum += (100 * net) / entry;
        if (hit) { z.out++; if (sg * (last - entry) > 0) z.shake++; z.mult.push(-net / dist); }
        q.set(key, z);
      }
    }
  }
  console.log('used', used);
  for (const buf of [0, 0.1, 0.2]) for (const h of [0, 1]) for (const mode of ['touch', 'close1', 'close5', 'both']) {
    const z = q.get(`${mode}|${buf}|${h}`)!; const m = z.mult.sort((a, x) => a - x);
    console.log(`buffer ${buf} h${h + 1} ${mode.padEnd(6)} n ${z.n} out ${pct(z.out, z.n)}% shaken ${pct(z.shake, z.n)}% avg ${(z.sum / z.n).toFixed(4)}% loss when out: avg ${(m.reduce((a, x) => a + x, 0) / m.length).toFixed(2)}x worst 5% ${m[Math.floor(m.length * 0.95)].toFixed(2)}x worst 1% ${m[Math.floor(m.length * 0.99)].toFixed(2)}x max ${m[m.length - 1].toFixed(1)}x`);
  }
  console.log('\nSWEEPS  share swept-and-reclaimed / broke, real | fake');
  for (const sl of ['9:30-9:45', '9:45-10:00', '10:00-10:30', '10:30-11:30', '11:30-1:30', '1:30-3:30', '3:30-4:00']) console.log(sl.padEnd(12), [0, 1].map(h => ['real', 'fake'].map(t => { const z = sw.get(`${t}|${sl}|${h}`); return z ? `${t} n${z.n} ${pct(z.sweep, z.n)}/${pct(z.brk, z.n)}` : `${t} —`; }).join('  ')).join('   ||  h2 '));
}

if (process.argv[2] === 'close') closeStops(); else if (process.argv[2] === 'cents') cents(); else if (process.argv[2] === 'levels') levels(); else console.log('cents | levels');
