/* lib/planRead.ts — Plan a Trade's verdicts (owner, 26 Dec 2026: "recommendations for day trade, swing trade … look at the
 * data, RVOL volume, catalysts, what scans it may show up in, is it consolidating"). Pure: the route gathers, this weighs.
 *
 * Each side gets points for and against, every one listed on the card: 2 or more = Worth a look, under 0.5 = Pass,
 * between = Mixed. NOT a tested signal, and the card says so. Consolidation is shown but not scored for swings: it did not
 * help in both halves of the test (scripts/backtest/swing-plan.ts). An inverse fund is never a swing: SOXS lost about 2% a try. */

import type { Suggestion } from './tradePlan';
import type { Base, Swing } from './swingPlan';

export type Call = 'Worth a look' | 'Mixed' | 'Pass';
export interface ScanHit { label: string; tier: 'green' | 'yellow' | 'red' | null }
export interface PlanFacts {
  live: boolean;                       // the market is open: volume is a pace, else the last session's total
  vol: number | null;                  // times its usual volume; null on a half day, which cannot be compared
  base: Base | null;
  news: { text: string; url: string | null; when: string; strong: boolean } | null;
  scans: ScanHit[];
  earnings: { date: string; sessions: number } | null;   // sessions from the one being planned; 0 = that day
  marketUp: boolean | null;            // QQQ above its 200-day average
  inverse: boolean; buyout: boolean;
}
export interface Verdict { call: Call; pros: string[]; cons: string[] }

export const isInverse = (name: string) => /\b(bear|inverse|short|ultrashort)\b(?!.{0,4}(term|duration|maturity|treasury|bond))/i.test(name) && /\b(etf|etn|shares|fund|trust|direxion|proshares|[23]x)\b/i.test(name);

const callOf = (score: number): Call => (score >= 2 ? 'Worth a look' : score < 0.5 ? 'Pass' : 'Mixed');
const usd = (n: number) => `$${n.toFixed(2)}`;
function tally() {
  let score = 0; const pros: string[] = [], cons: string[] = [];
  return { pros, cons, pro: (n: number, s: string) => { score += n; pros.push(s); }, con: (n: number, s: string) => { score -= n; cons.push(s); }, get score() { return score; } };
}

export function readDay(p: Suggestion, f: PlanFacts): Verdict {
  const t = tally(), way = p.long ? 'up' : 'down';
  if (p.agree === 3) t.pro(1, p.from ? `All three trend checks on ${p.from} point ${p.long ? 'down' : 'up'}, so this one goes ${way}` : `All three trend checks point ${way}`);
  else t.con(1, `The trend checks${p.from ? ` on ${p.from}` : ''} disagree. Splits like this made about nothing on past SOXL and SOXS days`);
  if (f.vol != null) {
    const v = `${f.vol.toFixed(1)}x its usual volume`;
    if (f.vol >= 1.5) t.pro(1, f.live ? `Trading ${v}` : `Traded ${v} last session`);
    else if (f.vol < 0.8) t.con(1, f.live ? `Volume is light, ${v}` : `Volume was light last session, ${v}`);
  }
  if (f.news?.strong) t.pro(1, 'Recent news that may explain the move');
  else if (!f.news) t.con(0.5, 'No clear news behind it');
  const green = f.scans.filter(s => s.tier === 'green'), red = f.scans.filter(s => s.tier === 'red');
  if (p.long && green.length) t.pro(1, `Passes the ${green.map(s => s.label).join(' and ')} checks`);
  else if (p.long && red.length) t.con(0.5, `Fails the ${red.map(s => s.label).join(' and ')} checks`);
  if (f.base) {
    const out = p.long ? 'above' : 'below';
    if (f.base.at === out) t.pro(1, `Moving ${p.long ? 'up' : 'down'} out of a ${f.base.days}-day consolidation`);
    else if (f.base.at === 'inside') t.con(0.5, `Still stuck inside a ${f.base.days}-day consolidation`);
  }
  if (f.marketUp != null) {
    const helps = (f.marketUp === p.long) !== f.inverse, where = `QQQ is ${f.marketUp ? 'above' : 'below'} its 200-day average`;
    if (helps) t.pro(0.5, `The market trend helps: ${where}`); else t.con(0.5, `The market trend is against it: ${where}`);
  }
  if (f.earnings?.sessions === 0) t.con(1, 'Reports earnings that day. It can gap past any stop');
  if (f.buyout) t.con(9, 'Being bought out, so the deal price caps it');
  return { call: callOf(t.score), pros: t.pros, cons: t.cons };
}

export function readSwing(p: Swing, f: PlanFacts): Verdict {
  const t = tally();
  let pass = false;
  const stop = (s: string) => { pass = true; t.con(0, s); };
  if (f.inverse) stop('This fund moves opposite to its market and loses value over time. SOXS swings lost about 2% a try in testing');
  if (f.buyout) stop('Being bought out, so the deal price caps it');
  if (!p.ok) stop(p.agree ? 'Not in an uptrend: above only one of its 21, 50 and 200-day averages' : 'Downtrend: below its 21, 50 and 200-day averages');
  else if (p.agree === 3) t.pro(1.5, 'Uptrend: above its 21, 50 and 200-day averages');
  else t.pro(0.5, 'Partly in an uptrend: above two of its three key averages');
  const green = f.scans.filter(s => s.tier === 'green'), red = f.scans.filter(s => s.tier === 'red');
  if (green.length) t.pro(1, `Passes the ${green.map(s => s.label).join(' and ')} checks`);
  else if (red.length) t.con(1, `Fails the ${red.map(s => s.label).join(' and ')} checks`);
  if (f.news?.strong) t.pro(0.5, 'Recent news that may explain the move');
  if (f.base?.at === 'below') t.con(1, `Fell out of the bottom of a ${f.base.days}-day consolidation`);
  if (f.marketUp != null && !f.inverse) {
    if (f.marketUp) t.pro(0.5, 'The market trend helps: QQQ is above its 200-day average'); else t.con(0.5, 'The market trend is against it: QQQ is below its 200-day average');
  }
  if (f.earnings) {
    const n = f.earnings.sessions, when = n === 0 ? 'that day' : `in ${n} trading day${n === 1 ? '' : 's'}`;
    if (n <= 3) stop(`Reports earnings ${when}. It can gap past any stop`);
    else if (n <= 10) t.con(1, `Reports earnings ${when}, inside the trade`);
  }
  return { call: pass ? 'Pass' : callOf(t.score), pros: t.pros, cons: t.cons };
}

/** The consolidation line, in one plain sentence. */
export function baseText(b: Base | null): string {
  if (!b) return 'Not consolidating: its recent range is normal or wide.';
  const box = `${b.days} days between ${usd(b.low)} and ${usd(b.high)}`;
  return b.at === 'inside' ? `Consolidating: ${box}.` : b.at === 'above' ? `Broke above a consolidation: ${box}.` : `Broke below a consolidation: ${box}.`;
}
