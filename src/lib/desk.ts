/* lib/desk.ts — the Trading Desk (owner, 26 Dec 2026: "top stock recommendations and why with pros and cons …
 * a high level desk like SMB"). TapeDeck's tab beside News.
 *
 * Built from what the scans and the catalyst routine already saved: no model call, no new KV writes. A name's case
 * is every fact on its row that helps, against every fact that hurts, each in one plain line. The order is
 * points for minus points against, all listed on the card. NOT a tested signal: the site's earlier picks lost to
 * SPY (9 Oct 2026) and came down, so the page says what it is and gives no buy price.
 */

import { daysToEarnings, paceOf } from './scans/checklist';
import type { CatalystsPayload } from './catalysts';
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
  scans: string[]; score: number; stats: DeskStats;
}
export interface DeskPass { t: string; chg: number | null; reason: string }
export interface DeskMarket { stance: 'Risk on' | 'Selective' | 'Defensive' | 'Unknown'; line: string; facts: string[] }
export interface Desk { asOf: number | null; market: DeskMarket; day: DeskIdea[]; swing: DeskIdea[]; pass: DeskPass[]; looked: number;
  /** The day's volume leaders; `all` = the whole market, else only names on the scans. */
  volume?: { at: number; all: boolean; rows: ActiveRow[] } | null }

