// Webull OpenAPI client (server-side only).
//
// Signs requests the way the official webull-openapi-python-sdk does
// (webull/core/auth/composer/default_signature_composer.py, HMAC-SHA256
// variant), so this file is a faithful port rather than a guess:
//
//   string_to_sign = urlquote( uri + "&" + sorted("k=v" of signed headers + query) )
//   signature      = base64( HMAC-SHA256( app_secret + "&", string_to_sign ) )
//
// Signed headers are x-app-key, x-timestamp, x-signature-version,
// x-signature-algorithm, x-signature-nonce and the Host — lower-cased and
// sorted alongside the query params. The app secret never leaves this module.
//
// Entitlement: the account holds Nasdaq Basic (Level 1). Snapshots, bars and
// the fundamentals endpoints (capital flow) work on it; Level 2 / footprint /
// futures do not and are not wrapped here.

import { createHash, createHmac, randomUUID } from 'crypto';
import { connect as h2connect } from 'http2';

const HOST = 'api.webull.com';
const VERSION = 'v3';

export type WebullSnapshot = {
  symbol: string;
  price: number;
  open: number;
  high: number;
  low: number;
  volume: number;
  preClose: number;
  change: number;
  changeRatio: number;
  /* Today's regular-session close once the bell has rung. After the close Webull's `price` moves on to the
     after-hours print, so this is the day's close (1 Dec 2026: Ext% read +0.0% on every row without it). */
  close: number | null;
  lastTradeTime: number | null;
  /* Pre-market / after-hours print. Present when extend_hour_required=true
     and there has been an extended-session trade today. */
  extPrice: number | null;
  extVolume: number | null;
  extLastTradeTime: number | null;
  /* Overnight session (8pm–4am ET). Present when overnight_required=true. */
  ovnPrice: number | null;
  ovnChangeRatio: number | null;   // against the last regular close, a fraction
  ovnLastTradeTime: number | null;
  delayMinutes: number | null;
};

export type WebullCapitalFlowDay = {
  date: string; // YYYYMMDD
  largeIn: number;
  largeOut: number;
  mediumIn: number;
  mediumOut: number;
  smallIn: number;
  smallOut: number;
};

export function webullConfigured(): boolean {
  return Boolean((process.env.WEBULL_APP_KEY || '').trim() && (process.env.WEBULL_APP_SECRET || '').trim());
}

/* Python's urllib.parse.quote(s, safe='') — everything except A-Z a-z 0-9 - . _ ~
   becomes %XX. encodeURIComponent leaves ! ' ( ) * alone, so patch those. */
