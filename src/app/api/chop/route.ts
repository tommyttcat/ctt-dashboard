import { NextResponse } from 'next/server';
import { kv } from '@vercel/kv';
import { CACHE, cacheHeaders, noCacheHeaders } from '@/lib/httpCache';
import { choppiness, CHOP_PERIOD_DEFAULT } from '@/lib/indicators/chop';
import { webullConfigured, webullBars, webullDailyBarsWithToday } from '@/lib/webull';
import { compatFetch } from '@/lib/data/fmpCompat';

/* CHOP regime route — v1.2
   ------------------------------------------------------------------
       CHOP = 100 × log10( Σ TR(n) / (maxHigh(n) − minLow(n)) ) / log10(n)

   Distance travelled over ground covered. A tape that moves 8% in
   total to end 8% higher has a low ratio and a low score: it trended.
   One that moves 8% and ends flat has a high ratio and a high score:
   it churned.

   v1.1: + INTRADAY leg (14 × 15-minute bars ≈ 3.5 hours).
   v1.2: closed bars only; TTL matched to the bar period; feed delay
         stated on the wire.
   v1.3: intraday leg reads today's 5-minute session bars once there are
         enough (see SESSION_BAR_MINUTES); 15m bars before that.

   WHY A SECOND TIMEFRAME AND NOT AN EMA. The strip's claim is that
   chop is DIRECTIONALLY AGNOSTIC — it says whether a range resolves,
   not which way. Adding a direction measure to that track would put
   two incompatible readings on one axis. A second CHOP reading is the
   same measurement at a different resolution, so both markers share
   units and the DISTANCE BETWEEN THEM is itself meaningful:

       daily choppy + intraday trending   range starting to break
       daily trending + intraday choppy   trend intact, today digests
       both choppy                        stand down
       both trending                      press it

   The second row is the point. A 14-day window cannot see a session
   that has just started going somewhere; by the time the daily reading
   moves, the break is days old. The first live daily reading shifted
   0.25 points day-over-day — that is the velocity problem this solves.

   ------------------------------------------------------------------
   THE FEED IS 15-MINUTE DELAYED, and on a 15-minute bar series that
   is almost exactly one bar period. Three things follow.

   1. THE NEWEST VISIBLE BAR IS ALREADY CLOSED, most of the time. The
      partial-bar problem that would normally plague an intraday
      indicator is mostly solved by the delay itself.

   2. IT IS ONLY MOSTLY SOLVED, so the last bar is dropped anyway.
      The delay boundary is approximate and a forming bar can slip
      through near the edge; a partial bar's high and low keep widening
      until it closes, which makes the range term twitch for reasons
      that are not structure. Fetching PERIOD+2 and discarding the
      newest costs one extra bar and removes the failure mode
      entirely. See dropForming().

   3. POLLING FASTER THAN THE BAR PERIOD GAINS NOTHING. New data
      arrives once per 15 minutes. The plan allows unlimited calls so
      the extra requests are free, but they return an identical
      reading — and a number that refreshes without changing invites
      the belief that it was checked and confirmed. TTL is the bar
      period for that reason, not for cost.

   The honest description of the intraday marker is "the last ~3.5
   hours, as of roughly 15 minutes ago". Still vastly more current
   than a 14-day window, and the divergence read works regardless:
   a range starting to break shows up here hours before the daily
   reading notices, delay included.
   ------------------------------------------------------------------ */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const CHOP_PERIOD = CHOP_PERIOD_DEFAULT;
const CACHE_KEY = 'chop_regime_v2';

const INTRADAY_BAR_MINUTES = 15;
const HOURLY_BAR_MINUTES = 60;

/* SESSION leg — v1.3, 3 Nov 2026. Once today's regular session has enough
   closed 5-minute bars, the intraday leg reads TODAY ONLY instead of the last
   14 fifteen-minute bars. The 15m window at 10:00 ET was mostly pre-market
   plus yesterday's close, so a session that opened into a tight whipsaw
   (QQQ 3 Nov: 9:35-10:05 inside a $3 range, 5m CHOP 60) read as the tail of
   the prior day's clean sell-off (composite 44, MIXED). Up to 14 bars = the
   last 70 minutes; at least 6 measured bars, so it takes over at 10:05 ET.
   Before that, and on any day the session has not started, the 15m leg below
   runs exactly as before. Not backtested: the bands were measured on daily
   bars, and a 5m reading on 6-14 bars is noisier than either. */