const DAY = new Set(['sip', 'ep9m', 'daily']);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const etDate = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
/* A deal price caps the stock: nothing left to trade. The company being bought, not the buyer. */
export const BUYOUT = /to be acquired|take (it |[\w ]{0,40})?private|go(ing)? private|agreed to be (bought|acquired)|\bbuyout\b|per (share|unit) (in )?cash/i;
/* Lists of what moved and routine filings say nothing about why. */
const EMPTY_NEWS = /stocks? (are )?moving|shares are (trading|moving)|movers\b|^why .*(stock|shares)|8-K: (executive|other|exhibits|shareholder)/i;
const cleanName = (s: string) => s.replace(/,?\s*(Class [A-Z]\b|Series \d+|Common (Stock|Shares)|Ordinary Shares|American Depositary).*$/i, '').trim();
const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`;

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

export function buildDesk({ scans, catalysts, exposure, asOf, today }: {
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

  const ideas: DeskIdea[] = [], pass: (DeskPass & { score: number })[] = [];
  for (const [t, { row: r, hits }] of names) {
    if (/^(ETF|ETN|ETV|FUND)$/i.test(text(r.type))) continue;
    const pros: string[] = [], cons: string[] = [];
    let score = 0;
    const pro = (n: number, s: string) => { score += n; pros.push(s); };
    const con = (n: number, s: string) => { score -= n; cons.push(s); };
    const price = num(r.price), chg = num(r.changePct), rs = num(r.rsRating) ?? num(r.rs), adr = num(r.adrPct) ?? num(r.atrPct);
    const greens = hits.filter(h => h.tier === 'green');
    const lead = greens[0] ?? hits.find(h => h.tier === 'yellow') ?? hits[0];
    const side: Side = DAY.has(lead.src) ? 'day' : 'swing';
    const read = reads.get(t);

    /* A one-word tag ("M&A", "Management") is not a reason; only a real headline or the routine's read is. */
    const story = read?.summary || [text(r.headline), text(r.thesis)].find(s => s && !EMPTY_NEWS.test(s)) || '';
    const url = read?.url || text(r.catalystUrl);
    if (BUYOUT.test(story) && chg != null && chg >= 15) { pass.push({ t, chg, reason: 'Being bought out, so the deal price caps it', score: -99 }); continue; }

    if (read && (read.grade === 'A★' || read.grade === 'A')) pro(1.5, `Strong news behind it (graded ${read.grade})`);
    else if (side === 'day' && story) pro(0.5, 'There is a news reason for the move');
    else if (side === 'day') con(0.5, 'No clear news behind the move');

    if (greens.length >= 2) pro(1, `Passes the checks on ${greens.length} scans (${greens.map(g => g.label).join(', ')})`);
    else if (greens.length) pro(1, `Passes the ${greens[0].label} checks`);

    if (rs != null) {
      if (rs >= 80) pro(1, `A market leader: relative strength ${Math.round(rs)} of 99`);
      else if (rs < 50) con(1, `Lagging the market: relative strength ${Math.round(rs)} of 99`);
    }
    const e21 = num(r.ema21), e50 = num(r.ema50), d21 = num(r.distToEma21), stage = text(r.stage).replace(/^Stage\s*/i, '');
    if (price != null && e21 != null && e50 != null) {
      if (price > e21 && price > e50 && r.ema21Rising === true) pro(1, 'Uptrend: above its rising 21-day and its 50-day average');
      else if (price < e50) con(1, 'Still under its 50-day average');
      else if (price < e21) con(0.5, 'Under its 21-day average');
    }
    if (/^4/.test(stage)) con(1, 'The bigger trend is still down');
    else if (/^3/.test(stage)) con(0.5, 'The bigger trend looks like it is topping');
    if (d21 != null && adr != null && adr > 0 && d21 / adr >= 2) con(d21 / adr >= 3 ? 1.5 : 1, `Stretched: ${d21.toFixed(0)}% above its 21-day average`);

    const pace = num(r.rvolPace) ?? num(r.rvol), hi = num(r.dayHigh) ?? num(r.high), lo = num(r.dayLow) ?? num(r.low);
    if (side === 'day' && pace != null) {
      if (pace >= 1.5) pro(pace >= 3 ? 1 : 0.5, `Trading ${pace.toFixed(1)}x its usual volume`);
      else if (pace < 1) con(1, `Volume is light, ${pace.toFixed(1)}x usual`);
    }
    if (side === 'day' && price != null && hi != null && lo != null && hi > lo) {
      const at = (price - lo) / (hi - lo);
      if (at >= 0.8) pro(0.5, 'Holding near the high of the day');
      else if (at < 0.5) con(1, 'Gave back more than half of the day’s range');
    }
    const dry = num(r.volDry);
    if (side === 'swing' && dry != null && dry <= 0.8) pro(0.5, 'Pulling in on quiet volume');
    const lh = num(r.lowerHigh);
    if (lh != null && lh > 0 && price != null && price < lh) con(0.5, `Its last bounce failed at $${lh.toFixed(2)}`);
    const off = num(r.pctOffHigh);
    if (off != null) { if (Math.abs(off) <= 10) pro(0.5, 'Within 10% of its 52-week high'); else if (Math.abs(off) > 25) con(0.5, `${Math.abs(off).toFixed(0)}% below its 52-week high, so sellers may be waiting`); }
    const growth = num((r._fund as { attrs?: { revGrowthPct?: number } } | undefined)?.attrs?.revGrowthPct);
    if (growth != null) { if (growth >= 20) pro(0.5, `Sales growing about ${growth.toFixed(0)}% a year`); else if (growth < 0) con(0.5, `Sales shrinking about ${Math.abs(growth).toFixed(0)}% a year`); }
    const short = num(r.shortPct);
    if (short != null && short >= 15) cons.push(`${short.toFixed(0)}% sold short: can squeeze, or can be right`);
    const dte = daysToEarnings({ ...r, ticker: t }, today);
    if (dte != null && dte >= 0 && dte <= 7) con(dte <= 3 ? 2 : 0.5, dte === 0 ? 'Reports earnings today' : `Reports earnings in ${dte} day${dte === 1 ? '' : 's'}`);
    if (adr != null && adr >= 8) cons.push(`Moves about ${adr.toFixed(0)}% a day, so size smaller`);
    if (market.stance === 'Defensive' && !cons.length) cons.push('The market is working against longs');

    const breaks = side === 'day'
      ? lo != null && price != null && lo < price ? { at: lo, what: 'the day’s low' } : null
      : e21 != null && price != null && e21 < price ? { at: e21, what: 'its 21-day average' }
      : e50 != null && price != null && e50 < price ? { at: e50, what: 'its 50-day average' } : null;
    const ph = num(r.priorSwingHigh), overhead = ph != null && price != null && ph > price ? { at: ph, what: 'the prior high' } : null;

    const liquid = (num(r.avgDollarVol) ?? (num(r.avgDollarVolM) != null ? num(r.avgDollarVolM)! * 1e6 : null) ?? num(r.dvol) ?? num(r.dVol) ?? 0) >= 20e6;
    const bad = lead.tier === 'red' || score < 1.5 || (dte != null && dte >= 0 && dte <= 3);
    if (bad) { if (cons.length) pass.push({ t, chg, reason: cons.slice(0, 2).join(' · '), score: score - Math.min(3, Math.abs(chg ?? 0) / 5) }); continue; }
    if (!liquid || price == null) continue;
    ideas.push({
      t, name: cleanName(read?.name || text(r.name)), sector: read?.sector || text(r.sector), side, price, chg,
      why: story || (side === 'swing' ? `${text(r.setupName) === 'EMA PB' ? 'A pullback to its short-term averages' : 'A pause'} in a leading trend, with no fresh news.` : `Up on volume (${chg != null ? pct(chg) : 'today'}), with no clear story.`),
      whyUrl: story && /^https:\/\//.test(url) ? url : null, pros, cons, breaks, overhead, scans: hits.map(h => h.label), score: Math.round(score * 10) / 10, stats: deskStats(r, asOf),
    });
  }
  const top = (s: Side) => ideas.filter(i => i.side === s).sort((a, b) => b.score - a.score || a.t.localeCompare(b.t)).slice(0, 4);
  return { asOf, market, day: top('day'), swing: top('swing'), looked: names.size,
    pass: pass.sort((a, b) => a.score - b.score).slice(0, 5).map(({ t, chg, reason }) => ({ t, chg, reason })) };
}

/** Made-up names for sample mode (?fixture=1), run through the real rules. */
export function sampleDesk(now: number): Desk {
  const base = { price: 100, changePct: 6.2, rsRating: 90, ema21: 95, ema50: 90, ema21Rising: true, distToEma21: 5, adrPct: 5, vol: 24e6, avgVol: 11e6, float: 178e6, dayHigh: 101, dayLow: 94, rvolPace: 2.5, avgDollarVol: 2e8, stage: 'Stage 2A', pctOffHigh: -4, volDry: 0.6, priorSwingHigh: 108 };
  const green = () => 'green' as const;
  const volume: Desk['volume'] = { at: now, all: true, rows: [['SOXS', 37, -3.9, 212e6, 1.6, 148], ['SOXL', 38.83, 4.1, 141e6, 1.3, 122], ['NVDA', 140.81, 5.2, 96e6, 2.1, 190], ['AAAA', 100, 6.2, 18e6, null, null]].map(([t, price, pct, vol, rvol, pctVol]) => ({ t, price, pct, vol, rvol, pctVol }) as ActiveRow) };
  return { volume, ...buildDesk({ asOf: now, catalysts: null, exposure: { qqq: 99, sma200: 100, breadth: 41 }, scans: [
    { src: 'sip', label: 'Stocks in Play', tierOf: green, rows: [{ ticker: 'AAAA', name: 'Sample Robotics', ...base, headline: 'Sample Robotics wins a five-year supply order from a large automaker', newsCausal: true, catalystUrl: 'https://example.com', shortPct: 22 },
      { ticker: 'BBBB', name: 'Sample Foods', ...base, changePct: 95, headline: 'Sample Foods to be acquired for $11.00 per share in cash' }, { ticker: 'CCCC', name: 'Sample Drilling', ...base, price: 80, rsRating: 12, stage: 'Stage 4B' }] },
    { src: 'swing', label: 'Swing', tierOf: green, rows: [{ symbol: 'DDDD', name: 'Sample Software', ...base, changePct: -0.8, setupName: 'EMA PB', lowerHigh: 104 }, { symbol: 'EEEE', name: 'Sample Medical', ...base, changePct: 0.4 }] },
  ] }) };
}