function pyQuote(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function isoSeconds(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function buildSignedHeaders(uri: string, query: Record<string, string>, body?: string): Record<string, string> {
  const appKey = (process.env.WEBULL_APP_KEY || '').trim();
  const appSecret = (process.env.WEBULL_APP_SECRET || '').trim();
  if (!appKey || !appSecret) throw new Error('live feed keys not set');

  const signHeaders: Record<string, string> = {
    'x-app-key': appKey,
    'x-timestamp': isoSeconds(),
    'x-signature-version': '1.0',
    'x-signature-algorithm': 'HMAC-SHA256',
    'x-signature-nonce': randomUUID(),
  };

  const signParams: Record<string, string> = { ...signHeaders, host: HOST };
  for (const [k, v] of Object.entries(query)) {
    signParams[k] = signParams[k] != null ? `${signParams[k]}&${v}` : String(v);
  }
  const sorted = Object.keys(signParams)
    .sort()
    .map((k) => `${k}=${signParams[k]}`)
    .join('&');
  /* POST bodies are signed by appending the upper-cased SHA-256 hex of the
     compact JSON, exactly as the SDK's _get_body_string does. */
  const bodyPart = body != null ? `&${createHash('sha256').update(body).digest('hex').toUpperCase()}` : '';
  const stringToSign = pyQuote(`${uri}&${sorted}${bodyPart}`);
  const signature = createHmac('sha256', `${appSecret}&`).update(stringToSign).digest('base64');

  return {
    ...signHeaders,
    'x-signature': signature,
    'x-version': VERSION,
    'x-webull-client-source': 'sdk',
    'User-Agent': 'ctt-dashboard',
    Accept: 'application/json',
  };
}

/** Headers for Webull's trade-events stream (POST https://events-api.webull.com/subscribe/sse), signed the way the official SDK's
 *  SSE client does it (webull/core/sse/signature_composer.py): the five x- headers, sorted "k=v" pairs joined with "=" (the SDK
 *  joins them so when there is no path), then "&" and the lower-case SHA-256 hex of the exact body bytes; HMAC-SHA256 with
 *  secret + "&", base64. No host, no path, no query. */
export function webullEventsHeaders(bodyText: string): Record<string, string> {
  const appKey = (process.env.WEBULL_APP_KEY || '').trim();
  const appSecret = (process.env.WEBULL_APP_SECRET || '').trim();
  if (!appKey || !appSecret) throw new Error('live feed keys not set');
  const signHeaders: Record<string, string> = {
    'x-app-key': appKey,
    'x-signature-algorithm': 'HMAC-SHA256',
    'x-signature-version': '1.0',
    'x-signature-nonce': randomUUID(),
    'x-timestamp': isoSeconds(),
  };
  const sorted = Object.keys(signHeaders).sort().map(k => `${k}=${signHeaders[k]}`).join('=');
  const stringToSign = pyQuote(`${sorted}&${createHash('sha256').update(bodyText).digest('hex')}`);
  const signature = createHmac('sha256', `${appSecret}&`).update(stringToSign).digest('base64');
  return { ...signHeaders, 'x-signature': signature, 'X-Request-Id': randomUUID(), 'Content-Type': 'application/json', Accept: 'text/event-stream', 'User-Agent': 'ctt-dashboard' };
}

/* The trade-events subscription over HTTP/2 (owner, 14 Dec 2026: "build the live stream"). events-api.webull.com only takes HTTP/2:
   Webull's own SDK opens it with httpx http2=True, and a plain fetch (HTTP/1.1) got the load balancer's 464 "incompatible protocol"
   on every try since 10 Dec. Node's fetch can't speak HTTP/2, so this uses node:http2. Same signed headers and JSON body as before.
   Resolves once Webull answers: status, and on 200 the event stream as a web ReadableStream. Aborting `signal` closes it all. */
export function webullEventsSubscribe(bodyText: string, signal: AbortSignal, timeoutMs = 10_000): Promise<{ status: number; body: ReadableStream<Uint8Array> | null; text: string }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const session = h2connect('https://events-api.webull.com');
    const done = (e?: Error) => { try { session.close(); } catch { /* closed */ } if (e && !settled) { settled = true; reject(e); } };
    session.on('error', e => done(e));
    const h = Object.fromEntries(Object.entries(webullEventsHeaders(bodyText)).map(([k, v]) => [k.toLowerCase(), v]));
    const req = session.request({ ':method': 'POST', ':path': '/subscribe/sse', ...h });
    const timer = setTimeout(() => { if (!settled) { req.close(); done(new Error('Webull events: no answer in time')); } }, timeoutMs);
    const onAbort = () => { req.close(); done(); };
    if (signal.aborted) { clearTimeout(timer); onAbort(); reject(new Error('aborted')); return; }
    signal.addEventListener('abort', onAbort, { once: true });
    req.on('error', e => { clearTimeout(timer); done(e); });
    req.on('response', head => {
      clearTimeout(timer);
      const status = Number(head[':status'] ?? 0);
      if (status !== 200) {
        let t = '';
        req.setEncoding('utf8');
        req.on('data', (c: string) => { if (t.length < 400) t += c; });
        req.on('end', () => { settled = true; done(); resolve({ status, body: null, text: t }); });
        return;
      }
      settled = true;
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          req.on('data', (chunk: Buffer) => { try { c.enqueue(new Uint8Array(chunk)); } catch { /* reader gone */ } });
          req.on('end', () => { try { c.close(); } catch { /* closed */ } done(); });
          req.on('close', () => { try { c.close(); } catch { /* closed */ } done(); });
        },
        cancel() { req.close(); done(); },
      });
      resolve({ status, body, text: '' });
    });
    req.end(bodyText);
  });
}

