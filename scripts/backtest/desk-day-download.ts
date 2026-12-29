// scripts/backtest/desk-day-download.ts — 5-minute regular-hours bars for desk-day-jobs' name-days, plus QQQ. Resumable.
import fs from 'node:fs'; import path from 'node:path'; import zlib from 'node:zlib';
import { DATA } from './cache'; import { polygonKey, isRth } from './qullamaggie';
const DIR = path.join(DATA, 'minute', 'desk'), key = polygonKey();
const jobs: { sym: string; date: string }[] = JSON.parse(fs.readFileSync(path.join(DIR, 'jobs.json'), 'utf8'));
const all = [...[...new Set(jobs.map(j => j.date))].map(date => ({ sym: 'QQQ', date })), ...jobs];
const file = (j: { sym: string; date: string }) => path.join(DIR, j.date, `${j.sym}.json.gz`);
const queue = all.filter(j => !fs.existsSync(file(j))); let done = 0, failed = 0; const t0 = Date.now();
console.log(`${queue.length} to fetch`);
const work = async () => { for (let j = queue.shift(); j; j = queue.shift()) {
  let rows: number[][] | null = null;
  for (let a = 0; a < 3 && !rows; a++) {
    const r = await fetch(`https://api.polygon.io/v2/aggs/ticker/${encodeURIComponent(j.sym)}/range/5/minute/${j.date}/${j.date}?adjusted=true&sort=asc&limit=50000&apiKey=${key}`, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
    if (r?.ok) { const b = await r.json().catch(() => null); if (b) rows = (b.results ?? []).filter((x: { t: number }) => isRth(x.t)).map((x: Record<string, number>) => [x.t, x.o, x.h, x.l, x.c, x.v]); }
    else await new Promise(s => setTimeout(s, 1500 * (a + 1)));
  }
  if (!rows) { failed++; if (failed > 200) { console.log('too many failures, stopping'); process.exit(1); } continue; }
  fs.mkdirSync(path.dirname(file(j)), { recursive: true }); fs.writeFileSync(file(j), zlib.gzipSync(JSON.stringify(rows)));
  if (++done % 2000 === 0) console.log(`${done} (${failed} failed) ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  await new Promise(s => setTimeout(s, 350));
} };
Promise.all(Array.from({ length: 8 }, work)).then(() => console.log(`done: ${done}, failed ${failed}, ${((Date.now() - t0) / 60000).toFixed(1)} min`));
