/* lib/voice/skills.ts — what the voice assistant can look up and do (owner, 2 Jan 2027). Each skill is one entry: its description for the model and
 * its code, so a new one is added here and nowhere else.
 *
 * PRIVACY: what a skill returns goes to Google's free tier, which may keep it and have people read it. So a skill returns market data only, picked
 * field by field, and every read goes through `allowed` below. No positions, orders, account size or trade log, and no skill can place an order.
 * scripts/voice.test.mts holds both rules. */
import type { DeskLive } from '../deskLive';
import type { DeskIdea } from '../desk';
import type { CatalystsPayload } from '../catalysts';
import type { PlanResult } from '../planResult';
import { control } from '../chart/control';

export const VOICE_TFS = ['1m', '3m', '5m', '15m', '45m', '65m', 'D', 'W'] as const;
export type VoiceTf = (typeof VOICE_TFS)[number];
export type VoicePage = 'chart' | 'news' | 'desk';
interface Econ { event: string; date: string; impact?: string | null; actual?: unknown; estimate?: unknown; previous?: unknown }
interface Earn { symbol: string; date: string; name?: string | null; importance?: number | null; epsActual?: number | null; epsEstimated?: number | null }

export interface VoiceDeps {
  get: (path: string) => Promise<unknown>;
  desk: () => DeskLive | null;
  events: () => { econ: Econ[]; earnings: Earn[] } | null;
  chart: () => { symbol: string; timeframe: string; page: VoicePage; flow: boolean };
  word: (s: string) => string | null;   // the Control card's word for a charted ticker
  plan: (s: string) => Promise<PlanResult | string>;
  showChart: (s: string | null, tf: VoiceTf | null) => void;
  openPage: (p: VoicePage) => void;
  openPlan: (s: string) => void;
  setFlow: (on: boolean) => void;
}

const SYM = '[A-Z][A-Z0-9.\\-]{0,9}';
const READS = [
  new RegExp(`^/api/live-quotes\\?s=${SYM}(,${SYM}){0,9}$`),
  new RegExp(`^/api/admin/chart/(context|name|news|control)\\?s=${SYM}$`),
  /^\/api\/(catalysts|sentiment\/latest|large-orders\/latest|admin\/chart\/topd)$/,
];
/** The only addresses a skill may read. Nothing about the account is on the list. */
export const allowed = (path: string) => READS.some(r => r.test(path));

type Args = Record<string, unknown>;
type Param = { type: 'STRING' | 'BOOLEAN'; description: string; enum?: string[] };
interface Skill { name: string; about: string; params?: Record<string, Param>; need?: string[]; acts?: boolean; run: (a: Args, d: VoiceDeps) => unknown }

