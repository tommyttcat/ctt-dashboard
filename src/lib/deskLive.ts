/* lib/deskLive.ts — reads everything the Trading Desk needs and builds it. Server only. Shared by TapeDeck's route
 * (api/admin/chart/desk) and the scorekeeper (api/desk/log), so what is scored is exactly what was shown.
 *
 * Cost (29 Dec 2026): one KV mget of 14 keys (about half a MB), no writes; the edge-cached earnings dates and economic calendar. The
 * volume leaders' usual volume: ~4 KB of FMP a name, once a day. Before the open also one Webull ranking and FMP headlines for at
 * most 20 names (up to ~180 KB, kept 5 minutes), and a second Webull ranking for the gappers down (2 Jan 2027). */
import { kv } from '@vercel/kv';
import { setEarnings, setGroups, setMarketUp } from '@/lib/scans/checklist';
import { checkedFor } from '@/lib/scans/edge';
import { EXPOSURE_KEY } from '@/lib/exposure';
import { SYSTEM_SCORES_KEY } from '@/lib/system';
import { CATALYSTS_KEY, type CatalystsPayload } from '@/lib/catalysts';
import { buildDesk, leaderRows, type Desk } from '@/lib/desk';
import { buildPre, preShort, PRE_FROM, PRE_TO, type PreRow } from '@/lib/deskPre';
import { DESK_RECAP_KEY, type Recap } from '@/lib/deskLog';
import { topCatalyst, type TopCatalyst } from '@/lib/topCatalyst';
import { LEADERS_LIVE_KEY } from '@/lib/leaders';
import { finishGaps, preGaps } from '@/lib/gappers';
import { infoOf } from '@/lib/runnerInfo';
import { RUNNERS_KEY, finishActive, runnerRvol, type Runner, type RunnersStored } from '@/lib/scans/runners';
import { webullConfigured, webullGainersLosers, type WebullRankRow } from '@/lib/webull';
import { fetchFmpNewsBatched } from '@/lib/indicators/newsAlt';
import { pickBestNews, type PolygonNewsRaw } from '@/lib/indicators/news';
import { etClock } from '@/lib/chart/indicators';
import { closeMinutes, isTradingDay } from '@/lib/marketCalendar';

/* [KV key, label, the scan's source key] — the same list the side panel reads (app/api/admin/chart/context). */
const SOURCES: [string, string, string][] = [
  ['stocks_in_play_v6', 'Stocks in Play', 'sip'], ['ep9m_v1', 'EP9M', 'ep9m'],
  ['swing_candidates_v1', 'Swing', 'swing'], ['consol_1021_v1', '10/21', 'coil'], ['vcp_v1', 'VCP', 'vcp'],
  ['daily_setups_v6', 'Daily', 'daily'], ['dvol_rows_v1', '$Vol', 'dvol'],
  [LEADERS_LIVE_KEY, 'Liquid Leaders', 'leaders'],   // 29 Dec 2026: in for Hidden RS, same size (55 KB against 54)
];


export interface DeskLive extends Desk {
  phase: 'pre' | 'open' | 'shut'; preAt: number | null; preError?: boolean;
  events: { at: string; name: string }[]; recap: Recap | null; earningsChecked: boolean; catalyst: TopCatalyst | null;
}

let held: { key: string; at: number; news: Map<string, PolygonNewsRaw[]> } | null = null;
/** Webull's premarket gainers with their usual volume and headlines. Throws when the ranking cannot be read. */
async function premarketRows(ranked: WebullRankRow[], day: string, known: Map<string, { rs: number | null; adr: number | null }>): Promise<PreRow[]> {
  const short = preShort(ranked), syms = short.map(r => r.symbol), key = [...syms].sort().join(',');
  if (!syms.length) return [];
  /* A changed list asks again, so a new name never waits for its headline. */
  if (!held || held.key !== key || Date.now() - held.at > 290_000) held = { key, at: Date.now(), news: (await fetchFmpNewsBatched(syms, (process.env.FMP_API_KEY || '').trim(), 12_000)).index };
  const news = held.news;
  return Promise.all(short.map(async r => {
    const info = await infoOf(r.symbol, day).catch(() => ({ avg: null, fund: false })), n = pickBestNews(news.get(r.symbol), r.symbol), k = known.get(r.symbol);
    return { t: r.symbol, price: r.price, prev: r.preClose, vol: r.volume, avg: info.avg, fund: info.fund, headline: n?.title ?? '', causal: n?.causal ?? false, url: n?.url ?? null, rs: k?.rs ?? null, adr: k?.adr ?? null };
  }));
}

