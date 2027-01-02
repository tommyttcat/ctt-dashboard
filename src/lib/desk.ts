/* lib/desk.ts — the Trading Desk (owner, 26 Dec 2026: "top stock recommendations and why with pros and cons …
 * a high level desk like SMB"). TapeDeck's tab beside News.
 *
 * Built from what the scans and the catalyst routine already saved: no model call, no new KV writes. A name's case
 * is every fact on its row that helps, against every fact that hurts, each in one plain line. NOT a tested signal:
 * the site's earlier picks lost to SPY (9 Oct 2026) and came down, so the page says what it is and gives no buy price.
 *
 * 29 Dec 2026 (owner: "seems like random stocks to me"): it was. Names tied on a handful of round points and the ties
 * were listed A to Z, law-firm ads and buyback notices counted as news, and a stock on 1.1x volume could be a day trade.
 * Now a name must pass every rule for its side first (DAY_RULES / SWING_RULES), and the order uses the size of each number.
 */

import { daysToEarnings, groupOf, paceOf } from './scans/checklist';
import type { CatalystsPayload } from './catalysts';
import type { Gappers } from './gappers';
import type { ActiveRow } from './scans/runners';

type Row = Record<string, unknown>;
export type Side = 'day' | 'swing';
export interface DeskScan { src: string; label: string; rows: Row[]; tierOf: (r: Row) => 'green' | 'yellow' | 'red' | null }
/** The card's numbers (owner, 26 Dec 2026: "VOL, $VOL, RVOL etc"), from the scan rows; null = no scan carries it. */
export interface DeskStats { vol: number | null; dvol: number | null; rvol: number | null; pctVol: number | null; rs: number | null; adr: number | null; stage: string; float: number | null }
export interface DeskIdea {
  t: string; name: string; sector: string; side: Side; price: number | null; chg: number | null;
  why: string; whyUrl: string | null; pros: string[]; cons: string[];
  breaks: { at: number; what: string } | null; overhead: { at: number; what: string } | null;
  hi?: number | null;   // the day's high, for the break-out alert (lib/chart/deskWatch)
  scans: string[]; score: number; stats: DeskStats;
}
export interface DeskPass { t: string; chg: number | null; reason: string }
export interface DeskMarket { stance: 'Risk on' | 'Selective' | 'Defensive' | 'Unknown'; line: string; facts: string[] }
export interface Desk { asOf: number | null; market: DeskMarket; day: DeskIdea[]; swing: DeskIdea[]; pass: DeskPass[]; looked: number;
  /** The day's volume leaders; `all` = the whole market, else only names on the scans. */
  volume?: { at: number; all: boolean; rows: ActiveRow[] } | null;
  gappers?: Gappers | null }

/** In play: a reason, real volume, a real move, and enough money trading to get in and out. */
export const DAY_RULES = { pace: 2, move: 3, dollars: 50e6, price: 5 };
/** A liquid leader resting in its uptrend. $100M and $10 are the Liquid Leaders floors. */
export const SWING_RULES = { rs: 85, adr: 3, dollars: 100e6, price: 10, stretch: 2, earnings: 5, wild: 8 };   // wild: 29 Dec 2026, names moving 8%+ a day lost 4% a pick since 2021 (scripts/backtest/desk-swing.ts)
export const DESK_MAX = 3;   // names a side (owner, 29 Dec 2026: fewer names, each with a plan)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const etDate = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
/* A deal price caps the stock: nothing left to trade. The company being bought, not the buyer. */
export const BUYOUT = /to be acquired|take (it |[\w ]{0,40})?private|go(ing)? private|agreed to be (bought|acquired)|\bbuyout\b|per (share|unit) (in )?cash/i;
/* Lists of what moved and routine filings say nothing about why. */
export const EMPTY_NEWS = /stocks? (are )?moving|shares are (trading|moving)|movers\b|^why .*(stock|shares)|8-K: (executive|other|exhibits|shareholder)|law (firm|offices)|SBS Law|class action|fraud investigation|investors? (have|who|with).*(opportunity|loss)|normal course issuer|highlights .*(leadership|track record)/i;
export const cleanName = (s: string) => s.replace(/,?\s*(Class [A-Z]\b|Series \d+|Common (Stock|Shares)|Ordinary Shares|American Depositary).*$/i, '').trim();