const SESSION_BAR_MINUTES = 5;
const SESSION_MIN_PERIOD = 6;

/* Feed delay, in minutes, FOR THE FMP FALLBACK (Polygon's 15 until 21 Dec 2026). Since 10 Sep 2026 the
   bars come from Webull's real-time Level 1 feed first (delay 0); each leg
   records the delay of whichever feed actually served it, and the payload
   carries that per leg so the component labels the marker honestly. */
const FEED_DELAY_MINUTES = 1;
const WEBULL_DELAY_MINUTES = 0;

/* Daily leg: a daily-bar metric, so this is generous. Intraday leg: one bar
   period — never more than a single bar behind what the feed can offer, and
   no refresh that returns the same number twice. */
const CACHE_TTL_DAILY = 900;
const CACHE_TTL_INTRADAY = SESSION_BAR_MINUTES * 60;
const CACHE_TTL_HOURLY = HOURLY_BAR_MINUTES * 60;

// Calendar days back for the daily leg. 14 trading bars plus one for the
// first true range, plus one more for the shifted previous window, plus
// holiday slack.
const LOOKBACK_DAYS = 40;

// Three days covers 14 fifteen-minute bars even across a weekend.
const LOOKBACK_INTRADAY_DAYS = 3;

// 14 sixty-minute bars = ~2 trading days. 10 calendar days handles weekends.
const LOOKBACK_HOURLY_DAYS = 10;

// QQQ carries more weight than SPY because the setups this dashboard
// surfaces are momentum and growth names — they track the Nasdaq's regime
// far more closely. SPY catches the case where QQQ alone is distorted by
// two or three mega-caps.
const WEIGHT_QQQ = 0.6;
const WEIGHT_SPY = 0.4;

interface Bar {
  h: number;
  l: number;
  c: number;
  t: number;
}

const ymd = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function fetchBars(
  symbol: string,
  apiKey: string,
  opts: { multiplier: number; timespan: 'day' | 'minute'; lookbackDays: number; limit: number; paginate?: boolean }
): Promise<Bar[]> {
  const to = new Date();
  const from = new Date();
  from.setDate(from.getDate() - opts.lookbackDays);

  // FMP via lib/data/fmpCompat (Polygon until 21 Dec 2026); `apiKey` only gates the call. One page: no next_url.
  void apiKey;
  const firstUrl =
    `/v2/aggs/ticker/${symbol}/range/${opts.multiplier}/${opts.timespan}/${ymd(from)}/${ymd(to)}` +
    `?adjusted=true&sort=asc&limit=${opts.limit}`;

  const all: Bar[] = [];
  const maxPages = opts.paginate ? 5 : 1;
  let nextUrl: string | null = firstUrl;

  for (let page = 0; page < maxPages && nextUrl; page++) {
    const res = await compatFetch(nextUrl);
    if (!res.ok) throw new Error(`Bars ${symbol} ${opts.multiplier}${opts.timespan} returned ${res.status}`);

    const data: any = await res.json();
    if (data && Array.isArray(data.results)) {
      for (const b of data.results) {
        if (b && typeof b.h === 'number' && typeof b.l === 'number' && typeof b.c === 'number') {
          all.push({ h: b.h, l: b.l, c: b.c, t: b.t });
        }
      }
    }

    nextUrl = opts.paginate && data?.next_url
      ? String(data.next_url)
      : null;
  }

  return all;
}

/* Webull first, Polygon on any failure or empty result. Returns the bars and
   the delay of the feed that produced them. Webull bars arrive oldest-first
   with the same open-time stamping as Polygon, so dropForming() and the
   hourly bucketing below work unchanged. */
type Sourced = { bars: Bar[]; delayMinutes: number };
async function withFallback(
  webull: () => Promise<Bar[]>,
  polygon: () => Promise<Bar[]>,
): Promise<Sourced> {
  if (webullConfigured()) {
    try {
      const bars = await webull();
      if (bars.length > 0) return { bars, delayMinutes: WEBULL_DELAY_MINUTES };
    } catch (e) {
      console.error('[chop] Webull bars failed, using Polygon:', (e as Error)?.message || e);
    }
  }
  return { bars: await polygon(), delayMinutes: FEED_DELAY_MINUTES };
}

const sinceMs = (days: number) => Date.now() - days * 86_400_000;
const toBar = (b: { t: number; h: number; l: number; c: number }): Bar => ({ t: b.t, h: b.h, l: b.l, c: b.c });