export async function readDesk(origin: string, now = Date.now()): Promise<DeskLive> {
  const clock = etClock(now), trading = isTradingDay(clock.date), pre = trading && clock.mins >= PRE_FROM && clock.mins < PRE_TO;
  const json = (path: string) => fetch(new URL(path, origin), { signal: AbortSignal.timeout(5000) }).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const [vals, dates, econ] = await Promise.all([
    kv.mget<unknown[]>(...SOURCES.map(x => x[0]), EXPOSURE_KEY, SYSTEM_SCORES_KEY, CATALYSTS_KEY, 'last_scan_time_v6', RUNNERS_KEY, DESK_RECAP_KEY),
    json('/api/earnings/upcoming').then(j => (j?.ok ? j.dates as Record<string, string> : null)),
    trading ? json('/api/econ') : null,
  ]);
  const n = SOURCES.length;
  const ex = vals[n] as { qqq?: number; sma200?: number; breadth?: number | null } | null;
  setMarketUp(ex && typeof ex.qqq === 'number' && typeof ex.sma200 === 'number' ? ex.qqq > ex.sma200 : null);
  setGroups((vals[n + 1] as { group?: Record<string, number> } | null)?.group ?? null);
  if (dates) setEarnings(dates);
  const scans = SOURCES.map(([, label, src], i) => {
    const v = vals[i] as unknown;
    if (src === 'leaders') return { src, label, rows: leaderRows(v as Parameters<typeof leaderRows>[0]), tierOf: () => null };
    const rows = (Array.isArray(v) ? v : (v as { rows?: unknown[] } | null)?.rows ?? []) as Record<string, unknown>[];
    return { src, label, rows, tierOf: (r: Record<string, unknown>) => checkedFor(src, r)?.tier ?? null };
  });
  const at = Number(vals[n + 3]), catalysts = vals[n + 2] as CatalystsPayload | null;
  const desk = buildDesk({ scans, catalysts, exposure: ex, asOf: Number.isFinite(at) && at > 0 ? at : null, swingOnly: pre });
  let preError = false, preRanks: WebullRankRow[] = [], gappers: Desk['gappers'] = null;
  if (pre) {
    const known = new Map<string, { rs: number | null; adr: number | null }>(), num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    for (const s of scans) for (const r of s.rows) { const t = String(r.ticker ?? r.symbol ?? '').toUpperCase(), k = known.get(t); known.set(t, { rs: k?.rs ?? num(r.rsRating) ?? num(r.rs), adr: k?.adr ?? num(r.adrPct) ?? num(r.atrPct) }); }
    const rank = (side: 'gainers' | 'losers') => (webullConfigured() ? webullGainersLosers('PRE_MARKET', side) : Promise.reject(new Error('Webull not configured'))), [ups, downs] = await Promise.allSettled([rank('gainers'), rank('losers')]);
    preRanks = [ups, downs].flatMap(x => (x.status === 'fulfilled' ? x.value : []));
    try { if (ups.status === 'rejected') throw ups.reason; const p = buildPre(await premarketRows(ups.value, clock.date, known), catalysts, clock.date); desk.day = p.day; desk.pass = [...p.pass, ...desk.pass].slice(0, 6); }
    catch (e) { console.error('desk premarket', e); preError = true; desk.day = []; }
  }
  /* Why a name moves: this morning's catalyst read, else the headline a scan row carries, else the premarket headlines already in hand. */
  const today = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const whyOn = (day: string) => (t: string): { text: string; url: string | null } | null => {
    const c = catalysts?.runAt && today(Date.parse(catalysts.runAt)) === day ? [...(catalysts.ranked ?? []), ...(catalysts.passed ?? [])].find(x => x.ticker?.toUpperCase() === t) : null;
    if (c?.summary) return { text: c.summary, url: c.url ?? null };
    if (!pre) for (const s of scans) { const r = s.rows.find(x => String(x.ticker ?? x.symbol ?? '').toUpperCase() === t) as Record<string, unknown> | undefined; if (typeof r?.headline === 'string' && r.headline.trim()) return { text: r.headline.trim(), url: typeof r.catalystUrl === 'string' ? r.catalystUrl : null }; }
    const n = pre ? pickBestNews(held?.news.get(t), t) : null;
    return n ? { text: n.title, url: n.url ?? null } : null;
  };
  const gapList = async (all: ReturnType<typeof preGaps>, at: number, early: boolean) => {
    const day = today(at), info = new Map<string, { avg: number | null; fund: boolean }>();
    await Promise.all(all.map(async g => { try { info.set(g.t, await infoOf(g.t, day)); } catch { /* shown without RVOL this time */ } }));
    return finishGaps(all, { at, pre: early, fund: t => info.get(t)?.fund === true, rvol: g => { const a = info.get(g.t)?.avg; return a ? +runnerRvol(g.vol, a, at, now).toFixed(1) : null; }, why: whyOn(day) });
  };
  if (pre && preRanks.length) gappers = await gapList(preGaps(preRanks), now, true);
  /* Highest volume: the whole market from the minute tick; until its first run, whatever the scans carry. */
  const st = vals[n + 4] as RunnersStored | null; let volume: Desk['volume'] = null;
  if (st?.at && st.act?.length) {
    const day = new Date(st.at).toLocaleDateString('en-CA', { timeZone: 'America/New_York' }), avg = new Map<string, number | null>();
    await Promise.all(st.act.map(async r => { try { avg.set(r.t, (await infoOf(r.t, day)).avg); } catch { /* shown without RVOL this time */ } }));
    volume = { at: st.at, all: true, rows: finishActive(st.act, st.at, t => avg.get(t)) };
  } else if (desk.asOf) {
    const by = new Map<string, Runner>(), avg = new Map<string, number>(), num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    for (const s of scans) for (const r of s.rows) {
      const t = String(r.ticker ?? r.symbol ?? '').toUpperCase(), vol = num(r.vol), price = num(r.price);
      if (t && price >= 3 && vol > (by.get(t)?.vol ?? 0)) { by.set(t, { t, price, pct: num(r.changePct), vol }); if (num(r.avgVol)) avg.set(t, num(r.avgVol)); }
    }
    volume = { at: desk.asOf, all: false, rows: finishActive([...by.values()].sort((a, b) => b.vol - a.vol).slice(0, 12), desk.asOf, t => avg.get(t)) };
  }
  /* The day's big releases still to come (times are ET). */
  const events = (Array.isArray(econ) ? econ as { event?: string; date?: string; country?: string; impact?: string }[] : [])
    .filter(e => e.impact === 'High' && e.country === 'US' && String(e.date).startsWith(clock.date))
    .map(e => ({ at: String(e.date).slice(11, 16), name: String(e.event ?? '').slice(0, 60) })).filter(e => +e.at.slice(0, 2) * 60 + +e.at.slice(3) >= clock.mins - 5).slice(0, 5);
  const { close } = closeMinutes(clock.date);
  if (!gappers && !pre && st?.at && st.gap) gappers = await gapList(st.gap, st.at, false);
  return { ...desk, volume, gappers, events, catalyst: topCatalyst(catalysts), recap: vals[n + 5] as Recap | null, phase: pre ? 'pre' : trading && clock.mins >= PRE_TO && clock.mins < close ? 'open' : 'shut', preAt: pre ? now : null, preError, earningsChecked: !!dates };
}