export function deskMarket(ex: { qqq?: number; sma200?: number; breadth?: number | null } | null): DeskMarket {
  const q = num(ex?.qqq), s = num(ex?.sma200), b = num(ex?.breadth);
  if (q == null || s == null || s <= 0) return { stance: 'Unknown', line: 'No market reading yet.', facts: [] };
  const off = (q / s - 1) * 100, up = off > 0;
  const facts = [`QQQ is ${Math.abs(off).toFixed(1)}% ${up ? 'above' : 'below'} its 200-day average`];
  if (b != null) facts.push(`${Math.round(b)}% of stocks are above their 40-day average`);
  const stance = up && (b == null || b >= 50) ? 'Risk on' : up || (b != null && b >= 50) ? 'Selective' : 'Defensive';
  const line = stance === 'Risk on' ? 'The market is helping. Normal size for good setups.'
    : stance === 'Selective' ? 'The market is mixed. Fewer names, and only the clearest ones.'
    : 'The market is working against longs. Smaller size, quicker exits, and passing is fine.';
  return { stance, line, facts };
}

export type VolKey = 't' | 'price' | 'pct' | 'vol' | 'dvol' | 'rvol' | 'pctVol';
/** The Highest volume table's order. Ties go to the bigger $VOL; a missing number is always last. */
export function sortVolume(rows: ActiveRow[], k: VolKey, up: boolean): ActiveRow[] {
  const d = (r: ActiveRow) => r.vol * r.price, val = (r: ActiveRow) => (k === 'dvol' ? d(r) : r[k]);
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x == null || y == null) return x == null && y == null ? d(b) - d(a) : x == null ? 1 : -1;
    const c = typeof x === 'string' ? x.localeCompare(String(y)) : x - (y as number);
    return c ? (up ? c : -c) : d(b) - d(a);
  });
}

/** RVOL is against usual for the time of day the scans ran; pctVol is today's shares as a percent of a usual full day. */
export function deskStats(r: Row, asOf: number | null): DeskStats {
  const vol = num(r.vol), price = num(r.price), avg = num(r.avgVol), raw = vol != null && avg ? vol / avg : num(r.rvol);
  let min = 960;
  if (asOf) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(asOf)).map(x => [x.type, x.value]));
    min = (+p.hour % 24) * 60 + +p.minute;
  }
  return {
    vol, dvol: num(r.dVol) ?? num(r.dvol) ?? (vol != null && price != null ? vol * price : null), rvol: num(r.rvolPace) ?? paceOf(raw, min), pctVol: raw != null ? Math.round(raw * 100) : null,
    rs: num(r.rsRating) ?? num(r.rs), adr: num(r.adrPct) ?? num(r.atrPct), stage: text(r.stage).replace(/^Stage\s*/i, ''), float: num(r.float),
  };
}

