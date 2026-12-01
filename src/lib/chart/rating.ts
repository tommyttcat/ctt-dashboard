/* lib/chart/rating.ts — the CTT chart's one-line read of a ticker (owner, 1 Dec 2026: "a rating /
 * recommendation based off" the scan checklists and the RS / Stage / RMVE tiles).
 *
 * A transparent sum of what the side panel already shows — every point is listed on the card, weaknesses
 * first. NOT a backtested signal (the 9 Oct study found the scan scores did not rank winners), so the card
 * says so; it is a summary to read with the chart, not a buy call.
 *
 *   Scans   best colour: green +2, yellow +1, red −1; +1 more for two or more green scans
 *   RS      80+ +1 · 70-79 +½ · under 50 −1
 *   Stage   2 +1 · 1 0 · 3 −1 · 4 −2
 *   RMVE    trend / breakout up +1 · coil up +½ · stretched / climax / loaded −½ · any down regime −1
 *   RME     70+ (stretched over the 50 SMA) −½
 *   Strength (owner, 1 Dec 2026 — how strongly a check passed, not just that it did; the best reading across
 *           the scans, only from a passed check): volume pace 3x+ usual +½ · holding 90%+ of today's range +½
 *   Grade   4+ Strong · 2+ Constructive · ½+ Mixed · below Weak
 */

export type Tier = 'green' | 'yellow' | 'red';
export interface Hit { label: string; tier: string | null; checks: [string, boolean | null][] }
export interface ReadIn { hits: Hit[]; rs: number | null; stage: string | null; regime: string | null; rme: number | null }
export type Grade = 'Strong' | 'Constructive' | 'Mixed' | 'Weak';
export interface Read { grade: Grade; score: number; line: string; cons: string[]; pros: string[] }

const LINE: Record<Grade, string> = {
  Strong: 'Scans, trend and strength agree — on the watchlist; time the entry off the chart.',
  Constructive: 'Most of it lines up — worth watching; mind the weak spots.',
  Mixed: 'The picture is split — wait for it to resolve.',
  Weak: 'Trend or scans are against it — pass for now.',
};

export function cttRead({ hits, rs, stage, regime, rme }: ReadIn): Read {
  let score = 0;
  const pros: string[] = [], cons: string[] = [];
  const add = (n: number, why: string) => { score += n; (n > 0 ? pros : n < 0 ? cons : pros).push(`${why} (${n > 0 ? '+' : n < 0 ? '−' : '±'}${fmt(Math.abs(n))})`); };

  // Scans
  const greens = hits.filter(h => h.tier === 'green');
  const best = greens[0] ?? hits.find(h => h.tier === 'yellow') ?? hits.find(h => h.tier === 'red') ?? null;
  if (!hits.length) cons.push('Not on any scan today (0)');
  else if (best?.tier === 'green') add(2, `Green on ${best.label}`);
  else if (best?.tier === 'yellow') add(1, `Yellow on ${best.label}`);
  else if (best?.tier === 'red') add(-1, `Red on ${best.label}`);
  if (greens.length >= 2) add(1, `Green on ${greens.length} scans`);
  // The best scan's failed checks, as weaknesses ("(info)" lines don't decide a colour).
  for (const [label, ok] of best?.checks ?? []) if (ok === false && !/\(info/.test(label)) cons.push(label);

  // Standouts: how strongly the day checklist passed (parsed from the check labels the scans write).
  const topReading = (re: RegExp) => Math.max(-Infinity, ...hits.flatMap(h => h.checks.filter(([, ok]) => ok === true).map(([l]) => { const m = l.match(re); return m ? Number(m[1]) : -Infinity; })));
  const pace = topReading(/Volume pace[^(]*\((\d+(?:\.\d+)?)x\)/), hold = topReading(/today's range \((\d+)%\)/);
  if (pace >= 3) add(0.5, `Volume pace ${pace.toFixed(1)}x — standout`);
  if (hold >= 90) add(0.5, `Holding ${hold}% of today's range — near the high`);

  // RS
  if (rs != null) {
    if (rs >= 80) add(1, `RS ${rs} — leading`);
    else if (rs >= 70) add(0.5, `RS ${rs}`);
    else if (rs < 50) add(-1, `RS ${rs} — lagging`);
  }
  // Stage
  const st = stage?.[0];
  if (st === '2') add(1, `Stage ${stage} — uptrend`);
  else if (st === '3') add(-1, `Stage ${stage} — topping`);
  else if (st === '4') add(-2, `Stage ${stage} — downtrend`);
  else if (st === '1') cons.push(`Stage ${stage} — base, no trend yet (0)`);
  // RMVE regime
  if (regime) {
    const code = regime.slice(0, 3), up = regime.includes('↑'), down = regime.includes('↓');
    if (down) add(-1, `${REGIME[code] ?? code} ↓`);
    else if ((code === 'TRD' || code === 'BRK') && up) add(1, `${REGIME[code]} ↑`);
    else if (code === 'CIL' && up) add(0.5, 'Coiling ↑');
    else if (code === 'STR' || code === 'CLX' || code === 'LDD') add(-0.5, `${REGIME[code]} — stretched`);
  }
  if (rme != null && rme >= 70) add(-0.5, `RME ${Math.round(rme)} — extended over the 50 SMA`);

  const grade: Grade = score >= 4 ? 'Strong' : score >= 2 ? 'Constructive' : score >= 0.5 ? 'Mixed' : 'Weak';
  return { grade, score, line: LINE[grade], cons, pros };
}

const REGIME: Record<string, string> = { CIL: 'Coil', SPR: 'Spring', LDD: 'Loaded', BRK: 'Breakout', TRD: 'Trend', CLX: 'Climax', STR: 'Stretch', DFT: 'Drift' };
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n === 0.5 ? '½' : String(n));
