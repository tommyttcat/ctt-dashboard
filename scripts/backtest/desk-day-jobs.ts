// scripts/backtest/desk-day-jobs.ts — which name-days could pass the Trading Desk's day rules at 11:00 ET (lib/desk DAY_RULES)?
// A superset from daily bars: up 3% at some point, $5+, $50M on the day or on average, and at least a usual full day's volume by
// the close. (2x pace at 11:00 is already 0.6x of a full day, so this last cut can only lose names whose volume then dried up.)
// Every 5th session.
import fs from 'node:fs'; import path from 'node:path';
import { DATA, loadAdjusted, readDay } from './cache';
import { loadReference, refAt } from './reference';
const c = loadAdjusted(), ref = loadReference(), { sessions, syms, H, C, V } = c, N = sessions.length;
const jobs: { sym: string; date: string }[] = []; let days = 0;
for (let d = sessions.findIndex(x => x >= '2022-01-03'); d < N; d += 5) {
  days++;
  const real = new Map(readDay('unadj', sessions[d]).map(r => [r[0], r[2]]));
  for (let id = 0; id < syms.length; id++) {
    const p = C[id][d - 1]; if (!(p > 0) || !(H[id][d] >= p * 1.03) || !((real.get(syms[id]) ?? 0) >= 5)) continue;
    let v = 0, k = 0; for (let j = d - 20; j < d; j++) if (V[id][j] > 0) { v += V[id][j]; k++; }
    if (k < 15) continue; const avg = v / k;
    if (V[id][d] < avg || Math.max(V[id][d], avg) * C[id][d] < 50e6) continue;
    const t = (refAt(ref, syms[id], sessions[d])?.type || '').toUpperCase(); if (t !== 'CS' && t !== 'ADRC') continue;
    jobs.push({ sym: syms[id], date: sessions[d] });
  }
}
fs.mkdirSync(path.join(DATA, 'minute', 'desk'), { recursive: true });
fs.writeFileSync(path.join(DATA, 'minute', 'desk', 'jobs.json'), JSON.stringify(jobs));
console.log(`${jobs.length} name-days over ${days} sessions`);
