/* npx tsx scripts/backtest/swing-plan.ts <folder of *_d.json, each [date,o,h,l,c] rows> — the swing plan on past days, one
 * trade at a time. Enter at the close, out at the stop, the target or after 10 sessions, against entering on any day
 * whatever the trend. Before costs. */
import { readFileSync, readdirSync } from 'node:fs';
import { HOLD, consolidation, swingPlan, type DBar } from '../../src/lib/swingPlan';

const ERA = [['2012-19', '2012', '2020'], ['2020-26', '2020', '2027']];
const avg = (a: number[]) => (a.reduce((x, y) => x + y, 0) / a.length).toFixed(2) + '%';
const tot: Record<string, number[]> = {}, lens: number[] = [];
let based = 0, seen = 0;
const dir = process.argv[2];
for (const f of readdirSync(dir).filter(x => x.endsWith('_d.json')).sort()) {
  const all = (JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) as [string, number, number, number, number][]).map(([d, o, h, l, c]): DBar => ({ d, o, h, l, c, v: 1 }));
  const R: Record<string, number[]> = {}, free: Record<string, number> = {};
  for (let i = 270; i + HOLD < all.length; i++) {
    const era = ERA.find(e => all[i].d >= e[1] && all[i].d < e[2])?.[0], w = all.slice(i - 270, i + 1), p = era ? swingPlan(w, all[i].c) : null;
    if (!p) continue;
    const b = consolidation(w, all[i].c);
    seen++; if (b) { based++; lens.push(b.days); }
    let out = all[i + HOLD].c, len = HOLD;
    for (let j = i + 1; j <= i + HOLD; j++) {
      const x = all[j];
      if (x.l <= p.stop) { out = Math.min(x.o, p.stop); len = j - i; break; }
      if (x.h >= p.target) { out = Math.max(x.o, p.target); len = j - i; break; }
    }
    const ret = (out / p.entry - 1) * 100;
    for (const [k, on] of [['plan (2 of 3)', p.ok], ['all 3 agree', p.agree === 3], ['no-swing days', !p.ok], ['any day', true], ['plan + consolidating', p.ok && !!b], ['plan + broke out', p.ok && b?.at === 'above']] as const) {
      const key = `${era} ${k}`;
      if (!on || i < (free[key] ?? 0)) continue;
      free[key] = i + len; (R[key] ??= []).push(ret); (tot[key] ??= []).push(ret);
    }
  }
  console.log(f, Object.entries(R).filter(([k]) => /plan \(|any/.test(k)).map(([k, a]) => `${k}: ${avg(a)} n${a.length}`).join(' | '));
}
for (const k of Object.keys(tot).sort()) { const a = tot[k]; console.log(k.padEnd(30), 'n', String(a.length).padStart(5), 'avg', avg(a), 'win', (100 * a.filter(x => x > 0).length / a.length).toFixed(0) + '%'); }
lens.sort((a, b) => a - b);
console.log('consolidating', (100 * based / seen).toFixed(0) + '% of days, median length', lens[lens.length >> 1]);