export async function webullGet<T = any>(uri: string, query: Record<string, string>, timeoutMs = 8000): Promise<T> {
  return webullRequest<T>('GET', uri, query, undefined, timeoutMs);
}

export async function webullPost<T = any>(uri: string, body: Record<string, unknown>, timeoutMs = 8000): Promise<T> {
  return webullRequest<T>('POST', uri, {}, body, timeoutMs);
}

/* Trading calls (owner, 10 Dec 2026: TapeDeck trades Webull from one chart tab, lib/broker/wbBroker). Never throws on Webull's
   answer: { ok, status, data } so the broker can pass Webull's own refusal text on. `headers` go out unsigned, as the SDK does
   (place / replace send category: US_EQUITY). Same key and signing as the market data. */
export async function webullTrade<T = unknown>(
  method: 'GET' | 'POST', uri: string, query: Record<string, string>, body?: Record<string, unknown>, headers: Record<string, string> = {}, timeoutMs = 8000,
  retries = 0,
): Promise<{ ok: boolean; status: number; data: T | null; text: string }> {
  /* `retries`: how many times to try again after Webull's 429 "Too many requests" (2 account reads per 2 s; owner, 10 Dec 2026:
     a stop refused while the panel was re-reading after a buy). A 429 means the request was not taken, so a retry can't double
     an order. Each try is signed afresh (the signature carries a timestamp and nonce). */
  const bodyText = body != null ? JSON.stringify(body) : undefined;
  const qs = new URLSearchParams(query).toString();
  for (let attempt = 0; ; attempt++) {
    const h = { ...buildSignedHeaders(uri, query, bodyText), ...headers };
    if (bodyText != null) h['Content-Type'] = 'application/json';
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`https://${HOST}${uri}${qs ? `?${qs}` : ''}`, { method, headers: h, body: bodyText, signal: controller.signal, cache: 'no-store' });
      const text = await res.text();
      if (res.status === 429 && attempt < retries) { console.warn('[wb/trade] 429, retry', attempt + 1, uri); await new Promise(r => setTimeout(r, 600)); continue; }   // Webull's window is 2 s: look again every 0.6 s rather than 0.7 + 1.4 + 2.1 s (owner, 14 Dec 2026: "webull is still slow")
      let data: T | null = null;
      try { data = text ? (JSON.parse(text) as T) : null; } catch { /* not JSON */ }
      if (!res.ok) console.error('[wb/trade]', res.status, uri, text.slice(0, 300));
      return { ok: res.ok, status: res.status, data, text };
    } finally {
      clearTimeout(id);
    }
  }
}

async function webullRequest<T>(
  method: 'GET' | 'POST',
  uri: string,
  query: Record<string, string>,
  body: Record<string, unknown> | undefined,
  timeoutMs: number,
): Promise<T> {
  const bodyText = body != null ? JSON.stringify(body) : undefined;
  const headers = buildSignedHeaders(uri, query, bodyText);
  if (bodyText != null) headers['Content-Type'] = 'application/json';
  const qs = new URLSearchParams(query).toString();
  const url = `https://${HOST}${uri}${qs ? `?${qs}` : ''}`;
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers, body: bodyText, signal: controller.signal as any, cache: 'no-store' });
    const text = await res.text();
    // The body goes to the server log only; the thrown message can reach public JSON.
    if (!res.ok) { console.error('[webull]', res.status, uri, text.slice(0, 200)); throw new Error(`live feed ${res.status} ${uri} ${text.slice(0, 200)}`); }
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(id);
  }
}