const num = (v: unknown, dp = 2): number | null => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(dp)) : null);
const say = (v: unknown, max = 240): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});
const big = (v: unknown): string | null => {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  const a = Math.abs(v), s = a >= 1e12 ? `${(a / 1e12).toFixed(2)} trillion` : a >= 1e9 ? `${(a / 1e9).toFixed(1)} billion` : a >= 1e6 ? `${(a / 1e6).toFixed(1)} million` : `${Math.round(a)}`;
  return v < 0 ? `minus ${s}` : s;
};
export const et = (ms: number) => `${new Date(ms).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
const symOf = (v: unknown): string => {
  const s = String(v ?? '').trim().toUpperCase().replace(/^\$/, '');
  if (!new RegExp(`^${SYM}$`).test(s)) throw new Error('That does not look like a ticker');
  return s;
};
const idea = (i: DeskIdea) => ({
  ticker: i.t, name: i.name, price: num(i.price), changePct: num(i.chg), why: say(i.why), for: i.pros.slice(0, 4), against: i.cons.slice(0, 4),
  breaksIfBelow: i.breaks, levelAbove: i.overhead, timesUsualVolume: num(i.stats?.rvol), rsRating: num(i.stats?.rs, 0),
});
const need = (d: VoiceDeps): DeskLive => { const k = d.desk(); if (!k) throw new Error('The Trading Desk has not loaded yet'); return k; };
const T: Param = { type: 'STRING', description: 'Ticker symbol, like NVDA' };

export const SKILLS: Skill[] = [
  { name: 'market_overview', about: 'How the market looks: the Trading Desk\'s stance, today\'s big events, the top story and the names on the Desk.', run: (_, d) => {
    const k = need(d), c = k.catalyst;
    return { stance: k.market.stance, summary: k.market.line, facts: k.market.facts, phase: k.phase, eventsToday: k.events.slice(0, 8), topStory: c ? { text: say(c.text, 400), stocks: [...c.big, ...c.small].slice(0, 8) } : null,
      dayTradeNames: k.day.map(i => i.t), swingNames: k.swing.map(i => i.t), dataFrom: k.asOf ? et(k.asOf) : null };
  } },
  { name: 'desk_ideas', about: 'The Trading Desk\'s day trade or swing names with the case for and against each. Ideas to look at, not signals.',
    params: { side: { type: 'STRING', description: 'day or swing', enum: ['day', 'swing'] } }, need: ['side'], run: (a, d) => {
      const k = need(d), side = a.side === 'swing' ? 'swing' : 'day';
      return { side, names: k[side].map(idea), passedOn: k.pass.slice(0, 5).map(p => ({ ticker: p.t, reason: p.reason })), dataFrom: k.asOf ? et(k.asOf) : null };
    } },
  { name: 'get_prices', about: 'Current price, change today and volume for up to 10 tickers.', params: { symbols: { type: 'STRING', description: 'Tickers separated by commas, like NVDA,AMD' } }, need: ['symbols'], run: async (a, d) => {
    const s = [...new Set(String(a.symbols ?? '').split(/[\s,]+/).filter(Boolean).map(symOf))].slice(0, 10);
    if (!s.length) throw new Error('No ticker given');
    const j = obj(await d.get(`/api/live-quotes?s=${s.join(',')}`)), q = obj(j.quotes);
    return { session: say(j.session), prices: s.map(t => { const x = obj(q[t]), e = obj(x.ext); return { ticker: t, price: num(x.price), changePct: num(x.pct), volume: big(x.vol), dayHigh: num(x.hi), dayLow: num(x.lo), ...(e.price ? { extendedHours: { price: num(e.price), changePct: num(e.pct) } } : {}) }; }) };
  } },
  { name: 'stock_info', about: 'What TapeDeck knows about one stock: company, sector, market value, RS rating, why it is moving, which scans it is on, and who is in control (buyers or sellers).', params: { symbol: T }, need: ['symbol'], run: async (a, d) => {
    const s = symOf(a.symbol), [n, c, f, q] = (await Promise.all([`/api/admin/chart/name?s=${s}`, `/api/admin/chart/context?s=${s}`, `/api/admin/chart/control?s=${s}`, `/api/live-quotes?s=${s}`].map(p => d.get(p).catch(() => null)))).map(obj);
    const k = obj(c.catalyst), x = obj(obj(q.quotes)[s]), day = control(Number(f.in), Number(f.out));
    return { ticker: s, company: say(n.name), sector: say(n.sector), industry: say(n.industry), marketValue: big(n.mcap), price: num(x.price), changePct: num(x.pct), volume: big(x.vol), rsRating: num(c.rs, 0),
      whyItMoves: say(k.text), moreOnWhy: say(k.summary, 400), scans: list(c.hits).slice(0, 8).map(h => ({ scan: say(h.label), checklist: h.tier === 'green' ? 'passes' : h.tier === 'yellow' ? 'mixed' : h.tier === 'red' ? 'fails' : null })),
      moneyFlow: day ? { day: say(f.date), boughtPct: Math.round(day.share * 100), bought: big(day.bought), sold: big(day.sold) } : null, inControlNow: d.word(s) };
  } },
  { name: 'stock_news', about: 'Latest headlines, upgrades, downgrades and price targets for one stock.', params: { symbol: T }, need: ['symbol'], run: async (a, d) => {
    const s = symOf(a.symbol), j = obj(await d.get(`/api/admin/chart/news?s=${s}`));
    return { ticker: s, headlines: list(j.items).slice(0, 8).map(i => ({ title: say(i.title, 200), detail: say(i.detail, 160), when: Date.parse(String(i.publishedUtc)) ? et(Date.parse(String(i.publishedUtc))) : null })) };
  } },
  { name: 'top_catalysts', about: 'The stocks moving most on news, and the reason for each.', run: async (_, d) => {
    const p = (await d.get('/api/catalysts')) as CatalystsPayload | null;
    return { readAt: p?.runAt ? et(Date.parse(p.runAt)) : null, topStory: say(p?.top?.text, 400), stocks: (p?.ranked ?? []).slice(0, 8).map(x => ({ ticker: x.ticker, name: x.name, changePct: num(x.chg), why: say(x.summary), marketValue: big(x.mktCap) })) };
  } },
  { name: 'social_sentiment', about: 'The stocks people talk about most on StockTwits, Reddit and Bluesky, and which way they lean. What the crowd says, not a signal.', run: async (_, d) => {
    const l = obj(obj(await d.get('/api/sentiment/latest')).live);
    return { dataFrom: typeof l.asOf === 'number' ? et(l.asOf) : null, stocks: list(l.rows).slice(0, 8).map(r => { const st = obj(r.st), rd = obj(r.reddit); return { ticker: say(r.t), changePct: num(r.chg), bullishVotes: num(st.bull, 0), bearishVotes: num(st.bear, 0), redditMentions: num(rd.mentions, 0), why: say(st.summary, 300) }; }) };
  } },
  { name: 'large_orders', about: 'The large US stocks where big orders bought or sold the most, net dollars.', run: async (_, d) => {
    const j = obj(await d.get('/api/large-orders/latest')), f = (v: unknown) => list(v).slice(0, 6).map(r => ({ ticker: say(r.t), netDollars: big(r.net), boughtPct: typeof r.share === 'number' ? Math.round(r.share * 100) : null }));
    return { day: say(j.session), buying: f(j.buy), selling: f(j.sell) };
  } },
  { name: 'calendar', about: 'Upcoming economic events and earnings reports.', run: (_, d) => {
    const e = d.events();
    if (!e) throw new Error('The calendar has not loaded yet');
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
    return { today, economic: e.econ.filter(x => x.impact !== 'Low' && String(x.date).slice(0, 10) >= today).slice(0, 12).map(x => ({ event: x.event, whenET: x.date, importance: x.impact, actual: x.actual ?? null, expected: x.estimate ?? null, previous: x.previous ?? null })),
      earnings: e.earnings.filter(x => String(x.date).slice(0, 10) >= today).sort((a, b) => a.date.localeCompare(b.date) || (b.importance ?? 0) - (a.importance ?? 0)).slice(0, 15).map(x => ({ ticker: x.symbol, name: x.name, date: String(x.date).slice(0, 10), epsActual: x.epsActual ?? null, epsExpected: x.epsEstimated ?? null })) };
  } },
  { name: 'topd_list', about: 'TopD: the list of well-known fast growth stocks, with daily range, beta, growth and what you pay for sales and profit.', run: async (_, d) => {
    const ok = (v: unknown) => (typeof v === 'number' ? num(v, 1) : say(v, 20));
    return { stocks: list(obj(await d.get('/api/admin/chart/topd')).rows).map(r => ({ ticker: say(r.t), dailyRangePct: ok(r.adr), beta: ok(r.beta), growthPct: ok(r.growth), evToSales: ok(r.evRev), forwardPE: ok(r.pe), peg: ok(r.peg) })) };
  } },
  { name: 'plan_trade', about: 'Work out TapeDeck\'s day trade and swing trade plan for one stock (entry, stop, target, for and against) and open it on screen. It never places an order.', params: { symbol: T }, need: ['symbol'], acts: true, run: async (a, d) => {
    const s = symOf(a.symbol), p = await d.plan(s);
    d.openPlan(s);
    if (typeof p === 'string') return { ticker: s, problem: p };
    return { ticker: s, name: p.name, price: num(p.price), changePct: num(p.chg),
      dayTrade: p.day ? { verdict: p.day.call, direction: p.day.plan.long ? 'long' : 'short', entry: num(p.day.plan.entry), stop: num(p.day.plan.stop), target: num(p.day.plan.target), for: p.day.pros, against: p.day.cons } : { none: say(p.dayWhy) },
      swingTrade: p.swing ? { verdict: p.swing.call, entry: num(p.swing.plan.entry), stop: num(p.swing.plan.stop), target: num(p.swing.plan.target), for: p.swing.pros, against: p.swing.cons } : { none: say(p.swingWhy) } };
  } },
  { name: 'current_chart', about: 'Which ticker, timeframe and page are on screen. Use it when the user says "this stock" or "this chart".', run: (_, d) => d.chart() },
  { name: 'show_chart', about: 'Put a ticker on the chart, change the timeframe, or both.', acts: true,
    params: { symbol: { type: 'STRING', description: 'Ticker; leave out to keep the one on screen' }, timeframe: { type: 'STRING', description: 'Candle size; leave out to keep it. m = minutes, D = day, W = week', enum: [...VOICE_TFS] } }, run: (a, d) => {
      const s = a.symbol ? symOf(a.symbol) : null, tf = VOICE_TFS.find(t => t === a.timeframe) ?? null;
      if (a.timeframe && !tf) throw new Error(`The timeframes are ${VOICE_TFS.join(', ')}`);
      if (!s && !tf) throw new Error('No ticker or timeframe given');
      d.showChart(s, tf);
      return { done: true, symbol: s, timeframe: tf };
    } },
  { name: 'open_page', about: 'Open the News page, the Trading Desk, or go back to the chart.', acts: true, params: { page: { type: 'STRING', description: 'Page to open', enum: ['chart', 'news', 'desk'] } }, need: ['page'], run: (a, d) => {
    const p = (['chart', 'news', 'desk'] as const).find(x => x === a.page);
    if (!p) throw new Error('The pages are chart, news and desk');
    d.openPage(p);
    return { done: true, page: p };
  } },
  { name: 'set_flow', about: 'Turn Flow mode on the chart on or off.', acts: true, params: { on: { type: 'BOOLEAN', description: 'true for on' } }, need: ['on'], run: (a, d) => { d.setFlow(a.on === true); return { done: true, flow: a.on === true }; } },
];

/** The skills in Google's format, for the session setup. */
export const declarations = () => SKILLS.map(s => ({ name: s.name, description: s.about, ...(s.params ? { parameters: { type: 'OBJECT', properties: s.params, ...(s.need ? { required: s.need } : {}) } } : {}) }));

export const MAX_RESULT = 9000;
/** One call from the model. Always answers, never throws; an unknown skill does nothing. */
export async function runSkill(name: string, args: Args, d: VoiceDeps, now = Date.now()): Promise<Record<string, unknown>> {
  const k = SKILLS.find(s => s.name === name);
  if (!k) return { error: 'There is no such skill' };
  const safe: VoiceDeps = { ...d, get: async p => { if (!allowed(p)) throw new Error('Not available to the assistant'); return d.get(p); } };
  try {
    const result = await k.run(args ?? {}, safe);
    return JSON.stringify(result).length > MAX_RESULT ? { error: 'Too much to read out. Ask about one stock.' } : { nowET: et(now), result };
  } catch (e) { return { nowET: et(now), error: String((e as Error)?.message ?? e).slice(0, 160) }; }
}