/* Daily bars include today's forming bar on both feeds, as the daily leg
   always has (the previous reading is the same window shifted one bar).
   Webull serves closed daily bars only, so today's is built from the snapshot. */
const fetchDailyBars = (symbol: string, apiKey: string): Promise<Sourced> =>
  withFallback(
    async () => (await webullDailyBarsWithToday(symbol, 80)).filter(b => b.t >= sinceMs(LOOKBACK_DAYS)).map(toBar),
    () => fetchBars(symbol, apiKey, { multiplier: 1, timespan: 'day', lookbackDays: LOOKBACK_DAYS, limit: 120 }),
  );

/* 15-minute bars. Extended-hours bars are NOT filtered out, deliberately: a
   pre-market range that price then respects all session is part of the
   structure, and dropping it would make the first two hours of the reading
   depend on bars that no longer exist by mid-morning. The cost is that a thin
   overnight session can inflate the range term; the alternative — a window
   that silently changes shape at 09:30 — is worse. */
const EXT_SESSIONS: Array<'PRE' | 'RTH' | 'ATH'> = ['PRE', 'RTH', 'ATH'];
const fetchIntradayBars = (symbol: string, apiKey: string): Promise<Sourced> =>
  withFallback(
    async () => (await webullBars(symbol, 'M15', 400, { sessions: EXT_SESSIONS })).filter(b => b.t >= sinceMs(LOOKBACK_INTRADAY_DAYS)).map(toBar),
    () => fetchBars(symbol, apiKey, { multiplier: 15, timespan: 'minute', lookbackDays: LOOKBACK_INTRADAY_DAYS, limit: 400 }),
  );

async function fetchHourlyBars(symbol: string, apiKey: string): Promise<Sourced> {
  const { bars: raw, delayMinutes } = await withFallback(
    async () => (await webullBars(symbol, 'M15', 1200, { sessions: EXT_SESSIONS })).filter(b => b.t >= sinceMs(LOOKBACK_HOURLY_DAYS)).map(toBar),
    () => fetchBars(symbol, apiKey, {
      multiplier: 15,
      timespan: 'minute',
      lookbackDays: LOOKBACK_HOURLY_DAYS,
      limit: 500,
      paginate: true,
    }),
  );
  const byHour = new Map<number, Bar[]>();
  for (const b of raw) {
    const hourKey = Math.floor(b.t / 3_600_000) * 3_600_000;
    let bucket = byHour.get(hourKey);
    if (!bucket) { bucket = []; byHour.set(hourKey, bucket); }
    bucket.push(b);
  }
  const bars = Array.from(byHour.entries())
    .sort(([a], [b]) => a - b)
    .map(([t, bars]) => ({
      t,
      h: Math.max(...bars.map(b => b.h)),
      l: Math.min(...bars.map(b => b.l)),
      c: bars[bars.length - 1].c,
    }));
  return { bars, delayMinutes };
}

/* Drop the newest bar if its period has not elapsed.

   Polygon stamps a bar with its OPENING time, so the 10:30 bar covers
   10:30-10:45 and is complete only once 10:45 has passed. With a 15-minute
   delayed feed the newest visible bar is usually closed already — but "usually"
   is not a guarantee near the delay boundary, and a partial bar's high and low
   keep widening, which moves the range term without any change in structure.

   Cheap to be certain: fetch two spare bars, drop one when in doubt. */
function dropForming(bars: Bar[], barMinutes: number): Bar[] {
  if (bars.length === 0) return bars;
  const last = bars[bars.length - 1];
  const closesAt = last.t + barMinutes * 60 * 1000;
  return Date.now() < closesAt ? bars.slice(0, -1) : bars;
}

const zoneOf = (v: number): 'trend' | 'mixed' | 'chop' =>
  v <= 38.2 ? 'trend' : v >= 61.8 ? 'chop' : 'mixed';

// Weighted blend that degrades to whichever benchmark is available rather
// than dropping to null when one feed is short.
const blend = (a: number | null, b: number | null): number | null => {
  if (a != null && b != null) return a * WEIGHT_QQQ + b * WEIGHT_SPY;
  return a ?? b ?? null;
};

