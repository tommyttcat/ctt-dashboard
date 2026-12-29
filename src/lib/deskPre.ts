/* lib/deskPre.ts — the Trading Desk before the open (owner, 29 Dec 2026: "I need it to run in pre market too"). Pure.
 *
 * The scans' day rules need regular hours: pace is against a session that has not started. So from 4:00 to 9:40 ET the day side
 * comes from Webull's own premarket gainers instead, with rules that fit premarket trading. Swings still come from the scans.
 * NOT tested: there is no premarket history here to test on. lib/deskLog scores the 9:25 list every day instead. */
import { BUYOUT, DESK_MAX, EMPTY_NEWS, SWING_RULES, short$, type DeskIdea, type DeskPass } from './desk';
import type { CatalystsPayload } from './catalysts';

/** gap: % up on yesterday's close. share: premarket shares as a part of a usual FULL day. dollars: usual dollars a day, or `early` already traded. */
export const PRE_RULES = { gap: 4, price: 5, share: 0.03, dollars: 50e6, early: 10e6 };
export const PRE_FROM = 240, PRE_TO = 580;
export interface PreRow { t: string; name?: string; price: number; prev: number; vol: number; avg: number | null; fund: boolean; headline: string; causal: boolean; url: string | null; rs?: number | null; adr?: number | null }

/** Worth looking up: the cheap checks, before any news or volume read. Most dollars first. */
export const preShort = <T extends { symbol: string; price: number; changeRatio: number; volume: number }>(rows: T[], keep = 20): T[] =>
  rows.filter(r => /^[A-Z]{1,5}$/.test(r.symbol) && !/^[A-Z]{4}[RUW]$/.test(r.symbol) && r.price >= PRE_RULES.price && r.changeRatio * 100 >= PRE_RULES.gap && r.price * r.volume >= 250_000)
    .sort((a, b) => b.price * b.volume - a.price * a.volume).slice(0, keep);

export function buildPre(rows: PreRow[], catalysts: CatalystsPayload | null, day: string): { day: DeskIdea[]; pass: DeskPass[] } {
  const etDay = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const fresh = !!catalysts?.runAt && etDay(Date.parse(catalysts.runAt)) === day;
  const reads = new Map((fresh ? [...(catalysts!.ranked ?? []), ...(catalysts!.passed ?? [])] : []).map(c => [c.ticker.toUpperCase(), c]));
  const P = PRE_RULES, ideas: (DeskIdea & { head: string })[] = [], pass: (DeskPass & { w: number })[] = [];
  for (const r of rows) {
    if (r.fund || !(r.prev > 0)) continue;
    const chg = (r.price / r.prev - 1) * 100, now$ = r.vol * r.price, share = r.avg ? r.vol / r.avg : null, avg$ = (r.avg ?? 0) * r.price, read = reads.get(r.t);
    const head = r.headline && !EMPTY_NEWS.test(r.headline) ? r.headline : '', story = (read && !read.tags?.includes('No news') ? read.summary : '') || (r.causal ? head : '');
    const no = BUYOUT.test(story || head) && chg >= 15 ? 'Being bought out, so the deal price caps it'
      : chg < P.gap ? 'Not moving enough before the open'
      : !story ? `Up ${chg.toFixed(0)}% with no news that explains it`
      : r.price < P.price || (avg$ < P.dollars && now$ < P.early) ? 'Too small or too thin to trade cleanly'
      : share == null || share < P.share ? `Only ${share == null ? 'unknown' : `${(share * 100).toFixed(1)}%`} of a usual day has traded` : null;
    if (no) { pass.push({ t: r.t, chg, reason: no, w: now$ }); continue; }
    const top = read?.grade === 'A★' || read?.grade === 'A', adr = r.adr ?? null, pros: string[] = [], cons: string[] = [];
    pros.push(top ? `Strong news behind it (graded ${read!.grade})` : 'News that explains the move', `${short$(now$)} traded before the open, ${Math.round(share! * 100)}% of a usual full day`);
    if (r.rs != null && r.rs >= SWING_RULES.rs) pros.push(`Already a market leader: relative strength ${Math.round(r.rs)} of 99`);
    cons.push('Premarket prices are thin and can reverse at the open');
    if (chg >= 20) cons.push(`Already up ${chg.toFixed(0)}%, so late buyers carry the risk`);
    if (r.rs != null && r.rs < 50) cons.push(`Lagging the market before today: relative strength ${Math.round(r.rs)} of 99`);
    if (adr != null && adr >= 8) cons.push(`Moves about ${adr.toFixed(0)}% a day, so size smaller`);
    const score = (top ? 2 : 1) + Math.min(2, Math.log2(share! / P.share) * 0.6) + Math.min(1.5, adr ? (chg / adr) * 0.75 : 0.5) + Math.min(1, Math.max(0, Math.log10(now$ / 1e6) * 0.5));
    ideas.push({
      t: r.t, name: read?.name || r.name || '', sector: read?.sector || '', side: 'day', price: r.price, chg, why: story, whyUrl: (() => { const u = (read?.summary ? read.url : r.url) || ''; return /^https:\/\//.test(u) ? u : null; })(),
      pros, cons, breaks: { at: r.prev, what: 'yesterday’s close, which wipes out the gap' }, overhead: null, hi: null, scans: ['Premarket gainers'], score: Math.round(score * 100) / 100, head,
      stats: { vol: r.vol, dvol: now$, rvol: null, pctVol: share != null ? Math.round(share * 100) : null, rs: r.rs ?? null, adr, stage: '', float: null },
    });
  }
  const seen = new Set<string>(), day3: DeskIdea[] = [];
  for (const { head, ...i } of ideas.sort((a, b) => b.score - a.score || (b.stats.dvol ?? 0) - (a.stats.dvol ?? 0))) {
    if (head && seen.has(head)) continue;
    seen.add(head); day3.push(i);
  }
  return { day: day3.slice(0, DESK_MAX), pass: pass.sort((a, b) => b.w - a.w).slice(0, 4).map(({ t, chg, reason }) => ({ t, chg, reason })) };
}
