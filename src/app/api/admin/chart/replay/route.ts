// app/api/admin/chart/replay/route.ts — the Trading Desk's suggestion for one ticker (lib/tradePlan) and its replay odds
// (lib/timeMachine). Admin cookie only.
//
// GET ?s=SOXL → { s, name, basis, open, facts, day: {…plan, replay, verdict, wall} | null, dayWhy, swing: {…} | null, swingWhy }
//
// Cost (26 Dec 2026, measured): FMP's 5-minute history returns 6 sessions a call (60 KB), so 13 calls, plus a quote, two
// years of daily bars (148 KB) and 20 headlines (15 KB): about 860 KB of the 150 GB a month, per press of the button.
// A down fund (SOXS) also reads its up fund's quote and 60 days of daily bars, so the pair agrees (lib/fundPairs).
// KV: one mget of 11 keys, and one small write after the answer is sent (the verdict log, lib/platLog). No Webull, no timer. Browser-cached 1 minute. Admin-only: flat in subscribers.

import { NextResponse, after, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { etMinuteNow, setEarnings, setGroups, setMarketUp, volumeShareAt } from '@/lib/scans/checklist';
import { checkedFor } from '@/lib/scans/edge';
import { EXPOSURE_KEY } from '@/lib/exposure';
import { SYSTEM_SCORES_KEY } from '@/lib/system';
import { CATALYSTS_KEY, type CatalystsPayload } from '@/lib/catalysts';
import { BUYOUT } from '@/lib/desk';
import { pickBestNews } from '@/lib/indicators/news';
import { fmpToRaw } from '@/lib/indicators/newsAlt';
import { isInverse, readDay, readSwing, type PlanFacts, type ScanHit } from '@/lib/planRead';
import { HOLD, consolidation, swingPlan, volumeVsUsual, type DBar } from '@/lib/swingPlan';
import { etDateString, isTradingDay, nextTradingDay, rthClose, sessionsBetween } from '@/lib/marketCalendar';
import { dayLevels, swingLevels, wallFor, type Wall } from '@/lib/planLevels';
import { FULL_DAY, MIN_DAYS, fullSessions, replay, type Bar5 } from '@/lib/timeMachine';
import { suggest } from '@/lib/tradePlan';
import { leadOf, pairOf } from '@/lib/fundPairs';
import { PLAT_LOG_KEY, recKey, type PlatRec } from '@/lib/platLog';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Row = { date: string; open: number; high: number; low: number; close: number };
type Daily = Row & { volume: number };
type Quote = { price?: number; open?: number; previousClose?: number; name?: string; dayHigh?: number; dayLow?: number; volume?: number; changePercentage?: number };
/* [KV key, label, the scan's source key]: the Desk's list, plus the 100-Bagger. The page adds the lists it already holds. */
const SOURCES: [string, string, string | null][] = [
  ['stocks_in_play_v6', 'Stocks in Play', 'sip'], ['ep9m_v1', 'EP9M', 'ep9m'], ['swing_candidates_v1', 'Swing', 'swing'], ['consol_1021_v1', '10/21', 'coil'],
  ['vcp_v1', 'VCP', 'vcp'], ['daily_setups_v6', 'Daily', 'daily'], ['dvol_rows_v1', '$Vol', 'dvol'], ['hrs_results_v1', 'HRS', 'hrs'], ['multibagger_v1', '100-Bagger', null],
];
const BASE = 'https://financialmodelingprep.com/stable/';
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
const clock = (bar: number) => { const m = 570 + bar * 5, h = Math.floor(m / 60); return `${h > 12 ? h - 12 : h}:${String(m % 60).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };

export async function GET(req: NextRequest) {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!session?.isAdmin) return bad('unauthorized', 401);
  const s = (req.nextUrl.searchParams.get('s') || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return bad('That ticker looks wrong.');
  const key = (process.env.FMP_API_KEY || '').trim();
  if (!key) return bad('No price feed key.', 502);

  const today = etDateString(), min = etMinuteNow(), open = isTradingDay(today) && min >= 575 && min < rthClose(today);
  const next = isTradingDay(today) && min < 575 ? today : nextTradingDay(today);   // the session a plan made now is for
  const day = open ? today : next;
  const endBar = Math.min(FULL_DAY, (rthClose(day) - 570) / 5);
  const startBar = open ? Math.floor((min - 570) / 5) + 1 : 6;   // market shut: as if entered at 10:00
  const late = endBar - startBar < 3;

  const get = async (path: string): Promise<unknown[]> => {
    try { const r = await fetch(`${BASE}${path}&apikey=${key}`, { cache: 'no-store', signal: AbortSignal.timeout(15000) }); const j = r.ok ? await r.json() : []; return Array.isArray(j) ? j : []; } catch { return []; }
  };
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10), t0 = Date.parse(today);
  const pair = pairOf(s), twin = pair?.flip ? Promise.all([get(`quote?symbol=${pair.lead}`), get(`historical-price-eod/full?symbol=${pair.lead}&from=${iso(t0 - 60 * 864e5)}`)]) : null;
  const [quotes, daily, articles, dates, vals, ...pages] = await Promise.all([
    get(`quote?symbol=${s}`),
    get(`historical-price-eod/full?symbol=${s}&from=${iso(t0 - 730 * 864e5)}`),
    get(`news/stock?symbols=${s}&limit=20`),
    fetch(new URL('/api/earnings/upcoming', req.nextUrl.origin), { signal: AbortSignal.timeout(5000) }).then(r => r.json()).then(j => (j?.ok ? j.dates as Record<string, string> : null)).catch(() => null),
    kv.mget<unknown[]>(...SOURCES.map(x => x[0]), EXPOSURE_KEY, SYSTEM_SCORES_KEY, CATALYSTS_KEY).catch(() => null),
    ...Array.from({ length: 13 }, (_, i) => { const to = t0 - i * 7 * 864e5; return get(`historical-chart/5min?symbol=${s}&from=${iso(to - 6 * 864e5)}&to=${iso(to)}`); }),
  ]);
  const q = quotes[0] as Quote | undefined, rows = pages.flat() as Row[];
  if (!q?.price || !rows.length) return bad(`No prices found for ${s}.`, 404);

  /* Every full session, today's included once it is over; the replay pool. The suggestion reads the days before the one its
     price belongs to: today when open, else the last session (its open, and the close before it). */
  const over = isTradingDay(today) && min >= rthClose(today);
  const pool = fullSessions(rows, over ? '9999' : today);
  const lastDate = rows.reduce((a, r) => (r.date > a ? r.date : a), '').slice(0, 10), basis = open ? today : lastDate;
  const first = rows.filter(r => r.date.startsWith(basis)).reduce<Row | null>((a, r) => (!a || r.date < a.date ? r : a), null);
  const before = new Map([...pool].filter(([d]) => d < basis));
  const prior = [...before.values()].pop()?.[FULL_DAY - 1][5];
  if (prior && q.previousClose && Math.abs(q.previousClose / prior - 1) > 0.2) return bad(`${s}’s price history does not line up with today’s price, probably after a split. No suggestion.`, 422);
  const dayOpen = (open ? q.open : first?.open) ?? first?.open ?? q.price;

  /* Daily bars up to the session before, then that session from the live quote. */
  const past = (daily as Daily[]).filter(b => b.date < basis && b.close > 0 && b.low > 0).sort((a, b) => a.date.localeCompare(b.date)).map((b): DBar => ({ d: b.date, o: b.open, h: b.high, l: b.low, c: b.close, v: b.volume || 0 }));
  const bars: DBar[] = [...past, { d: basis, o: dayOpen, h: Math.max(q.dayHigh || 0, q.price), l: Math.min(q.dayLow || q.price, q.price), c: q.price, v: q.volume || 0 }];

  /* What the site already knows: scans, the morning catalyst read, the market. */
  const n = SOURCES.length, ex = vals?.[n] as { qqq?: number; sma200?: number } | null | undefined;
  const marketUp = ex && typeof ex.qqq === 'number' && typeof ex.sma200 === 'number' ? ex.qqq > ex.sma200 : null;
  setMarketUp(marketUp); setGroups((vals?.[n + 1] as { group?: Record<string, number> } | null)?.group ?? null);
  if (dates) setEarnings(dates);
  const scans: ScanHit[] = []; let rowNews: PlanFacts['news'] = null;
  SOURCES.forEach(([, label, src], i) => {
    const v = vals?.[i] as unknown, list = (Array.isArray(v) ? v : (v as { rows?: unknown[] } | null)?.rows ?? []) as Record<string, unknown>[];
    const row = list.find(r => String(r?.ticker ?? r?.symbol ?? r?.t ?? '').toUpperCase() === s);
    if (!row) return;
    scans.push({ label, tier: src ? checkedFor(src, row)?.tier ?? null : null });
    const head = typeof row.headline === 'string' ? row.headline.trim() : '', url = typeof row.catalystUrl === 'string' && /^https:/.test(row.catalystUrl) ? row.catalystUrl : null;
    if (!rowNews && head) rowNews = { text: head, url, when: `from the ${label} scan`, strong: row.newsCausal === true };
  });
  const cp = vals?.[n + 2] as CatalystsPayload | null | undefined;
  const fresh = cp?.runAt && Date.now() - Date.parse(cp.runAt) < 20 * 3600_000;
  const ci = fresh ? [...(cp.ranked ?? []), ...(cp.passed ?? [])].find(x => x.ticker?.toUpperCase() === s) : undefined;
  const best = pickBestNews((articles as Record<string, unknown>[]).map(a => fmpToRaw(a, s)), s);
  const news: PlanFacts['news'] = ci?.summary && !ci.tags?.includes('No news') ? { text: ci.summary, url: ci.url, when: `this morning’s read, graded ${ci.grade}`, strong: ci.grade.startsWith('A') }
    : best ? { text: best.title, url: best.url, when: best.ageLabel, strong: best.causal } : rowNews;

  const e = dates?.[s]?.slice(0, 10) ?? null, away = e && e >= day ? sessionsBetween(day, e) : null;
  const facts: PlanFacts & { halfDay: boolean; hadScans: boolean; earningsChecked: boolean } = {
    live: open, vol: rthClose(basis) < 960 ? null : volumeVsUsual(bars, q.volume ?? 0, open ? volumeShareAt(Math.max(min, 585)) : 1), base: consolidation(bars, q.price), news, scans,
    earnings: e && away != null && away <= 15 ? { date: e, sessions: away } : null, marketUp, inverse: isInverse(q.name ?? ''),
    buyout: BUYOUT.test(news?.text ?? ''), halfDay: rthClose(basis) < 960, hadScans: !!vals, earningsChecked: !!dates,
  };

  let dayWhy = late ? 'Too close to the close for a day trade. Try again after the bell.' : pool.size < MIN_DAYS ? `Only ${pool.size} full days of 5-minute prices. It needs ${MIN_DAYS}.` : '';
  const [lq, ld] = twin ? await twin : [quotes, daily];
  const lead = pair ? leadOf(pair, lq[0] as Quote | undefined, ld as Daily[], basis, open) : null;
  if (!dayWhy && pair && !lead) dayWhy = `${pair.lead}’s prices did not load, and they decide the side for both funds. Try again.`;
  const plan = dayWhy ? null : suggest({ sessions: before, price: q.price, open: dayOpen, prevClose: q.previousClose, startBar, endBar, lead: lead ?? undefined });
  const r = plan && replay({ sessions: pool, entry: plan.entry, stop: plan.stop, target: plan.target, startBar, endBar });
  if (!dayWhy && !r) dayWhy = 'Not enough to go on for a day trade right now.';
  const sw = swingPlan(bars, q.price);
  let until = day; for (let i = 1; i < HOLD; i++) until = nextTradingDay(until);

  /* What stands between each entry and its target. A warning beside the verdict, never part of it; undefined = could not be worked out. */
  const wall = (f: () => Wall | null) => { try { return f(); } catch { return undefined; } };
  const soFar = open ? rows.filter(x => x.date.startsWith(today)).sort((a, b) => a.date.localeCompare(b.date)).map((x): Bar5 => [today, (Number(x.date.slice(11, 13)) * 60 + Number(x.date.slice(14, 16)) - 570) / 5, x.open, x.high, x.low, x.close]).filter(b => b[1] >= 0 && b[1] < FULL_DAY) : [];
  const dayWall = plan ? wall(() => wallFor(dayLevels([...[...(open ? before : pool).values()].flat(), ...soFar], bars, open ? today : null, Date.now()), plan.entry, plan.target)) : undefined;
  const swingWall = sw ? wall(() => wallFor(swingLevels(bars, Date.now()), sw.entry, sw.target)) : undefined;

  /* The verdict log: the first press per ticker per day. Production only: local dev is wired to the live store. */
  const dv = plan && r ? readDay(plan, facts) : null, sv = sw ? readSwing(sw, facts) : null;
  const rec: PlatRec = { s, at: Date.now(), live: open, bar: startBar, end: endBar,
    ...(open && plan && r && dv ? { day: { c: dv.call, long: plan.long, e: plan.entry, st: plan.stop, tg: plan.target, on: day, until: day, pT: r.target, pS: r.stop } } : {}),
    ...(sw && sv ? { swing: { c: sv.call, long: true, e: sw.entry, st: sw.stop, tg: sw.target, on: day, until, pT: sw.odds.target, pS: sw.odds.stop } } : {}) };
  if ((rec.day || rec.swing) && process.env.VERCEL_ENV === 'production') after(() => kv.hsetnx(PLAT_LOG_KEY, recKey(day, s, open), rec).then(() => {}, () => {}));

  return NextResponse.json({
    s, name: q.name ?? '', basis, live: open, log: { on: day, bar: startBar, end: endBar }, facts, price: q.price, chg: q.changePercentage ?? null,
    day: plan && r && dv ? { ...dv, plan, r, on: day, from: clock(startBar), close: clock(endBar), minute: open ? min : null, closeMin: rthClose(day), wall: dayWall } : null, dayWhy,
    swing: sw && sv ? { ...sv, plan: sw, until, wall: swingWall } : null, swingWhy: sw ? '' : 'Needs about a year of daily prices for a swing plan.',
  }, { headers: { 'Cache-Control': 'private, max-age=60' } });
}