interface DailyLeg {
  qqq: number | null;
  qqqPrev: number | null;
  spy: number | null;
  spyPrev: number | null;
  blended: number | null;
  blendedPrev: number | null;
  barsUsed: { qqq: number; spy: number };
  feedDelayMinutes: number;
  computedAt: string;
}

interface IntradayLeg {
  qqq: number | null;
  spy: number | null;
  blended: number | null;
  barsUsed: { qqq: number; spy: number };
  droppedForming: boolean;
  lastBarAt: string | null;
  feedDelayMinutes: number;
  computedAt: string;
  /* Set on the intraday leg only: which bars it was measured on. Absent on
     legs cached before v1.3, which were always 14 x 15m. */
  barMinutes?: number;
  windowMinutes?: number;
}

async function computeDailyLeg(apiKey: string): Promise<DailyLeg> {
  const empty: Sourced = { bars: [], delayMinutes: FEED_DELAY_MINUTES };
  const [qqqSrc, spySrc] = await Promise.all([
    fetchDailyBars('QQQ', apiKey).catch(() => empty),
    fetchDailyBars('SPY', apiKey).catch(() => empty),
  ]);
  const qqqBars = qqqSrc.bars;
  const spyBars = spySrc.bars;
  const feedDelayMinutes = Math.max(qqqSrc.delayMinutes, spySrc.delayMinutes);

  // The previous reading uses the same window shifted back one bar, so `prev`
  // is genuinely yesterday's CHOP rather than a stale copy of today's.
  const qqq = choppiness(qqqBars, CHOP_PERIOD);
  const qqqPrev = choppiness(qqqBars.slice(0, -1), CHOP_PERIOD);
  const spy = choppiness(spyBars, CHOP_PERIOD);
  const spyPrev = choppiness(spyBars.slice(0, -1), CHOP_PERIOD);

  return {
    qqq,
    qqqPrev,
    spy,
    spyPrev,
    blended: blend(qqq, spy),
    blendedPrev: blend(qqqPrev, spyPrev),
    barsUsed: { qqq: qqqBars.length, spy: spyBars.length },
    feedDelayMinutes,
    computedAt: new Date().toISOString(),
  };
}

const etDay = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
const etMinuteOf = (ms: number): number => {
  const [h, m] = new Date(ms)
    .toLocaleTimeString('en-GB', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false })
    .split(':').map(Number);
  return (h % 24) * 60 + m;
};

/* Today's regular-session 5-minute bars, closed only, oldest first. Webull
   with no `sessions` serves regular hours; the Polygon fallback is filtered
   to 09:30-16:00 ET here. */
async function fetchSessionBars(symbol: string, apiKey: string): Promise<Sourced> {
  const { bars, delayMinutes } = await withFallback(
    async () => (await webullBars(symbol, 'M5', 100)).filter(b => b.t >= sinceMs(1)).map(toBar),
    () => fetchBars(symbol, apiKey, { multiplier: 5, timespan: 'minute', lookbackDays: 1, limit: 500 }),
  );
  const today = etDay(Date.now());
  const rth = bars.filter(b => etDay(b.t) === today && etMinuteOf(b.t) >= 570 && etMinuteOf(b.t) < 960);
  return { bars: dropForming(rth, SESSION_BAR_MINUTES), delayMinutes };
}

/* The session reading, or null when either benchmark has too few bars yet.
   Both must qualify so the blend never silently becomes QQQ-only. */
async function computeSessionLeg(apiKey: string): Promise<IntradayLeg | null> {
  const empty: Sourced = { bars: [], delayMinutes: FEED_DELAY_MINUTES };
  const [qqqSrc, spySrc] = await Promise.all([
    fetchSessionBars('QQQ', apiKey).catch(() => empty),
    fetchSessionBars('SPY', apiKey).catch(() => empty),
  ]);
  const period = Math.min(CHOP_PERIOD, qqqSrc.bars.length - 1, spySrc.bars.length - 1);
  if (period < SESSION_MIN_PERIOD) return null;

  const qqq = choppiness(qqqSrc.bars, period);
  const spy = choppiness(spySrc.bars, period);
  if (qqq == null || spy == null) return null;
  const newest = Math.max(qqqSrc.bars[qqqSrc.bars.length - 1].t, spySrc.bars[spySrc.bars.length - 1].t);

  return {
    qqq,
    spy,
    blended: blend(qqq, spy),
    barsUsed: { qqq: period + 1, spy: period + 1 },
    droppedForming: true,
    lastBarAt: new Date(newest).toISOString(),
    feedDelayMinutes: Math.max(qqqSrc.delayMinutes, spySrc.delayMinutes),
    computedAt: new Date().toISOString(),
    barMinutes: SESSION_BAR_MINUTES,
    windowMinutes: period * SESSION_BAR_MINUTES,
  };
}