const num = (v: any): number => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
const numOrNull = (v: any): number | null => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

/* Symbols Webull has refused for a category (417 INVALID_SYMBOL, e.g. DJT on 11 Nov 2026).
   One refused symbol fails the WHOLE batch — every live price on a card goes delayed — so
   the refused ones are dropped, the call retried once, and remembered for this instance so
   later calls skip them without spending a request (the endpoint allows 60 a minute). */
const refused = new Map<string, Set<string>>();
const refusedIn = (msg: string): string[] => {
  if (!/INVALID_SYMBOL/.test(msg)) return [];
  const m = msg.match(/\[([A-Z0-9.,\s-]+)\]/);
  return m ? m[1].split(',').map(x => x.trim()).filter(Boolean) : [];
};

/* Night-trading data is its own Webull subscription; without it a call that asks for it fails whole (403, 2 Dec 2026: every
   live price went blank). Refused once, it is not asked for again by this instance for an hour. */
let noOvernightUntil = 0;

/* Real-time Level 1 snapshot. Max 100 symbols per call. `price` is the
   regular-session last; `extPrice` carries the pre/post print when one exists. */
export async function webullSnapshot(
  symbols: string[],
  category: 'US_STOCK' | 'US_ETF',
  opts: { extendedHours?: boolean; overnight?: boolean } = {},
): Promise<WebullSnapshot[]> {
  const skip = refused.get(category) ?? new Set<string>();
  let syms = symbols.filter(s => !skip.has(s));
  if (syms.length === 0) return [];
  const call = (list: string[]) => {
    const query: Record<string, string> = { symbols: list.join(','), category };
    if (opts.extendedHours) query.extend_hour_required = 'true';
    if (opts.overnight && Date.now() > noOvernightUntil) query.overnight_required = 'true';
    return webullGet<any[]>('/market-data/stocks/snapshots/list', query);
  };
  let raw: any[];
  try {
    raw = await call(syms);
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    if (opts.overnight && Date.now() > noOvernightUntil && /NOT_SUBSCRIBED/.test(msg)) {
      noOvernightUntil = Date.now() + 3_600_000;
      return webullSnapshot(symbols, category, { ...opts, overnight: false });
    }
    const bad = refusedIn(msg);
    if (!bad.length) throw e;
    bad.forEach(b => skip.add(b)); refused.set(category, skip);
    syms = syms.filter(s => !skip.has(s));
    if (syms.length === 0) return [];
    raw = await call(syms);
  }
  return (Array.isArray(raw) ? raw : []).map((r) => ({
    symbol: String(r.symbol || ''),
    price: num(r.price),
    open: num(r.open),
    high: num(r.high),
    low: num(r.low),
    volume: num(r.volume),
    preClose: num(r.pre_close),
    change: num(r.change),
    changeRatio: num(r.change_ratio),
    close: numOrNull(r.close),
    lastTradeTime: numOrNull(r.last_trade_time),
    extPrice: numOrNull(r.extend_hour_last_price),
    extVolume: numOrNull(r.extend_hour_volume),
    extLastTradeTime: numOrNull(r.extend_hour_last_trade_time),
    ovnPrice: numOrNull(r.ovn_price),
    ovnChangeRatio: numOrNull(r.ovn_change_ratio),
    ovnLastTradeTime: numOrNull(r.ovn_last_trade_time),
    delayMinutes: numOrNull(r.delay_minutes),
  }));
}

/* Daily capital flow split by order size (large / medium / small, in and out,
   USD notional). One row per session, oldest first as Webull returns it. */
