/* lib/breadth/ripster.ts — Ripster Breadth (owner, 16 Dec 2026: "can we add this?"): the share of liquid US stocks above /
 * inside / below their 10-minute Ripster EMA clouds — the fast 5/12 cloud and the trend 34/50 cloud.
 *
 * Fed by the ATHI tick (api/breadth/athi/tick), which already holds every ticker's real-time FMP quote each minute: on the
 * first sample of each new 10-minute bar (data minute 9:40, 9:50 … 16:00 ET) the last price is that bar's close, and every
 * stock's four EMAs move one step. EMAs carry across days (regular-hours bars only, like a 10m chart without extended hours).
 *
 * Above a cloud = close over both of its EMAs; below = under both; inside = between. Score (±100) = the average of the two
 * clouds' (above % − below %).
 *
 * Universe: price $3+ and yesterday's dollar volume $5M+ (≈ 4,300 names on 16 Dec 2026; includes ETFs — FMP's quote can't
 * tell them apart cheaply). A stock is counted once it has 50 ten-minute bars behind it. New names are seeded from Polygon's
 * 10-minute bars (regular hours, last 6 days; ~80 KB a call, Polygon calls unlimited), up to SEED_PER_TICK a tick, so a cold
 * start takes ~90 minutes to cover everything. Polygon is 15 minutes delayed on our plan: a seeded stock misses the last bar
 * or two before its first live step — a small error in the 34/50 EMAs that fades within a few bars.
 *
 * KV: RIPSTER_STATE_KEY = { key: "date m" of the last bar applied, z } where z = base64(gzip("SYM,e5,e12,e34,e50,n" lines));
 * RIPSTER_KEY = the summary the panel reads (today's series included). One GET + two SETs per 10 minutes. Flat in users.
 */

import { gzipSync, gunzipSync } from 'zlib';
import { kv } from '@vercel/kv';
import type { LiveRow } from '@/lib/liveQuotes';

export const RIPSTER_KEY = 'ripster_breadth_v1';
export const RIPSTER_STATE_KEY = 'ripster_state_v1';
const TTL = 5 * 86400;
const MIN_BARS = 50, SEED_PER_TICK = 500, SEED_BUDGET_MS = 22_000;
const OPEN = 570, CLOSE = 960;
const LENS = [5, 12, 34, 50] as const;
const K = LENS.map(n => 2 / (n + 1));

export interface Ripster {
  date: string; m: number; at: number;
  n: number;                 // stocks counted (50+ bars)
  universe: number;          // liquid names today
  fast: [number, number, number];    // above, inside, below (counts) — 5/12
  trend: [number, number, number];   // 34/50
  both: [number, number];            // above both, below both
  score: number;                     // ±100
  series: [number, number, number][];   // [ET minute, % above 34/50, % below 34/50] for today
}

type Ema = [number, number, number, number, number];   // e5, e12, e34, e50, bars

const p7 = (x: number) => String(+x.toPrecision(7));
function encode(st: Map<string, Ema>): string {
  const lines: string[] = [];
  for (const [s, e] of st) lines.push(`${s},${p7(e[0])},${p7(e[1])},${p7(e[2])},${p7(e[3])},${e[4]}`);
  return gzipSync(lines.join('\n'), { level: 9 }).toString('base64');
}
function decode(z: string): Map<string, Ema> {
  const st = new Map<string, Ema>();
  for (const line of gunzipSync(Buffer.from(z, 'base64')).toString('utf8').split('\n')) {
    const [s, a, b, c, d, n] = line.split(',');
    if (s) st.set(s, [+a, +b, +c, +d, +n]);
  }
  return st;
}

const step = (e: Ema, c: number): Ema => [e[0] + K[0] * (c - e[0]), e[1] + K[1] * (c - e[1]), e[2] + K[2] * (c - e[2]), e[3] + K[3] * (c - e[3]), e[4] + 1];

const etParts = (ms: number) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, mins: (+p.hour % 24) * 60 + +p.minute };
};