async function computeIntradayLeg(apiKey: string): Promise<IntradayLeg> {
  const session = await computeSessionLeg(apiKey).catch(() => null);
  if (session) return session;

  const empty: Sourced = { bars: [], delayMinutes: FEED_DELAY_MINUTES };
  const [qqqSrc, spySrc] = await Promise.all([
    fetchIntradayBars('QQQ', apiKey).catch(() => empty),
    fetchIntradayBars('SPY', apiKey).catch(() => empty),
  ]);
  const rawQqq = qqqSrc.bars;
  const rawSpy = spySrc.bars;
  const feedDelayMinutes = Math.max(qqqSrc.delayMinutes, spySrc.delayMinutes);

  const qqqBars = dropForming(rawQqq, INTRADAY_BAR_MINUTES);
  const spyBars = dropForming(rawSpy, INTRADAY_BAR_MINUTES);
  const droppedForming = qqqBars.length < rawQqq.length || spyBars.length < rawSpy.length;

  const qqq = choppiness(qqqBars, CHOP_PERIOD);
  const spy = choppiness(spyBars, CHOP_PERIOD);

  /* Timestamp of the newest CLOSED bar, not the time this ran. On a weekend
     or after hours those differ by days, and the component needs to know the
     reading describes Friday afternoon rather than right now — otherwise a
     stale intraday marker beside a current daily one implies a divergence
     that is really just the clock. */
  const newest = Math.max(
    qqqBars.length ? qqqBars[qqqBars.length - 1].t : 0,
    spyBars.length ? spyBars[spyBars.length - 1].t : 0
  );

  return {
    qqq,
    spy,
    blended: blend(qqq, spy),
    barsUsed: { qqq: qqqBars.length, spy: spyBars.length },
    droppedForming,
    lastBarAt: newest > 0 ? new Date(newest).toISOString() : null,
    feedDelayMinutes,
    computedAt: new Date().toISOString(),
    barMinutes: INTRADAY_BAR_MINUTES,
    windowMinutes: CHOP_PERIOD * INTRADAY_BAR_MINUTES,
  };
}

async function computeHourlyLeg(apiKey: string): Promise<IntradayLeg> {
  const empty: Sourced = { bars: [], delayMinutes: FEED_DELAY_MINUTES };
  const [qqqSrc, spySrc] = await Promise.all([
    fetchHourlyBars('QQQ', apiKey).catch(() => empty),
    fetchHourlyBars('SPY', apiKey).catch(() => empty),
  ]);
  const rawQqq = qqqSrc.bars;
  const rawSpy = spySrc.bars;
  const feedDelayMinutes = Math.max(qqqSrc.delayMinutes, spySrc.delayMinutes);

  const qqqBars = dropForming(rawQqq, HOURLY_BAR_MINUTES);
  const spyBars = dropForming(rawSpy, HOURLY_BAR_MINUTES);
  const droppedForming = qqqBars.length < rawQqq.length || spyBars.length < rawSpy.length;

  const qqq = choppiness(qqqBars, CHOP_PERIOD);
  const spy = choppiness(spyBars, CHOP_PERIOD);

  const newest = Math.max(
    qqqBars.length ? qqqBars[qqqBars.length - 1].t : 0,
    spyBars.length ? spyBars[spyBars.length - 1].t : 0
  );

  return {
    qqq,
    spy,
    blended: blend(qqq, spy),
    barsUsed: { qqq: qqqBars.length, spy: spyBars.length },
    droppedForming,
    lastBarAt: newest > 0 ? new Date(newest).toISOString() : null,
    feedDelayMinutes,
    computedAt: new Date().toISOString(),
  };
}