export async function webullCapitalFlow(symbol: string, count = 5): Promise<WebullCapitalFlowDay[]> {
  const raw = await webullGet<any[]>('/market-data/fundamentals/capital-flows/get', {
    symbol,
    category: 'US_STOCK',
    count: String(count),
  });
  return (Array.isArray(raw) ? raw : []).map((r) => ({
    date: String(r.date || ''),
    largeIn: num(r.large_in),
    largeOut: num(r.large_out),
    mediumIn: num(r.medium_in),
    mediumOut: num(r.medium_out),
    smallIn: num(r.small_in),
    smallOut: num(r.small_out),
  }));
}

/** The base for a day change (27 Oct 2026). Before the open, with extended hours on, Webull's
    snapshot still describes YESTERDAY's regular session: `pre_close` is the close BEFORE yesterday
    (Friday, on a Tuesday morning), `change` is yesterday's regular-session move, and `price` is
    already the live pre-market print. So yesterday's close is pre_close + change — verified on
    27 Oct: CART 56.44 + 4.44 = 60.88, CLRO 3.25 + 1.72 = 4.97, SPY 759.97 + 5.40 = 765.37, all
    yesterday's closes. Measuring against `pre_close` alone counted yesterday's move twice
    (CART +7.80% for a -0.07% morning, CLRO +82.9% for +19.5%). Outside pre-market `pre_close` is
    yesterday's close already.
    `close` is read first (22 Dec 2026): from about 9:25 ET Webull drops `change` (and open / high / low) until the bell, so
    pre_close + change fell back to the close two days ago. `close` holds yesterday's close through that gap (NVDA at 9:24 and
    9:29: close 141.44, pre_close 141.22, change 0.22 then missing). */
export function dayBase(q: { price: number; preClose: number; open?: number; change?: number; close?: number | null }, preMarket: boolean): number {
  const fallback = q.preClose || q.open || q.price;
  if (preMarket && q.close != null && q.close > 0) return q.close;
  if (!preMarket || !(q.preClose > 0) || q.change == null || !Number.isFinite(q.change)) return fallback;
  const yclose = +(q.preClose + q.change).toFixed(4);
  return yclose > 0 ? yclose : fallback;
}

export type WebullRankRow = {
  symbol: string;
  price: number;
  preClose: number;
  changeRatio: number; // fraction, e.g. 0.0721 = +7.21%
  volume: number;
  marketValue: number;
  exchangeCode: string;
};

/* Market-wide gainers/losers ranking, computed server-side by Webull. The
   PRE_MARKET and AFTER_MARKET rank types measure the extended session itself,
   which is what a "gapper" list needs and what a delayed RTH snapshot cannot
   give. Non-paginated v3 endpoint: top 200 rows. */
export async function webullGainersLosers(
  rankType: 'PRE_MARKET' | 'AFTER_MARKET' | 'DAY_1',
  side: 'gainers' | 'losers',
): Promise<WebullRankRow[]> {
  const raw = await webullGet<any>('/market-data/screeners/gainers-losers/list', {
    rank_type: rankType,
    category: 'US_STOCK',
    sort_by: 'CHANGE_RATIO',
    direction: side === 'gainers' ? 'DESC' : 'ASC',
  }, 10000);
  const rows: any[] = Array.isArray(raw) ? raw : Array.isArray(raw?.data) ? raw.data : [];
  return rows.map((r) => ({
    symbol: String(r.symbol || ''),
    price: num(r.price),
    preClose: num(r.pre_close),
    changeRatio: num(r.change_ratio),
    volume: num(r.volume),
    marketValue: num(r.market_value),
    exchangeCode: String(r.exchange_code || ''),
  }));
}

export type WebullBar = { t: number; o: number; h: number; l: number; c: number; v: number };
export type WebullTimespan = 'M1' | 'M5' | 'M15' | 'M30' | 'M60' | 'M120' | 'M240' | 'D' | 'W' | 'M' | 'Y';

/* Historical bars for one symbol, returned OLDEST FIRST with millisecond
   timestamps (Webull returns newest first with ISO strings). Closed bars only
   unless `includeForming` is set. `sessions` selects which trading sessions
   the intraday bars cover — omit for regular hours only. Max 1200 bars. */