/** Polygon 10-minute regular-hours closes for the last 6 days → EMAs; 'short' = fewer than 50 bars (a new listing); null = the call failed. */
async function seed(sym: string, key: string, today: string, m: number): Promise<Ema | 'short' | null> {
  const from = new Date(Date.now() - 8 * 86400_000).toISOString().slice(0, 10);
  const r = await fetch(`https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(sym)}/range/10/minute/${from}/${today}?adjusted=true&sort=asc&limit=5000&apiKey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!r?.ok) return null;
  const j = await r.json().catch(() => null);
  if (!j) return null;
  const bars: { t: number; c: number }[] = Array.isArray(j?.results) ? j.results : [];
  let e: Ema | null = null;
  for (const b of bars) {
    const k = etParts(b.t);
    if (k.mins < OPEN || k.mins >= CLOSE) continue;
    if (k.date === today && k.mins + 10 > m) break;   // only bars that closed before this one
    e = e ? step(e, b.c) : [b.c, b.c, b.c, b.c, 1];
  }
  return e && e[4] >= MIN_BARS ? e : 'short';
}

/** One 10-minute step. Call from the tick with the minute's live rows; does nothing except at a new 10-minute close. */
export async function ripsterTick(live: LiveRow[], date: string, m: number, dataMs: number): Promise<Record<string, unknown> | null> {
  if (m <= OPEN || m > CLOSE || m % 10 !== 0) return null;
  const started = Date.now();
  const saved = await kv.get<{ key: string; z: string }>(RIPSTER_STATE_KEY).catch(() => null);
  const barKey = `${date} ${m}`;
  if (saved?.key === barKey) return { skipped: 'bar already applied' };
  const st = saved?.z ? decode(saved.z) : new Map<string, Ema>();

  const uni = live.filter(r => r.price >= 3 && r.prevClose * r.prevVolume >= 5e6 && /^[A-Z][A-Z0-9.]{0,9}$/.test(r.sym));
  // New names: seed a slice from Polygon's 10-minute bars (the rest next tick).
  const key = process.env.POLYGON_API_KEY;
  const need = uni.filter(r => !st.has(r.sym)).slice(0, SEED_PER_TICK);
  let seeded = 0;
  if (key && need.length) {
    for (let i = 0; i < need.length && Date.now() - started < SEED_BUDGET_MS; i += 50) {
      const got = await Promise.all(need.slice(i, i + 50).map(r => seed(r.sym, key, date, m).catch(() => null)));
      got.forEach((e, k) => {
        const r = need[i + k];
        if (e === 'short') st.set(r.sym, [r.price, r.price, r.price, r.price, 0]);   // too new: builds up from live bars, counted after 50
        else if (e) { st.set(r.sym, e); seeded++; }
      });
    }
  }

  const fast: [number, number, number] = [0, 0, 0], trend: [number, number, number] = [0, 0, 0], both: [number, number] = [0, 0];
  let n = 0;
  for (const r of uni) {
    const prev = st.get(r.sym);
    if (!prev) continue;
    const e = step(prev, r.price);
    st.set(r.sym, e);
    if (e[4] < MIN_BARS) continue;
    n++;
    const c = r.price;
    const fa = c > Math.max(e[0], e[1]), fb = c < Math.min(e[0], e[1]);
    const ta = c > Math.max(e[2], e[3]), tb = c < Math.min(e[2], e[3]);
    fast[fa ? 0 : fb ? 2 : 1]++; trend[ta ? 0 : tb ? 2 : 1]++;
    if (fa && ta) both[0]++; if (fb && tb) both[1]++;
  }
  // Drop names gone from the universe for good (not seen in the quotes at all).
  const seen = new Set(live.map(r => r.sym));
  for (const s of st.keys()) if (!seen.has(s)) st.delete(s);

  const pct = (x: number) => (n ? Math.round((x / n) * 1000) / 10 : 0);
  const score = n ? Math.round(((fast[0] - fast[2]) / n + (trend[0] - trend[2]) / n) / 2 * 100) : 0;
  const prior = await kv.get<Ripster>(RIPSTER_KEY).catch(() => null);
  const series = prior?.date === date ? prior.series.filter(x => x[0] < m) : [];
  if (n) series.push([m, pct(trend[0]), pct(trend[2])]);
  const out: Ripster = { date, m, at: dataMs, n, universe: uni.length, fast, trend, both, score, series };
  await kv.set(RIPSTER_STATE_KEY, { key: barKey, z: encode(st) }, { ex: TTL });
  await kv.set(RIPSTER_KEY, out, { ex: TTL });
  return { m, n, universe: uni.length, seeded, score, ms: Date.now() - started };
}