const ageSeconds = (iso: string | null | undefined): number => {
  if (!iso) return Infinity;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return Infinity;
  return (Date.now() - t) / 1000;
};

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const refresh = searchParams.get('refresh') === 'true';

  /* ?refresh=true recomputes both legs on purpose — never pin that at the edge. */
  const headers = refresh ? noCacheHeaders() : cacheHeaders(CACHE.NARRATIVE);

  const apiKey = (process.env.FMP_API_KEY || '').trim();
  if (!apiKey) {
    return NextResponse.json(
      { success: false, error: 'data key is not configured' },
      { status: 500, headers: noCacheHeaders() }
    );
  }

  let cached: any = null;
  if (!refresh) {
    try {
      cached = await kv.get(CACHE_KEY);
    } catch {
      // KV unavailable is not fatal — fall through and compute both legs.
    }
  }

  try {
    /* Each leg refreshes on its own clock. Both TTLs are set by how fast the
       underlying data can actually change, not by call cost — the plan allows
       unlimited calls, but a refresh that returns an identical number invites
       the belief that it was checked and confirmed. */
    const dailyStale = refresh || ageSeconds(cached?.daily?.computedAt) > CACHE_TTL_DAILY;
    const intradayStale = refresh || ageSeconds(cached?.intraday?.computedAt) > CACHE_TTL_INTRADAY;
    const hourlyStale = refresh || ageSeconds(cached?.hourly?.computedAt) > CACHE_TTL_HOURLY;

    const [daily, intraday, hourly] = await Promise.all([
      dailyStale ? computeDailyLeg(apiKey) : Promise.resolve(cached.daily as DailyLeg),
      intradayStale ? computeIntradayLeg(apiKey) : Promise.resolve(cached.intraday as IntradayLeg),
      hourlyStale ? computeHourlyLeg(apiKey) : Promise.resolve(cached.hourly as IntradayLeg),
    ]);

    if (daily.blended == null && intraday.blended == null) {
      return NextResponse.json(
        { success: false, error: 'Insufficient bar data on either timeframe' },
        { status: 502, headers: noCacheHeaders() }
      );
    }

    const payload = {
      success: true,
      period: CHOP_PERIOD,

      /* FLAT DAILY FIELDS ARE THE v1.0 SHAPE, KEPT DELIBERATELY. Scorecard
         reads `blended` / `blendedPrev` / `qqq` / `spy` directly. Emitting
         both shapes means the component adopts the intraday leg on its own
         schedule instead of the two having to deploy together. */
      qqq: daily.qqq,
      qqqPrev: daily.qqqPrev,
      spy: daily.spy,
      spyPrev: daily.spyPrev,
      blended: daily.blended,
      blendedPrev: daily.blendedPrev,
      zone: daily.blended != null ? zoneOf(daily.blended) : 'unknown',
      barsUsed: daily.barsUsed,

      daily,
      intraday: {
        ...intraday,
        zone: intraday.blended != null ? zoneOf(intraday.blended) : 'unknown',
        windowMinutes: intraday.windowMinutes ?? CHOP_PERIOD * INTRADAY_BAR_MINUTES,
        barMinutes: intraday.barMinutes ?? INTRADAY_BAR_MINUTES,
        /* Stated so the component can label the marker honestly. 0 when the
           bars came from Webull; legs cached under the old shape carry none
           and are labelled with the Polygon delay they were computed on. */
        feedDelayMinutes: intraday.feedDelayMinutes ?? FEED_DELAY_MINUTES,
      },

      hourly: {
        ...hourly,
        zone: hourly.blended != null ? zoneOf(hourly.blended) : 'unknown',
        windowMinutes: CHOP_PERIOD * HOURLY_BAR_MINUTES,
        barMinutes: HOURLY_BAR_MINUTES,
        feedDelayMinutes: hourly.feedDelayMinutes ?? FEED_DELAY_MINUTES,
      },

      spread:
        hourly.blended != null && intraday.blended != null
          ? +(hourly.blended - intraday.blended).toFixed(1)
          : daily.blended != null && intraday.blended != null
            ? +(daily.blended - intraday.blended).toFixed(1)
            : null,

      updatedAt: new Date().toISOString(),
      cached: !dailyStale && !intradayStale && !hourlyStale,
      legsRecomputed: {
        daily: dailyStale,
        intraday: intradayStale,
        hourly: hourlyStale,
      },
    };

    try {
      // TTL is the longer of the two so the daily leg survives to be reused;
      // per-leg staleness is decided by computedAt above, not by expiry.
      await kv.set(CACHE_KEY, payload, { ex: CACHE_TTL_DAILY });
    } catch {
      // Cache write failure just means the next request recomputes.
    }

    return NextResponse.json(payload, { headers });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || 'CHOP computation failed' },
      { status: 500, headers: noCacheHeaders() }
    );
  }
}