export async function webullBars(
  symbol: string,
  timespan: WebullTimespan,
  count: number,
  opts: { sessions?: Array<'PRE' | 'RTH' | 'ATH' | 'OVN'>; includeForming?: boolean; category?: 'US_STOCK' | 'US_ETF' } = {},
): Promise<WebullBar[]> {
  /* The batch endpoint (POST, JSON body) is the one that answers on
     api.webull.com; the single-symbol GET variant in the SDK 404s there. One
     symbol per call keeps this helper's contract simple. */
  const body: Record<string, unknown> = {
    symbols: [symbol],
    category: opts.category || 'US_STOCK',
    timespan,
    count: String(Math.min(Math.max(1, Math.floor(count)), 1200)),
  };
  if (opts.sessions?.length) body.trading_sessions = opts.sessions.join(',');
  if (opts.includeForming) body.real_time_required = true;
  const raw = await webullPost<any>('/market-data/stocks/bars/list', body, 10000);
  /* Batch shape: { result: [ { symbol, result: [bars...] } ] }. Also accept a
     bare array in case the server ever answers in the single-symbol shape. */
  let rows: any[] = [];
  if (Array.isArray(raw)) rows = raw;
  else if (Array.isArray(raw?.result)) {
    const mine = raw.result.find((r: any) => r?.symbol === symbol) ?? raw.result[0];
    rows = mine && Array.isArray(mine?.result) ? mine.result : raw.result;
  }
  const bars: WebullBar[] = [];
  for (const r of rows) {
    const t = Date.parse(r.time);
    const o = num(r.open), h = num(r.high), l = num(r.low), c = num(r.close), v = num(r.volume);
    if (!Number.isFinite(t) || !(c > 0)) continue;
    bars.push({ t, o, h, l, c, v });
  }
  bars.sort((a, b) => a.t - b.t);
  return bars;
}

const etDate = (ms: number): string =>
  new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/* Daily bars PLUS today's session as a forming bar. Webull's bars endpoint
   only serves closed daily bars (real_time_required applies to minute bars),
   which would leave every daily-bar consumer a session behind while the
   market is open. The snapshot carries today's open/high/low/last/volume, so
   when its last trade is today and no bar for today exists, one is appended.
   Timestamped like Webull's daily bars: midnight ET as 04:00 UTC. */
export async function webullDailyBarsWithToday(
  symbol: string,
  count: number,
  opts: { category?: 'US_STOCK' | 'US_ETF' } = {},
): Promise<WebullBar[]> {
  const [bars, snaps] = await Promise.all([
    webullBars(symbol, 'D', count, { category: opts.category }),
    webullSnapshot([symbol], opts.category || 'US_STOCK').catch(() => [] as WebullSnapshot[]),
  ]);
  const snap = snaps.find((s) => s.symbol === symbol);
  if (!snap || !(snap.price > 0) || snap.lastTradeTime == null) return bars;
  const today = etDate(snap.lastTradeTime);
  const last = bars[bars.length - 1];
  if (last && etDate(last.t) >= today) return bars;
  if (!(snap.open > 0) || !(snap.high > 0) || !(snap.low > 0)) return bars;
  /* Midnight New York, as Webull stamps its own daily bars (05:00Z in winter, 04:00Z in summer). A fixed 04:00Z
     was 11 PM the evening BEFORE from 1 Nov 2026, so today's bar took yesterday's date: the chart's PDH / PDL
     read today's high / low and the daily list carried two bars for one date (owner caught it 1 Dec 2026). */
  const noon = Date.parse(`${today}T12:00:00Z`);
  const etNoonHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hour12: false }).format(new Date(noon)));
  const t = noon - etNoonHour * 3600_000;
  return [...bars, { t, o: snap.open, h: snap.high, l: snap.low, c: snap.price, v: snap.volume }];
}