/** `swingOnly`: before the open the scans' day movers are yesterday's; lib/deskPre finds today's. */
export function buildDesk({ scans, catalysts, exposure, asOf, today, swingOnly = false }: {
  swingOnly?: boolean;
  scans: DeskScan[]; catalysts: CatalystsPayload | null; asOf: number | null; today?: string;
  exposure: { qqq?: number; sma200?: number; breadth?: number | null } | null;
}): Desk {
  const market = deskMarket(exposure);
  const names = new Map<string, { row: Row; hits: { src: string; label: string; tier: string | null }[] }>();
  for (const s of scans) for (const r of s.rows) {
    const t = (text(r.ticker) || text(r.symbol) || text(r.t)).toUpperCase();
    if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(t)) continue;
    const n = names.get(t) ?? { row: {}, hits: [] };
    for (const [k, v] of Object.entries(r)) if (n.row[k] == null && v != null) n.row[k] = v;   // the first scan's value stays
    if (!n.hits.some(h => h.src === s.src)) n.hits.push({ src: s.src, label: s.label, tier: s.tierOf(r) });
    names.set(t, n);
  }
  /* The routine's read counts only for the session the scans describe (over a weekend both are Friday's). */
  const same = catalysts?.runAt && asOf ? etDate(Date.parse(catalysts.runAt)) === etDate(asOf) : false;
  const reads = new Map((same ? [...(catalysts!.ranked ?? []), ...(catalysts!.passed ?? [])] : []).map(c => [c.ticker.toUpperCase(), c]));

  type Ranked = DeskIdea & { head: string };
  const ideas: Ranked[] = [], pass: (DeskPass & { weight: number })[] = [];
  for (const [t, { row: r, hits }] of names) {
    if (/^(ETF|ETN|ETV|FUND)$/i.test(text(r.type)) || /^ETF$/i.test(text(r.sector))) continue;
    const price = num(r.price), chg = num(r.changePct), rs = num(r.rsRating) ?? num(r.rs), adr = num(r.adrPct) ?? num(r.atrPct);
    if (price == null) continue;
    const read = reads.get(t), stats = deskStats(r, asOf), pace = stats.rvol, today$ = stats.dvol ?? 0;
    const avg$ = num(r.avgDollarVol) ?? (num(r.avgDollarVolM) != null ? num(r.avgDollarVolM)! * 1e6 : null) ?? (num(r.avgVol) != null ? num(r.avgVol)! * price : null) ?? 0;

    /* The scans mark whether a headline explains the move (newsCausal); one that does not is not a reason. */
    const head = [text(r.headline), text(r.thesis)].find(x => x && !EMPTY_NEWS.test(x)) || '';
    const story = read?.summary || (r.newsCausal === false ? '' : head);
    const url = (read?.summary ? read.url : text(r.catalystUrl)) || '';
    if (BUYOUT.test(story || head) && chg != null && chg >= 15) { pass.push({ t, chg, reason: 'Being bought out, so the deal price caps it', weight: Infinity }); continue; }

    const red = hits.length > 0 && hits.every(h => h.tier === 'red' || h.tier == null) && hits.some(h => h.tier === 'red');
    const dte = daysToEarnings({ ...r, ticker: t }, today), soon = (n: number) => dte != null && dte >= 0 && dte <= n;
    const due = dte === 0 ? 'Reports earnings today' : `Reports earnings in ${dte} day${dte === 1 ? '' : 's'}`;
    const d21 = num(r.distToEma21), e21 = num(r.ema21) ?? (d21 != null ? price / (1 + d21 / 100) : null), e50 = num(r.ema50), stage = stats.stage;
    const stretch = d21 != null && adr != null && adr > 0 ? d21 / adr : null, uptrend = e21 != null && e50 != null && price > e21 && price > e50 && r.ema21Rising === true;
    const hi = num(r.dayHigh) ?? num(r.high), lo = num(r.dayLow) ?? num(r.low), at = hi != null && lo != null && hi > lo ? (price - lo) / (hi - lo) : null;
    /* How much of today's gain is left, from yesterday's close: a gap up that holds has given back little, whatever its range since
       the open says (29 Dec 2026: IONQ, up 11% with 68% of its gain kept, was dropped at 45% of its range). */
    const was = chg != null && chg > -100 ? price / (1 + chg / 100) : null, kept = was != null && hi != null && hi > was ? (price - was) / (hi - was) : null;
    const D = DAY_RULES, S = SWING_RULES;

    const notDay = swingOnly ? 'Not moving enough today' : chg == null || chg < D.move ? 'Not moving enough today'
      : !story ? `Up ${chg.toFixed(0)}% with no news that explains it`
      : pace == null || pace < D.pace ? `Only ${pace?.toFixed(1) ?? '?'}x its usual volume`
      : price < D.price || Math.max(today$, avg$) < D.dollars ? 'Too small or too thin to trade cleanly'
      : kept != null && kept < 0.5 ? 'Already gave back more than half of today’s gain'
      : soon(3) ? due : red ? 'Fails the scan checks' : null;
    const notSwing = rs == null || rs < S.rs ? 'Not a market leader'
      : price < S.price || avg$ < S.dollars ? 'Too small or too thin to trade cleanly'
      : !uptrend || /^[34]/.test(stage) ? 'Not in an uptrend'
      : stretch != null && stretch >= S.stretch ? `A leader, but ${d21!.toFixed(0)}% above its 21-day average. Wait for a pullback`
      : adr == null || adr < S.adr ? 'Moves too little to be worth it'
      : adr >= S.wild ? `A leader, but it moves ${adr.toFixed(0)}% a day. Too wild to hold for days`
      : soon(S.earnings) ? due : red ? 'Fails the scan checks' : null;
    const side: Side | null = !notDay ? 'day' : !notSwing ? 'swing' : null;
    if (!side) {
      /* Worth saying no to out loud: today's movers, and leaders that are only too stretched or about to report. */
      const mover = !swingOnly && chg != null && chg >= D.move && hits.some(h => h.src !== 'leaders'), leader = rs != null && rs >= 90 && avg$ >= S.dollars && (/Wait for|Too wild/.test(notSwing!) || notSwing === due);
      if (leader || mover) pass.push({ t, chg, reason: leader ? notSwing! : notDay!, weight: Math.max(today$, 1) });
      continue;
    }

    const pros: string[] = [], cons: string[] = [];
    const more = growthOf(r), short = num(r.shortPct), dry = num(r.volDry), lh = num(r.lowerHigh), off = num(r.pctOffHigh), grp = groupOf({ ticker: t });
    let score = 0;
    if (side === 'day') {
      const top = read?.grade === 'A★' || read?.grade === 'A';
      score = (top ? 2 : 1) + Math.min(2, Math.log2(pace!) * 0.75) + Math.min(1.5, adr ? (chg! / adr) * 0.75 : 0.5) + (kept != null ? kept - 0.5 : 0) + Math.min(1, Math.log10(Math.max(today$, 1e6) / D.dollars) * 0.75);
      pros.push(top ? `Strong news behind it (graded ${read!.grade})` : 'News that explains the move', `Trading ${pace!.toFixed(1)}x its usual volume, ${short$(today$)} so far`);
      if (adr && chg! / adr >= 1) pros.push(`Already moved more than a usual day (${adr.toFixed(0)}%)`);
      if (at != null && at >= 0.8) pros.push('Holding near the high of the day');
      if (uptrend) pros.push('Above its rising 21-day and its 50-day average');
      if (/^4/.test(stage) || (e50 != null && price < e50)) cons.push('The bigger trend is still down, so a day trade only');
      else if (rs != null && rs < 50) cons.push(`Lagging the market before today: relative strength ${Math.round(rs)} of 99`);
      if (stretch != null && stretch >= 3) { score -= 0.5; cons.push(`Stretched: ${d21!.toFixed(0)}% above its 21-day average`); }
    } else {
      score = ((rs! - S.rs) / 14) * 2 + Math.min(1, Math.log10(avg$ / S.dollars)) + Math.min(1, adr! / 6) + (stretch != null ? 1 - Math.max(0, stretch) / S.stretch : 0);
      pros.push(`A market leader: relative strength ${Math.round(rs!)} of 99`);
      if (grp === 0) { score += 1; pros.push('In one of the strongest industry groups'); }
      else if (grp === 2) { score -= 0.5; cons.push('Its industry group is weak'); }
      pros.push(stretch != null && stretch <= 0.75 ? 'Close to its rising 21-day average' : 'Above its rising 21-day and its 50-day average');
      if (dry != null && dry <= 0.8) { score += 0.5; pros.push('Pulling in on quiet volume'); }
      if (off != null && Math.abs(off) <= 10) { score += 0.5; pros.push('Within 10% of its 52-week high'); }
      if (more != null && more >= 20) score += 0.5;
      if (lh != null && lh > 0 && price < lh) { score -= 0.5; cons.push(`Its last bounce failed at $${lh.toFixed(2)}`); }
      if (soon(14)) cons.push(due);
      if (market.stance === 'Defensive') cons.push('The market is working against swings, so start small');
    }
    if (more != null && more >= 20) pros.push(`Sales growing about ${more.toFixed(0)}% a year`);
    else if (more != null && more < 0) cons.push(`Sales shrinking about ${Math.abs(more).toFixed(0)}% a year`);
    if (off != null && Math.abs(off) > 25) cons.push(`${Math.abs(off).toFixed(0)}% below its 52-week high, so sellers may be waiting`);
    if (short != null && short >= 15) cons.push(`${short.toFixed(0)}% sold short: can squeeze, or can be right`);
    if (adr != null && adr >= 8) cons.push(`Moves about ${adr.toFixed(0)}% a day, so size smaller`);

    const breaks = side === 'day'
      ? lo != null && lo < price ? { at: lo, what: 'the day’s low' } : null
      : e21 != null && e21 < price ? { at: e21, what: 'its 21-day average' } : null;
    const ph = num(r.priorSwingHigh), overhead = ph != null && ph > price ? { at: ph, what: 'the prior high' } : null;
    ideas.push({
      t, name: cleanName(read?.name || text(r.name)), sector: read?.sector || text(r.sector), side, price, chg,
      why: story || (chg != null && chg >= 2 ? 'A leading stock moving up from near its 21-day average. No clear news today.' : 'A leading stock resting in its uptrend. No fresh news.'),
      whyUrl: story && /^https:\/\//.test(url) ? url : null, pros, cons, breaks, overhead, hi, scans: hits.map(h => h.label), score: Math.round(score * 100) / 100, stats, head,
    });
  }
  const top = (s: Side): DeskIdea[] => {
    const out: Ranked[] = [];
    for (const i of ideas.filter(x => x.side === s).sort((a, b) => b.score - a.score || (b.stats.dvol ?? 0) - (a.stats.dvol ?? 0))) {
      /* One card per story: the strongest name on it, with the others named there. */
      const twin = s === 'day' && i.head ? out.find(x => x.head === i.head) : undefined;
      if (twin) { const p = twin.pros.findIndex(x => x.startsWith('Same news is moving')); if (p < 0) twin.pros.push(`Same news is moving ${i.t} too`); else twin.pros[p] = twin.pros[p].replace(/ too$/, `, ${i.t} too`); continue; }
      out.push(i);
    }
    return out.slice(0, DESK_MAX).map(i => { const { head, ...idea } = i; void head; return idea; });
  };
  return { asOf, market, day: top('day'), swing: top('swing'), looked: names.size,
    pass: pass.sort((a, b) => b.weight - a.weight).slice(0, 6).map(({ t, chg, reason }) => ({ t, chg, reason })) };
}
const growthOf = (r: Row) => num((r._fund as { attrs?: { revGrowthPct?: number } } | undefined)?.attrs?.revGrowthPct);
export const short$ = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(1)}B` : `$${Math.round(n / 1e6)}M`);

/** Liquid Leaders rows (lib/leaders: $10+, $100M+ a day) in the scans' field names. */
export function leaderRows(live: { rsHigh?: unknown[]; priceHigh?: unknown[]; gainers?: unknown[]; volume?: unknown[] } | null): Row[] {
  const by = new Map<string, Row>();
  for (const x of [...(live?.rsHigh ?? []), ...(live?.priceHigh ?? []), ...(live?.gainers ?? []), ...(live?.volume ?? [])] as Row[]) {
    const t = text(x.t), price = num(x.price), vol = num(x.vol), track = num(x.track);
    if (!t || price == null || by.has(t)) continue;
    by.set(t, { ...x, ticker: t, name: x.n, changePct: x.chg, stage: x.stg, rvolPace: track != null ? 1 + track / 100 : null, dVol: vol != null ? vol * price : null, avgDollarVol: SWING_RULES.dollars });
  }
  return [...by.values()];
}

/** Made-up names for sample mode (?fixture=1), run through the real rules. */
export function sampleDesk(now: number): Desk {
  const base = { price: 100, changePct: 6.2, rsRating: 90, ema21: 95, ema50: 90, ema21Rising: true, distToEma21: 5, adrPct: 5, vol: 24e6, avgVol: 11e6, float: 178e6, dayHigh: 101, dayLow: 94, rvolPace: 2.5, avgDollarVol: 2e8, stage: 'Stage 2A', pctOffHigh: -4, volDry: 0.6, priorSwingHigh: 108 };
  const green = () => 'green' as const;
  const volume: Desk['volume'] = { at: now, all: true, rows: [['SOXS', 37, -3.9, 212e6, 1.6, 148], ['SOXL', 38.83, 4.1, 141e6, 1.3, 122], ['NVDA', 140.81, 5.2, 96e6, 2.1, 190], ['AAAA', 100, 6.2, 18e6, null, null]].map(([t, price, pct, vol, rvol, pctVol]) => ({ t, price, pct, vol, rvol, pctVol }) as ActiveRow) };
  return { volume, ...buildDesk({ asOf: now, catalysts: null, exposure: { qqq: 99, sma200: 100, breadth: 41 }, scans: [
    { src: 'sip', label: 'Stocks in Play', tierOf: green, rows: [{ ticker: 'AAAA', name: 'Sample Robotics', ...base, headline: 'Sample Robotics wins a five-year supply order from a large automaker', newsCausal: true, catalystUrl: 'https://example.com', shortPct: 22 },
      { ticker: 'BBBB', name: 'Sample Foods', ...base, changePct: 95, newsCausal: true, headline: 'Sample Foods to be acquired for $11.00 per share in cash' }, { ticker: 'CCCC', name: 'Sample Drilling', ...base, price: 80, rsRating: 12, stage: 'Stage 4B' }] },
    { src: 'swing', label: 'Swing', tierOf: green, rows: [{ symbol: 'DDDD', name: 'Sample Software', ...base, changePct: -0.8, setupName: 'EMA PB', lowerHigh: 104 }, { symbol: 'EEEE', name: 'Sample Medical', ...base, changePct: 0.4 }] },
  ] }) };
}
