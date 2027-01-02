/* scripts/voice.test.mts — the voice assistant against a pretend Google: nothing about the account can leave, no skill can trade, and holding, letting go,
 * interrupting, looking things up, reconnecting and failing all end where they should. */
import { readFileSync } from 'node:fs';
import { MAX_ROUTINE, ROUTINE_LOOKUPS, SKILLS, allowed, findLists, declarations, runSkill, type VoiceDeps } from '../src/lib/voice/skills.ts';
import { readSetup, voiceSetup } from '../src/lib/voice/setup.ts';
import { READ, reader } from '../src/lib/voice/reader.ts';
import { groupNames, homeGroup, homeSet, meant, readUnits } from '../src/lib/voice/home.ts';
import { keyFault, pickSpeaker, readDevices, readMusic, refusal } from '../src/lib/voice/music.ts';
import { lastStudy, readStudy, readWiki, wikiUrl, studies, type Study } from '../src/lib/voice/study.ts';
import { DUE, crowded, dueNow, dueWords, readRows, watchDue, type Row } from '../src/lib/voice/due.ts';
import { INBOX, mailWords, query, watchInbox, type Mail } from '../src/lib/voice/inbox.ts';
import { whenOf } from '../src/lib/voice/when.ts';
import { isOld, sawBuild, setBuild } from '../src/lib/voice/fresh.ts';
import { officeText } from '../src/lib/google/office.ts';
import { deflateRawSync } from 'node:zlib';
import { VoiceSession, WAIT, speechGate, type Socket, type VoiceState } from '../src/lib/voice/session.ts';
import { BUILT_IN, KEEP, isPrivate, voiceMemory } from '../src/lib/voice/memory.ts';
import { alertWords, dueSoon, nearestVoice } from '../src/lib/voice/aloud.ts';
import { inTime, pcmToFloat, pickMic, realMics, toB64 } from '../src/lib/voice/audio.ts';
import { getPack, packState, saidName, wakeListener, type RecClass } from '../src/lib/voice/wake.ts';
import { MAX_PANELS, axis, lineOf, put, type Board } from '../src/lib/voice/board.ts';
import { agenda, dayStart, fileRow, mailRow, mailText } from '../src/lib/google/read.ts';
import { lookEvery, readAsk } from '../src/components/chart/padMic.ts';
import { taskStore, columnOf } from '../src/lib/voice/tasks.ts';
import { layout, readLinks, BOX } from '../src/lib/voice/diagram.ts';
import { readPics } from '../src/lib/voice/pictures.ts';
import { linkToApp, readTapeAsk, readTapeSays } from '../src/lib/voice/tapeLink.ts';
import { earGate, type MacAsk } from '../src/lib/voice/native.ts';
import { headlines, newsUrl } from '../src/lib/news/google.ts';
import { hideSecrets } from '../src/lib/voice/redact.ts';
import { candle, shapes, trendOf, turns, type B } from '../src/lib/voice/shapes.ts';
import { leanOf, readChart, type ChartRead, type Lean } from '../src/lib/voice/chartRead.ts';
import type { PlanResult } from '../src/lib/planResult.ts';
import { VOICES, pickOf } from '../src/lib/voice/voices.ts';
import { appEmail, appToken, fingerprint, goodPrint } from '../src/lib/appSignIn.ts';
import { cutIn } from '../src/lib/voice/cutIn.ts';
import { isMajor, sayLine, recallSquawk, squawkStore, writeDown } from '../src/lib/voice/squawkLog.ts';
import { HERALD, flip, hear, nextWords, quietHerald, type FlipState, type HeraldState, type Said } from '../src/lib/voice/herald.ts';
import { findCalls, namesToCheck } from '../src/lib/voice/findCalls.ts';
import { callList, callRec, readCall, scoreWords } from '../src/lib/voice/calls.ts';
import { fundamentals } from '../src/lib/fundamentals.ts';
import { tally, type PlatRec } from '../src/lib/platLog.ts';
import { done, eq, near, ok } from './testkit.mts';

// ---- what may be read ----
for (const p of ['/api/live-quotes?s=NVDA,BRK.B', '/api/admin/chart/context?s=NVDA', '/api/catalysts', '/api/admin/chart/topd', '/api/admin/chart/bars?s=NVDA&tf=5m']) ok(`may read ${p}`, allowed(p));
for (const p of ['/api/admin/broker', '/api/admin/broker?id=1', '/api/admin/broker/hotkey', '/api/admin/trades', '/api/admin/chart/layouts', '/api/admin/chart/plat-log', '/api/settings', '/api/catalysts/run', '/api/catalysts?x=1', '/api/admin/chart/bars?s=NVDA&tf=5m&before=1', '/api/admin/chart/bars?s=NVDA&tf=2m',
  '/api/admin/chart/context?s=NVDA&x=1', '/api/admin/chart/context?s=../broker', 'https://evil.example/api/catalysts', '//evil.example/api/catalysts', '/api/live-quotes?s=A/../../admin/broker']) ok(`may not read ${p}`, !allowed(p));
for (const f of ['../../components/chart/BaxtorRemote', '../../components/chart/BaxtorBoard', '../../components/chart/BaxtorPanels', '../../components/chart/BaxtorApp']) ok(`${f.split('/').pop()} never touches the broker`, !/broker|hotkey'|placeStop|TradePanel/i.test(readFileSync(new URL(`../src/lib/voice/${f}.tsx`, import.meta.url), 'utf8')));
for (const f of ['tasks', 'diagram', 'pictures', 'tapeLink', 'herald', 'calls', 'squawkLog', 'cutIn', 'native', 'board', 'eye', 'skills', 'setup', 'session', 'audio', 'aloud', 'wake', 'memory', 'reader', 'when', 'fresh', 'inbox', 'due', 'study', 'music', 'home']) ok(`${f} never touches the broker`, !/from '[^']*(broker|trade-?log|tradestation|webull)/i.test(readFileSync(new URL(`../src/lib/voice/${f}.ts`, import.meta.url), 'utf8')));
const dock = readFileSync(new URL('../src/components/chart/VoiceDock.tsx', import.meta.url), 'utf8');
ok('the dock never touches the broker', !/broker|hotkey'|smart-stop|postHot|placeStop/i.test(dock));
ok('no skill trades', !SKILLS.some(s => /buy|sell|order(?!s$)|stop|position|account|flatten/i.test(s.name)));
eq('only these skills change the screen', SKILLS.filter(s => s.acts).map(s => s.name).join(), 'add_favorite,remove_favorite,plan_trade,read_chart,set_alert,remove_alert,announce_email,speak_up,show_chart,open_page,show_board,draw_diagram,show_pictures,show_note,play_music,music_control,home_control,home_group,clear_alerts,remove_all_alerts,deep_research,deep_dive,show_tasks,add_tasks,move_task,remove_task,clear_board,set_flow,delete_email,confirm_delete_email,undo_delete_email,add_reminder,add_event,undo_add');
ok('every skill is offered once', new Set(declarations().map(d => d.name)).size === SKILLS.length);
const setup = voiceSetup(), wait = (ms: number) => new Promise(r => setTimeout(r, ms));
ok('hold to talk', setup.realtimeInputConfig.automaticActivityDetection.disabled);
ok('the key is not in the setup', !JSON.stringify(setup).includes('GEMINI'));

// ---- skills ----
const did: string[] = [], asked: string[] = [];
const secret = { positions: [{ sym: 'SOXL', qty: 4321 }], buyingPower: 98765, account: 'ACCT-777' };
const idea = { t: 'FCX', name: 'Freeport', price: 50.123, chg: 13, why: 'Copper tariff', pros: ['a'], cons: ['b'], breaks: null, overhead: null, stats: { rvol: 3, rs: 90 }, ...secret };
let clock = Date.parse('2027-01-04T14:00:00Z'); const disk = new Map<string, string>(), shelf = { getItem: (k: string) => disk.get(k) ?? null, setItem: (k: string, v: string) => { disk.set(k, v); } };
const memory = voiceMemory(() => shelf, () => clock);
const card = (label: string, tickers: string[]) => ({ label, tickers, tiers: { [tickers[0]]: 'green' as const }, rvol: { [tickers[0]]: 3.21 }, cnf: { [tickers[0]]: 75 } });
const LISTS = [card('Setups Summary', ['NVDA']), card('Top Movers', ['MRVL', 'CRDO']), card('Top Movers · Losers', ['PCVX']), card('Top Movers · ETF', ['SOXL']), card('Oversold Bounce', ['TTD']), card('Low-Price Runners', ['ABCD']), card('Stocks in Play', ['CRDO']),
  card('Daily Setups', ['A']), card('EP9M', ['DELL', 'MU']), card('VCP', ['B']), card('Swing', ['C']), card('10/21', ['WDC']), card('$Vol Scanner', ['NVDA']), card('HRS', ['D']), card('100-Bagger', ['E']), card('Liquid Leaders · Gainers', ['GOOGL']), card('Liquid Leaders · RS Highs', ['STX'])];
const SECT = { at: 1, pre: false, ...secret, sectors: [{ sector: 'Energy', avg: -1.2, n: 50, top: [{ t: 'XOM', pct: 0.2, price: 1 }], groups: [{ name: 'Oil Drillers', avg: -2, n: 5, top: [] }] },
  { sector: 'Technology', avg: 2.345, n: 200, top: [{ t: 'MU', pct: 9, price: 1, ...secret }], groups: [{ name: 'Semiconductors', avg: 4, n: 30, top: [{ t: 'MU', pct: 9, price: 1 }] }] }] };
let drawn: Board | null = null;
const at = (d: number, h: number, m = 0) => Date.UTC(2027, 0, d, h + 5, m);   // New York time in January
const BARS = [[at(4, 15, 55), 0, 0, 0, 90, 1], [at(5, 8), 0, 0, 0, 95, 1], [at(5, 9, 30), 0, 0, 0, 100, 1], [at(5, 12), 0, 0, 0, 104, 1], [at(5, 15, 55), 0, 0, 0, 110, 1], [at(5, 17), 0, 0, 0, 50, 1]];
const googled: object[] = [], PICS = [{ src: 'https://upload.wikimedia.org/a.jpg', title: 'A cat', credit: 'Pat, CC BY', page: 'https://commons.wikimedia.org/wiki/A' }];
let shownPics = PICS; const tasks = taskStore(() => shelf, () => clock), readied: string[] = [];
let turnNo = 1, lastHeard = ''; const newsAsked: object[] = [], ID1 = 'abcdef123456', ID2 = 'abcdef654321';
const EARN = [{ date: '2027-02-24', epsActual: null, epsEstimated: 2.87, revenueEstimated: 130e9 }, { date: '2026-11-17', epsActual: 2.68, epsEstimated: 2.49, revenueActual: 116e9, revenueEstimated: 109e9 }, { date: '2026-08-26', epsActual: 2.2, epsEstimated: 2.3, revenueActual: 96e9 }, { date: '2025-11-19', epsActual: 1.34, epsEstimated: 1.26, revenueActual: 58e9 }];
const LINES = [{ at: Date.now() - 7200_000, text: 'Tesla shares halted news pending' }, { at: Date.now() - 60_000, text: 'good morning everybody welcome back' }];
let alertList = [{ id: 'a1', s: 'NVDA', price: 120, dir: 'below', email: 'pat@example.com' }, { id: 'a2', s: 'AMD', price: 200, dir: 'above' }, { id: 'a3', s: 'AMD', price: 210, dir: 'above' }]; const spoke: boolean[] = [], logged: PlatRec[] = [];
let favList = ['NVDA', 'AMD']; const DOTS = { averages: [{ symbol: 'QQQ', day: [{ label: '10', value: 1, above: false }], week: [{ label: '200', value: 1, above: true }], ...secret }], market: { chop: 40.2, chopZone: 'MIXED', chopTrend: 'down', trendMax: 23, chopMin: 45, ...secret } };
const STUDY = { question: 'Q', spoken: 'S', points: ['a'], web: [], at: 1 };
let cleared = 0;
const deps: VoiceDeps = { speaker: async a => (a === 'speakers' ? { speakers: [{ name: 'Patio', kind: 'speaker', playing: true }] } : { error: 'not-connected' }), sources: () => undefined, music: async () => [{ uri: 'spotify:track:4vLYewWIvqHfKtJDk8c8tq' }], clearAlerts: () => { cleared++; }, study: { start: async () => undefined, doing: () => null, last: () => STUDY }, announce: () => undefined, favorites: async a => { if (a.what === 'add') favList.push(a.s); if (a.what === 'remove') favList = favList.filter(t => t !== a.s); return favList; }, dots: () => DOTS, alerts: async a => { if (a.what === 'add') alertList.push({ id: 'n', s: a.s, price: a.price, dir: a.price >= a.now ? 'above' : 'below' }); if (a.what === 'remove') alertList = alertList.filter(x => !a.ids.includes(x.id)); return { alerts: alertList }; }, speakUp: on => { spoke.push(on); }, told: () => [{ text: 'N V D A is up to 140', at: 1 }], squawk: () => LINES, calls: { add: async r => { logged.push(r); }, score: async () => ({ day: tally([], 'day'), swing: tally([], 'swing'), recent: [], left: 0 }) },
  turn: () => turnNo, heard: () => lastHeard, headlines: async a => { newsAsked.push(a); return { items: [{ title: 'Rates held', source: 'Reuters', at: Date.parse('2027-01-04T15:00:00Z'), ...secret }] }; }, tasks, pictures: async () => shownPics, google: async a => { googled.push(a); return { ok: 1 }; }, board: () => drawn, setBoard: b => { drawn = b; }, memory, lists: () => LISTS, tiles: () => JSON.stringify({ tiles: [{ label: 'TONE', value: 'BULLISH', sub: null }, { label: 'BIG MOVERS', value: '', sub: '3.39x', split: [545, 107] }], adv: 3000, dec: 1500, nh: 200, nl: 20, ...secret }),
  get: async p => { asked.push(p);
    if (p.includes('wikipedia')) return { query: { pages: { 1: { index: 1, title: 'Heat pump', extract: 'A device', fullurl: 'https://en.wikipedia.org/wiki/Heat_pump' } } } };
    if (p.includes('geocoding')) return { results: [{ name: 'Portland', admin1: 'Oregon', country: 'United States', latitude: 45.5, longitude: -122.6 }, { name: 'Portland', admin1: 'Maine', country: 'United States', latitude: 43.6, longitude: -70.2 }] };
    if (p.includes('open-meteo')) return { current: { time: '2027-01-02T15:00', temperature_2m: 31.4, weather_code: 0 }, hourly: { time: ['2027-01-02T14:00', '2027-01-02T16:00'], temperature_2m: [33, 29], weather_code: [0, 61] }, daily: { time: ['2027-01-02', '2027-01-03'], weather_code: [3, 75], temperature_2m_max: [33, 30] } };
    if (p.includes('/bars')) return { bars: p.includes('NOPE') ? [] : BARS, ...secret };
    if (p.includes('sectors')) return structuredClone(SECT);
    if (p.includes('live-quotes')) return { session: 'Open', ...secret, quotes: { NVDA: { price: 134.851, pct: 1.234, vol: 139787428, ...secret } } };
    if (p.includes('/control')) return { in: 6e6, out: 4e6, date: '20270104', ...secret };
    if (p.includes('/context')) return { rs: 8, hits: [{ label: 'Swing', tier: 'green', ...secret }], catalyst: { text: 'Chip news' }, ...secret };
    if (p === '/api/news/pool') return { stats: { NVDA: {} }, items: [{ ticker: 'NVDA', scan: 'SIP', stars: 2, catalyst: 'Deal', headline: 'Nvidia signs a chip supply deal with Oracle', newsAge: '2h', newsPublisher: 'Reuters', ...secret }, { ticker: 'ZZZ', scan: 'SIP', stars: 2, catalyst: 'Legal', headline: 'ZZZ shareholder class action deadline reminder law firm', newsAge: '2h' }] };
    if (p === '/api/news') return { results: [{ id: '1', ticker: 'XOM', title: 'Exxon raises its dividend after record output', url: 'https://x.test/1', publishedUtc: new Date(Date.now() - 3600_000).toISOString(), publisher: 'AP', ...secret }] };
    if (p === '/api/news/yahoo') return { items: [] }; if (p === '/api/news/crypto') throw new Error('down');
    if (p === '/api/news/street') return { items: [{ id: 'g', kind: 'grade', tag: 'upgrade', ticker: 'AMD', title: 'AMD upgraded to buy', detail: 'Hold to Buy', publishedUtc: new Date(Date.now() - 3600_000).toISOString(), ...secret }, { id: 'p', kind: 'pr', tag: 'general', ticker: 'FCX', title: 'Freeport opens a mine', detail: null, publishedUtc: new Date().toISOString() }] };
    if (p.includes('/fundamentals')) return p.includes('SPY') ? { error: 'x' } : fundamentals('NVDA', EARN, { priceToEarningsRatioTTM: 40.04, grossProfitMarginTTM: 0.749 }, { targetConsensus: 234, targetHigh: 350, targetLow: 154 }, '2027-01-04');
    if (p.includes('/float')) return { float: 1e9, shortShares: 5e7, daysToCover: 1.23, ...secret };
    if (p.includes('/news')) return { items: [{ title: 'T', publishedUtc: '2027-01-04T15:00:00.000Z', ...secret }] };
    if (p.includes('/name')) return { name: 'NVIDIA', mcap: 3.2364e12, ...secret };
    if (p.includes('sentiment')) return { live: { asOf: 1, rows: [{ t: 'NVDA', st: { bull: 6 }, ...secret }], ...secret } };
    if (p.includes('large')) return { session: 'x', buy: [{ t: 'META', net: 2.85e9, share: 0.947, ...secret }], sell: [] };
    if (p.includes('topd')) return { rows: [{ t: 'PLTR', adr: 4.44, pe: 'loss', ...secret }] };
    return { runAt: '2027-01-04T15:00:00Z', ranked: [{ ticker: 'COPR', name: 'Idaho', chg: 166.3, summary: 'x', mktCap: 3e7, ...secret }], ...secret };
  },
  desk: () => ({ gappers: { at: 1, pre: false, up: [{ t: 'DELL', gap: 9.14, pct: 11, price: 130, vol: 9e6, rvol: 4, filled: false, why: 'Beat', url: null, ...secret }], down: [] }, asOf: 1, market: { stance: 'Risk on', line: 'l', facts: [] }, day: [idea], swing: [], pass: [], looked: 1, phase: 'open', preAt: null, events: [], recap: null, earningsChecked: true, catalyst: null, ...secret }) as never,
  events: () => ({ econ: [{ event: 'CPI', date: '2999-01-01 08:30:00', impact: 'High', ...secret }], earnings: [{ symbol: 'CRM', date: '2999-01-01', ...secret }] }),
  chart: () => ({ symbol: 'QQQ', timeframe: '5m', page: 'chart', flow: false }), word: () => 'Buyers',
  plan: async s => ({ s, name: 'N', price: 10, chg: 1, day: { call: 'Mixed', pros: [], cons: [], plan: { long: true, entry: 10, stop: 9, target: 12 }, ...secret }, dayWhy: '', swing: null, swingWhy: 'no base', ...secret }) as never,
  showChart: (s, t) => did.push(`chart ${s} ${t}`), openPage: p => did.push(`page ${p}`), openPlan: s => did.push(`plan ${s}`), setFlow: on => did.push(`flow ${on}`),
};
const LONG = Array.from({ length: 80 }, (_, i) => [at(1, 9) - (80 - i) * 86400_000, 100, 101 + (i % 9), 99 - (i % 7), 100 + (i % 5), 1e6]);
const ARGS: Record<string, Record<string, unknown>> = { home_group: { name: 'x', action: 'delete' }, home_control: { devices: 'nook', action: 'on' }, deep_dive: { symbol: 'MU' }, look_up: { topic: 'heat pumps' }, play_music: { query: 'so what' }, music_control: { action: 'pause' }, deep_research: { question: 'heat pumps' }, add_reminder: { text: 'Milk' }, add_event: { title: 'Dentist', day: 'tomorrow' }, weather: { place: 'Portland, ME' }, remove_favorite: { symbol: 'QQQ' }, read_chart: { symbol: 'NVDA', timeframe: 'D' }, show_board: { kind: 'line', symbols: 'nvda, amd' }, draw_diagram: { title: 'T', links: 'A > B' }, show_pictures: { query: 'cats' }, show_note: { title: 'T', lines: 'a | b' }, add_tasks: { tasks: 'Call Pat' }, move_task: { about: 'pat', column: 'doing' }, remove_task: { about: 'pat' }, set_alert: { price: '$140' , symbol: 'nvda' }, remove_alert: { symbol: 'NVDA', price: '140' }, announce_email: { on: false }, speak_up: { on: false }, delete_email: { ids: 'abcdef123456' }, desk_ideas: { side: 'day' }, get_prices: { symbols: 'nvda, $amd' }, stock_info: { symbol: 'nvda' }, stock_news: { symbol: 'NVDA' }, plan_trade: { symbol: 'FCX' }, show_chart: { symbol: 'nvda', timeframe: '5m' }, open_page: { page: 'news' }, set_flow: { on: true },
  remember: { note: 'I like five minute charts' }, forget: { about: 'five minute' }, run_routine: { name: 'my morning briefing' }, save_routine: { name: 'Chip check', steps: 'Cover NVDA and SOXL', lookups: 'index_prices, place_order, large_orders' }, delete_routine: { name: 'chip check' } };
for (const s of [...SKILLS].sort((a, b) => Number(a.name === 'delete_routine' || a.name === 'forget') - Number(b.name === 'delete_routine' || b.name === 'forget'))) {
  const r = await runSkill(s.name, ARGS[s.name] ?? {}, { ...deps, ...(s.name === 'read_chart' ? { get: async () => ({ bars: LONG }) } : {}), ...(/reminder|event$|undo_add|music|home|note$|notes$/.test(s.name) ? { mac: async () => [] } : {}) }), t = JSON.stringify(r);
  ok(`${s.name} answers`, r.result != null && !r.error);
  ok(`${s.name} passes nothing about an account on`, !/4321|98765|ACCT-777|positions|buyingPower/.test(t));   // even when the data carries it
}
eq('the screen skills did what was asked', did.join('|'), 'plan FCX|chart NVDA 5m|page news|flow true');
ok('every read was on the list', asked.length > 6 && asked.every(allowed));
const price = (await runSkill('get_prices', { symbols: 'NVDA' }, deps)).result as { prices: { price: number; volume: string }[] };
eq('a price', price.prices[0].price, 134.85); eq('volume in words', price.prices[0].volume, '139.8 million');
const info = (await runSkill('stock_info', { symbol: 'NVDA' }, deps)).result as { moneyFlow: { boughtPct: number }; inControlNow: string; rsRating: number };
eq('dollars bought', info.moneyFlow.boughtPct, 60); eq('RS', info.rsRating, 8);
ok('an unknown skill does nothing', !!(await runSkill('place_order', { symbol: 'NVDA', qty: 100 }, deps)).error);
ok('a bad ticker is refused', /ticker/.test(String((await runSkill('stock_info', { symbol: '../broker' }, deps)).error)));
ok('a bad timeframe is refused', !!(await runSkill('show_chart', { timeframe: '7m' }, deps)).error);
ok('a failed read says so', /down/.test(String((await runSkill('top_catalysts', {}, { ...deps, get: async () => { throw new Error('down'); } })).error)));
eq('nothing else moved the screen', did.length, 4);

// ---- the lists, sectors and scorecard ----
{
  const one = (n: string) => findLists(n, LISTS).map(l => l.label).join('|');
  for (const [said, want] of [['EP list', 'EP9M'], ['the EP9M scan', 'EP9M'], ['ep nine m', 'EP9M'], ['top movers', 'Top Movers'], ['gainers', 'Top Movers'], ['biggest losers', 'Top Movers · Losers'], ['top movers losers', 'Top Movers · Losers'], ['ETFs', 'Top Movers · ETF'], ['ten twenty one', '10/21'], ['10/21', '10/21'],
    ['dollar volume', '$Vol Scanner'], ['$Vol Scanner', '$Vol Scanner'], ['stocks in play', 'Stocks in Play'], ['daily setups', 'Daily Setups'], ['setups summary', 'Setups Summary'], ['swing', 'Swing'], ['VCP', 'VCP'], ['hidden relative strength', 'HRS'], ['hundred bagger', '100-Bagger'], ['oversold bounces', 'Oversold Bounce'], ['low priced runners', 'Low-Price Runners'],
    ['liquid leaders gainers', 'Liquid Leaders · Gainers'], ['liquid leaders', 'Liquid Leaders · Gainers|Liquid Leaders · RS Highs'], ['groceries', ''], ['the list', '']]) eq(`"${said}"`, one(said), want);
  for (const l of LISTS) eq(`${l.label} by its own name`, one(l.label), l.label);
  type L = { list?: string; total?: number; problem?: string; lists?: unknown[]; stocks?: { ticker: string; timesUsualVolume: number | null; checklist: string | null; confidenceOutOf100?: number }[] };
  const ask = async (name?: string, x = deps) => (await runSkill('stock_list', name ? { name } : {}, x)) as { error?: string; result: L };
  const ep = (await ask('EP list')).result; eq('EP names', ep.stocks!.map(s => s.ticker).join(), 'DELL,MU'); eq('its volume', ep.stocks![0].timesUsualVolume, 3.2); eq('its checklist', ep.stocks![0].checklist, 'passes');
  eq('all lists', (await ask()).result.lists!.length, LISTS.length); ok('an unknown list names the rest', !!(await ask('groceries')).result.problem);
  eq('names still come with prices down', (await ask('EP list', { ...deps, get: async () => { throw new Error('down'); } })).result.stocks!.length, 2);
  ok('not loaded says so', /not loaded/.test((await ask('EP', { ...deps, lists: () => [] })).error ?? ''));
  const long = card('EP9M', Array.from({ length: 60 }, (_, i) => `T${i}`)); const r = (await ask('EP', { ...deps, lists: () => [long] })).result; eq('ten read, the total told', `${r.stocks!.length} of ${r.total}`, '10 of 60');
  type S = { sectors: { sector: string; avgChangePct: number }[]; sector?: string; rank?: string; groups?: { group: string }[]; problem?: string };
  const sec = async (name?: string) => (await runSkill('sectors', name ? { name } : {}, deps)).result as S;
  eq('strongest first', (await sec()).sectors.map(s => s.sector).join(), 'Technology,Energy'); eq('one sector', (await sec('tech')).rank, '1 of 2'); eq('one group', (await sec('semiconductors')).groups![0].group, 'Semiconductors'); ok('unknown sector', !!(await sec('weather')).problem);
  const m = (await runSkill('market_health', {}, deps)).result as { readings: { up?: number }[]; newHighs: number }; eq('highs', m.newHighs, 200); eq('big movers', m.readings[1].up, 545);
  ok('no scorecard yet says so', /not loaded/.test(String((await runSkill('market_health', {}, { ...deps, tiles: () => null })).error)));
}

// ---- the board ----
{
  type D = { drawn: string; stocks: { ticker: string; changePct: number }[]; missing: string[]; problem?: string; rows: { sector: string }[] };
  const draw = async (a: Record<string, unknown>) => (await runSkill('show_board', a, deps)) as { error?: string; result: D };
  const one = lineOf('X', BARS, '1D')!; eq('today is regular hours only', one.pts.map(p => p[1]).join(), '100,104,110'); near('and its change', one.chg, 10);
  eq('before the open it shows what there is', lineOf('X', BARS.slice(0, 2).concat([[at(5, 8, 5), 0, 0, 0, 96, 1]]), '1D')!.pts.length, 2); eq('five days keeps the day before', lineOf('X', BARS, '5D')!.pts[0][1], 90); eq('no prices, no line', lineOf('X', [], '1D'), null);
  const year = Array.from({ length: 400 }, (_, i) => [Date.UTC(2026, 0, 1) + i * 86_400_000, 0, 0, 0, 10 + i, 1]); ok('a month is a month', Math.abs(lineOf('X', year, '1M')!.pts.length - 31) <= 1); ok('a year is a year', Math.abs(lineOf('X', year, '1Y')!.pts.length - 366) <= 1);
  drawn = null; await draw({ kind: 'line', symbols: 'AMZN,ORCL' }); eq('two on one chart', drawn!.panels[0].lines!.length, 2); const was = { ...drawn!.slots };
  await draw({ kind: 'area', symbols: 'GOOGL,AMZN,ORCL' }); eq('redrawn, not stacked', drawn!.panels.length, 1); ok('a stock keeps its colour when one is added', drawn!.slots.AMZN === was.AMZN && drawn!.slots.ORCL === was.ORCL && drawn!.slots.GOOGL === 2);
  const r = (await draw({ kind: 'line', symbols: 'AMZN,NOPE' })).result; eq('a stock with no prices is named', r.missing.join(), 'NOPE'); ok('and never drawn', !drawn!.panels[0].lines!.some(l => l.t === 'NOPE'));
  await draw({ kind: 'bars', list: 'sectors', add: true }); eq('put beside it', drawn!.panels.length, 2); eq('strongest first', drawn!.panels[1].rows![0].t, 'Technology');
  for (let i = 0; i < 6; i++) await draw({ kind: 'table', symbols: 'NVDA', add: true }); eq('never more than four', drawn!.panels.length, MAX_PANELS); eq('each can be closed on its own', new Set(drawn!.panels.map(p => p.id)).size, MAX_PANELS);
  const keep = drawn; ok('all prices missing draws nothing', !!(await draw({ kind: 'line', symbols: 'NOPE' })).error && drawn === keep); ok('sectors have no line', !!(await draw({ kind: 'line', list: 'sectors' })).error); ok('nothing named', !!(await draw({ kind: 'bars' })).error); ok('unknown form', !!(await draw({ kind: 'pie', symbols: 'NVDA' })).error);
  ok('a list by name', (await draw({ kind: 'bars', list: 'EP' })).error !== undefined || drawn!.panels[0].title === 'EP9M'); ok('an unknown list says so', !!(await draw({ kind: 'bars', list: 'groceries' })).result.problem);
  await runSkill('clear_board', {}, deps); eq('cleared', drawn, null);
  const a = axis([{ t: 'A', pts: [[1, 10], [3, 11]], chg: 10 }, { t: 'B', pts: [[1, 100], [2, 90], [3, 100]], chg: 0 }]); eq('one time axis', a.times.join(), '1,2,3'); eq('a gap stays a gap', a.at[0].vals[1], null); near('compared from the start', a.at[1].vals[1]!, -10); eq('one stock is in dollars', axis([{ t: 'A', pts: [[1, 10], [3, 11]], chg: 10 }]).pct, false);
  eq('colours free up', put(put(null, { kind: 'line', title: '', at: 0, lines: [{ t: 'A', pts: [], chg: 0 }] }, false), { kind: 'line', title: '', at: 0, lines: [{ t: 'B', pts: [], chg: 0 }] }, false).slots.B, 0);
}
// ---- deleting email, news, voices, the Mac ----
{
  const run = async (n: string, a: Record<string, unknown> = {}, d = deps) => (await runSkill(n, a, d)) as { error?: string; result: Record<string, unknown> }, g: VoiceDeps = { ...deps, google: async a => { googled.push(a); return a.what === 'peek' ? { emails: a.ids.map(id => ({ id, from: 'Shop', subject: 'Sale', when: 'x' })) } : { moved: (a as { ids: string[] }).ids, failed: 0 }; } };
  const did = () => googled.filter(x => /trash/.test((x as { what: string }).what)).length; googled.length = 0;
  ok('nothing to confirm', !!(await run('confirm_delete_email', {}, g)).result.problem);
  const first = await run('delete_email', { ids: `${ID1}, ${ID2}, ${ID1}` }, g); eq('reads back before deleting', `${first.result.count} ${did()}`, '2 0');
  ok('cannot answer for the user', /not answered/.test(String((await run('confirm_delete_email', {}, g)).result.problem))); eq('still nothing gone', did(), 0);
  turnNo++; lastHeard = 'No, leave them'; ok('a no is a no', /did not say yes/.test(String((await run('confirm_delete_email', {}, g)).result.problem))); turnNo++; lastHeard = 'yes'; ok('and ends it', !!(await run('confirm_delete_email', {}, g)).result.problem); eq('nothing gone', did(), 0);
  await run('delete_email', { ids: `${ID1} ${ID2}` }, g); turnNo++; lastHeard = 'Yes please'; eq('a yes moves just those', (await run('confirm_delete_email', {}, g)).result.deleted, 2); eq('to the Trash', JSON.stringify(googled.at(-1)), JSON.stringify({ what: 'trash', ids: [ID1, ID2] })); ok('once', !!(await run('confirm_delete_email', {}, g)).result.problem);
  eq('and back', (await run('undo_delete_email', {}, g)).result.restored, 2); await run('delete_email', { ids: ID1 }, g); turnNo += 3; ok('an old question does not count', !!(await run('confirm_delete_email', {}, g)).result.problem);
  ok('made-up ids', !!(await run('delete_email', { ids: '../x' }, g)).error); ok('twenty at most', !!(await run('delete_email', { ids: Array.from({ length: 21 }, (_, i) => `abcdefgh${i}`).join() }, g)).error); ok('no routine can delete', !ROUTINE_LOOKUPS.some(l => /delete/.test(l))); lastHeard = '';
  await run('google_news', { query: 'Iran', days: '99' }); eq('a news search', JSON.stringify(newsAsked.at(-1)), '{"q":"Iran","topic":"top","days":30}');
  const now = Date.parse('2027-01-04T16:00:00Z'), item = (t: string, d = 'Mon, 04 Jan 2027 15:00:00 GMT') => `<item><title>${t}</title><link>https://news.google.com/x</link><pubDate>${d}</pubDate></item>`;
  const hs = headlines(item('Fed holds rates - again - Reuters') + item('Fed holds rates - again - Yahoo') + item('Later - X', 'Tue, 05 Jan 2027 15:00:00 GMT'), now); eq('one of each, with who said it', JSON.stringify(hs.map(h => [h.title, h.source])), '[["Fed holds rates - again","Reuters"]]');
  ok('only Google News is asked', [newsUrl('a&b=c', 'top', 2), newsUrl(null, 'top', 2), newsUrl(null, 'us', 2)].every(u => u.startsWith('https://news.google.com/rss')) && newsUrl('a&b=c', 'top', 2).includes('a%26b%3Dc%20when%3A2d'));
  ok('every look-up finishes before he speaks', declarations().every(d => d.behavior === 'BLOCKING') && !JSON.stringify(voiceSetup()).includes('thinking'));
  eq('British to start with', JSON.stringify(pickOf({ voice: 'constructor', accent: 'xx' })), '{"voice":"Charon","accent":"en-GB"}'); const s2 = JSON.stringify(voiceSetup(pickOf({ voice: 'Sulafat', accent: 'en-US' }))); ok('the chosen voice', s2.includes('"voiceName":"Sulafat"') && s2.includes('"languageCode":"en-US"') && s2.includes('American accent')); eq('thirty voices', Object.keys(VOICES).length, 30);
  const T = Date.parse('2027-01-04T17:00:00Z'), macAsked: MacAsk[] = [], onMac: VoiceDeps = { ...deps, google: async () => ({ events: [{ what: 'Dentist', when: new Date(T).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) }, { what: 'Call', when: 'x' }] }), mac: async a => { macAsked.push(a); return a.what === 'calendar' ? [{ what: 'Dentist', at: T, end: T + 36e5, allDay: false, where: '' }] : a.what === 'reminders' ? [{ what: 'Milk', list: 'Home', due: null }] : a.what === 'notes' ? [{ id: 'x-coredata://1', title: 'WiFi', at: T, start: 'password: hunter2', locked: false }] : { title: 'WiFi', locked: false, text: 'Router\npassword: hunter2\ncard 4111 1111 1111 1111\ncall 303-555-0100' }; } };
  eq('both calendars, each thing once', ((await run('my_calendar', {}, onMac)).result.events as { what: string }[]).map(e => e.what).join(), 'Dentist,Call'); eq('reminders', JSON.stringify((await run('my_reminders', {}, onMac)).result.reminders), '[{"what":"Milk","list":"Home","due":null,"late":false}]');
  const note = JSON.stringify((await run('read_note', { id: 'x' }, onMac)).result) + JSON.stringify((await run('search_notes', {}, onMac)).result); ok('passwords and cards stay on the Mac', !/hunter2|4111/.test(note) && note.includes('303-555-0100')); eq('ordinary words are left alone', hideSecrets('The pin fell. I passed. Order 12345678.'), 'The pin fell. I passed. Order 12345678.');
  ok('TapeDeck alone says so', /Baxtor app/.test(String((await run('my_reminders')).error))); ok('a Mac that says no is named', /not allow/.test(String((await run('my_calendar', {}, { ...onMac, mac: async () => { throw new Error('not allowed'); } })).result.missing)));
}
// ---- reading a chart, and the lean ----
{
  const DAY = 86400_000, T0 = Date.UTC(2026, 5, 1, 4), mk = (path: [number, number][], wob = 0.3): B[] => { const out: B[] = []; for (let k = 1; k < path.length; k++) { const [i0, p0] = path[k - 1], [i1, p1] = path[k]; for (let i = i0; i < i1; i++) { const a = p0 + ((p1 - p0) * (i - i0)) / (i1 - i0), c = p0 + ((p1 - p0) * (i + 1 - i0)) / (i1 - i0); out.push({ t: T0 + out.length * DAY, o: a, h: Math.max(a, c) + wob, l: Math.min(a, c) - wob, c, v: 1e6 }); } } return out; };
  const names = (b: B[]) => shapes(b).map(s => s.name).join(), flip = (b: B[]) => b.map(x => ({ ...x, o: 200 - x.o, h: 200 - x.l, l: 200 - x.h, c: 200 - x.c }));
  const two = mk([[0, 120], [20, 100], [30, 110], [40, 100], [46, 106]]); ok('a double bottom', names(two).includes('double bottom')); ok('still forming', shapes(two)[0].state.startsWith('forming')); near('its trigger', shapes(two)[0].level!, 110.3); ok('upside down is a double top', names(flip(two)).includes('double top'));
  ok('finished once it closes past the middle', shapes(mk([[0, 120], [20, 100], [30, 110], [40, 100], [53, 113]])).some(s => s.name === 'double bottom' && s.state.startsWith('finished')));
  const hs = mk([[0, 80], [20, 105], [28, 98], [38, 114], [48, 98], [56, 105], [61, 100]]); ok('head and shoulders', names(hs).includes('head and shoulders top')); ok('and upside down', names(flip(hs)).includes('upside-down head and shoulders'));
  const fl = mk([[0, 100], [20, 101], [30, 120], [36, 115]]); ok('a bull flag', names(fl).includes('bull flag')); ok('a bear flag', names(flip(fl)).includes('bear flag')); ok('not once half is given back', !names(mk([[0, 100], [20, 101], [30, 120], [38, 108]])).includes('bull flag'));
  ok('a rising channel', names(mk([[0, 100], [10, 108], [18, 103], [28, 113], [36, 108], [46, 118], [50, 115]])).includes('rising channel')); ok('an ascending triangle', names(mk([[0, 95], [10, 110], [20, 100], [30, 110], [39, 104], [46, 110], [50, 107.5]])).includes('ascending triangle')); ok('a range', names(mk([[0, 100], [10, 110], [20, 100], [30, 110], [40, 100], [45, 105]])).includes('sideways range'));
  eq('a straight line has no shape', names(mk([[0, 100], [60, 101]])), ''); eq('too few bars', shapes(two.slice(0, 20)).length, 0); eq('trend up', trendOf(turns(mk([[0, 100], [10, 110], [16, 105], [26, 118], [32, 112]]), 2)), 'up');
  const cd = (o: number, h: number, l: number, c: number) => candle([...mk([[0, 100], [20, 99]]), { t: 1, o: 99, h: 99.3, l: 98.2, c: 98.4, v: 1 }, { t: 2, o, h, l, c, v: 1 }]); eq('engulfing', cd(98.3, 99.6, 98.2, 99.5), 'bullish engulfing'); eq('hammer', cd(98.5, 98.7, 97, 98.7), 'hammer (long lower wick)');
  const long = mk([[0, 60], [200, 100], [220, 120], [235, 108], [250, 126], [262, 118]]), now = long[long.length - 1].t + 5 * DAY, r = readChart('D', long, long, now)!; eq('reads the trend', r.trend, 'up'); ok('levels on the right sides', (r.facts.levelsAbove as { price: number }[]).every(l => l.price > r.price) && (r.facts.levelsBelow as { price: number }[]).every(l => l.price <= r.price)); ok('what it draws starts on the picture', r.draw.lines.every(l => l.at[0] >= 0 && l.at[2] < r.draw.bars.length)); eq('no chart from nothing', readChart('D', long.slice(0, 10), [], now), null);
  const P = (call: string, isLong = true, more = {}) => ({ s: 'X', live: true, price: 10, day: { call, pros: ['Volume'], cons: ['No news'], plan: { long: isLong, entry: 10, stop: 9.5, target: 11 }, ...more }, dayWhy: '', swing: null, swingWhy: 'Not in an uptrend' }) as unknown as PlanResult, C = (trend: string, aboveVwap: boolean) => ({ trend, aboveVwap }) as unknown as ChartRead, L = (p: PlanResult, c: ChartRead | null = null) => leanOf(p, 'day', c) as Lean;
  eq('a good plan is a lean', L(P('Worth a look')).lean, 'long'); eq('short too', L(P('Worth a look', false)).lean, 'short'); for (const w of ['Mixed', 'Pass']) ok(`${w} is a pass`, L(P(w)).lean === 'pass' && !!L(P(w)).wouldChangeIt);
  const no = L(P('Worth a look'), C('down', false)); ok('the chart can only hold it back', no.lean === 'pass' && /trending down and is below VWAP/.test(no.mainReasonAgainst)); eq('and never make one', L(P('Pass'), C('up', true)).lean, 'pass'); eq('no swing plan', leanOf(P('Mixed'), 'swing', null).mainReasonAgainst, 'Not in an uptrend'); ok('always a reason against', !!L(P('Worth a look', true, { cons: [] })).mainReasonAgainst); near('the stop in percent', L(P('Mixed')).stopPct, 5);
  const bars = long.map(b => [b.t, b.o, b.h, b.l, b.c, b.v]), five = long.slice(0, 78).map((b, i) => [at(4, 9, 30) + i * 300_000, b.o, b.h, b.l, b.c, b.v]), view: VoiceDeps = { ...deps, get: async p => (p.includes('/bars') ? { bars: p.endsWith('5m') ? five : bars, ...secret } : deps.get(p)) }; drawn = null;
  const seen = (await runSkill('read_chart', {}, view)).result as Record<string, unknown>; eq('the chart on screen, unnamed', `${seen.ticker} ${seen.timeframe} ${seen.drawnOnBoard}`, 'QQQ 5m false'); await runSkill('read_chart', { symbol: 'amd', timeframe: 'D', draw: true }, view); eq('drawn when asked', (drawn as Board | null)?.panels[0].kind, 'candles');
  const take = (await runSkill('trade_take', {}, view)).result as Record<string, unknown>; ok('a view on the chart on screen', take.ticker === 'QQQ' && /not a proven edge/.test(String(take.caution))); ok('nothing private in either', !JSON.stringify([seen, take]).includes(Object.keys(secret)[0])); ok('no chart open says so', /No chart is open/.test(String((await runSkill('trade_take', {}, { ...view, chart: () => ({ symbol: '', timeframe: '', page: 'chart', flow: false }) })).error)));
}
// ---- email and calendar ----
{
  const b = (s: string) => Buffer.from(s).toString('base64url'), H = [{ name: 'From', value: '"Pat Lee" <pat@example.com>' }, { name: 'Subject', value: 'Lunch?' }], t0 = String(Date.parse('2027-01-04T17:00:00Z'));
  googled.length = 0; await runSkill('search_email', {}, deps); await runSkill('read_email', { id: 'abc' }, deps); await runSkill('my_calendar', { days: '99' }, deps);
  eq('unread mail when nothing is named, and a sane number of days', JSON.stringify(googled), '[{"what":"mail","q":"in:inbox is:unread newer_than:1d"},{"what":"message","id":"abc"},{"what":"calendar","days":14}]');
  ok('not connected says so', /connect/i.test(String((await runSkill('search_email', {}, { ...deps, google: async () => { throw new Error('Gmail is not connected'); } })).error)));
  const row = mailRow({ id: 'x', snippet: 'Tom &amp; I', labelIds: ['UNREAD'], internalDate: t0, payload: { headers: H } }); eq('who and what', `${row.from}|${row.subject}|${row.start}|${row.unread}|${row.when}`, 'Pat Lee|Lunch?|Tom & I|true|Mon, Jan 4, 10:00 AM');
  eq('plain text first', mailText({ id: 'x', payload: { headers: H, parts: [{ mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b('Hi  there\r\n\r\nsee https://x.co/a?b=1') } }, { mimeType: 'text/html', body: { data: b('<p>no</p>') } }] }] } }).text, 'Hi there\nsee [link]');
  eq('web mail is cleaned', mailText({ id: 'x', payload: { mimeType: 'text/html', body: { data: b('<style>p{}</style><p>Hello&nbsp;Pat</p><div>Bye</div>') } } }).text, 'Hello Pat\nBye'); ok('long mail is cut', mailText({ id: 'x', payload: { mimeType: 'text/plain', body: { data: b('a'.repeat(9000)) } } }).cutShort);
  eq('an attachment is not read', mailText({ id: 'x', snippet: 's', payload: { parts: [{ mimeType: 'text/plain', filename: 'a.txt', body: { data: b('secret') } }] } }).text, 's');
  eq('the day', agenda({ timeZone: 'America/Denver', items: [{ summary: 'Dentist', start: { dateTime: '2027-01-04T17:00:00Z' }, end: { dateTime: '2027-01-04T18:00:00Z' } }, { start: { date: '2027-01-05' } }, { status: 'cancelled' }] }).map(e => `${e.what} ${e.when} ${e.until}`).join('|'), 'Dentist Mon, Jan 4, 10:00 AM 11:00 AM|Busy 2027-01-05 all day null');
  eq('today starts at midnight here', new Date(dayStart(Date.parse('2027-01-05T03:30:10Z'), 'America/Denver')).toISOString(), '2027-01-04T07:00:00.000Z');
  const own = readFileSync(new URL('../src/lib/google/owner.ts', import.meta.url), 'utf8'); eq('what it may touch at Google', (own.match(/googleapis\.com\/auth\/[\w.]+/g) ?? []).join(), 'googleapis.com/auth/gmail.modify,googleapis.com/auth/calendar.readonly,googleapis.com/auth/drive.readonly'); ok('never sends, never deletes for good', !/messages\/send|drafts|batchDelete|'DELETE'/.test(own)); ok('the sign-in is kept encrypted', own.includes('box: seal(t.refresh)'));
}
// ---- the Mac app ----
{
  const run = async (n: string, a: Record<string, unknown> = {}, d = deps) => (await runSkill(n, a, d)) as { error?: string; result: Record<string, unknown> }, kinds = () => drawn?.panels.map(p => p.kind).join();
  drawn = null; await run('add_tasks', { tasks: 'Call the dentist | Order new mic' }); eq('tasks go on the board', kinds(), 'tasks'); eq('two added', tasks.get().length, 2);
  await run('move_task', { about: 'the dentist', column: 'done' }); eq('moved by its words', tasks.get()[0].in, 'done'); ok('unsure: asks', !!(await run('move_task', { about: 'my to the', column: 'done' })).result.problem); eq('said loosely', columnOf("I've started it"), 'doing');
  await run('show_note', { title: 'Plan', lines: 'One | Two' }); eq('a note leaves the to-do board up', kinds(), 'tasks,note'); await run('show_note', { title: 'B', lines: 'x' }); eq('and replaces the last one', kinds(), 'tasks,note'); await run('show_tasks'); eq('never two to-do boards', kinds(), 'tasks,note');
  await run('remove_task', { about: 'mic' }); eq('removed', tasks.get().length, 1); eq('kept on this computer', taskStore(() => shelf).get().length, 1);
  await run('draw_diagram', { title: 'Flow', links: 'Idea > Draft; Draft > Review: by Friday; Review > Draft; Review > Publish', add: true }); eq('a diagram beside them', kinds(), 'tasks,note,diagram');
  const L = readLinks('Idea > Draft; Draft > Review: by Friday; Review > Draft; Review > Publish'), lay = layout(L); eq('labels', L[1].label, 'by Friday'); eq('a loop still ends', lay.boxes.length, 4); eq('in steps', lay.boxes.map(b => b.x / (BOX.w + BOX.gx)).join(), '0,1,2,3'); eq('chains', readLinks('A -> B → C').length, 2);
  ok('no two boxes overlap', layout(readLinks('A > B; A > C; A > D; B > E; C > E; D > E; E > A; X > C')).boxes.every((b, i, all) => all.every((c, k) => i === k || b.x !== c.x || Math.abs(b.y - c.y) >= BOX.h)));
  ok('nothing to draw says so', !!(await run('draw_diagram', { title: 'x', links: 'nothing' })).error); ok('too many boxes says so', /18/.test((await run('draw_diagram', { title: 'x', links: Array.from({ length: 30 }, (_, i) => `a${i} > b${i}`).join(';') })).error ?? ''));
  await run('show_pictures', { query: 'cats' }); eq('pictures', kinds(), 'tasks,pictures'); shownPics = []; ok('none found', !!(await run('show_pictures', { query: 'zz' })).result.problem); shownPics = PICS;
  const wiki = (u: string) => ({ query: { pages: { 1: { index: 2, title: 'File:B_c.jpg', imageinfo: [{ thumburl: u, descriptionurl: 'https://commons.wikimedia.org/wiki/B', extmetadata: { Artist: { value: '<a href="x">Pat</a>' }, LicenseShortName: { value: 'CC0' } } }] } } } });
  eq('with credit', JSON.stringify(readPics(wiki('https://upload.wikimedia.org/b.jpg'))), '[{"src":"https://upload.wikimedia.org/b.jpg","page":"https://commons.wikimedia.org/wiki/B","title":"B c","credit":"Pat, CC0"}]'); eq('only from Wikimedia', readPics(wiki('https://evil.example/b.jpg')).length, 0);
  const live: VoiceDeps = { ...deps, ready: async w => { readied.push(w); } };
  for (const [n, a, want] of [['get_prices', { symbols: 'NVDA' }, ''], ['stock_list', { name: 'EP' }, 'cards'], ['market_overview', {}, 'desk'], ['show_board', { kind: 'line', symbols: 'NVDA' }, ''], ['show_board', { kind: 'bars', list: 'sectors' }, ''], ['show_board', { kind: 'bars', list: 'EP' }, 'cards'], ['run_routine', { name: 'morning briefing' }, 'desk,cards'], ['show_tasks', {}, '']] as const) { readied.length = 0; await run(n, a, live); eq(`${n} loads only what it needs`, readied.join(), want); }
  ok('no chart open says so', /not open/.test((await run('current_chart', {}, { ...deps, chart: () => ({ symbol: '', timeframe: '', page: 'chart', flow: false }) })).error ?? ''));
  const src = readFileSync(new URL('../src/components/chart/BaxtorApp.tsx', import.meta.url), 'utf8');
  ok('the lists are let go', /setTimeout\(\(\) => \{ on\.current = false; setLists\(false\); \}, KEEP_LISTS\)/.test(src) && /\{lists && <CardsHarvester \/>\}/.test(src)); ok('the Desk is never polled there', !/useDeskFeed/.test(src)); eq('three timers', (src.match(/poll\(|setInterval/g) ?? []).join(), 'poll(,poll(,poll('); eq('the only thing they fetch is the version, every 15 minutes', (src.match(/fetch\('[^']+'/g) ?? []).join(), "fetch('/api/admin/chart/voice'"); ok('15 minutes', /15 \* 60_000\), quick/.test(src));
  // the link
  eq('a chart ask', JSON.stringify(readTapeAsk('{"do":"chart","s":"NVDA","tf":"5m","x":1}')), '{"do":"chart","s":"NVDA","tf":"5m"}'); for (const bad of ['', 'x', 'null', '{"do":"buy","s":"NVDA"}', '{"do":"chart"}', '{"do":"chart","s":"<b>"}', '{"do":"page","page":"admin"}', '{"do":"plan"}']) eq(`refused: ${bad}`, readTapeAsk(bad), null);
  eq('the chart on screen', readTapeSays('{"t":"state","symbol":"MU","timeframe":"5m","page":"desk","flow":true,"positions":[1]}') && JSON.stringify(readTapeSays('{"t":"state","symbol":"MU","timeframe":"5m","page":"desk","flow":true,"positions":[1]}')), '{"t":"state","symbol":"MU","timeframe":"5m","page":"desk","flow":true}'); eq('odd news is dropped', readTapeSays('{"t":"state","symbol":"MU","page":"x"}'), null);
  const socks: { url: string; onopen?: () => void; onclose?: () => void; onmessage?: (e: { data: string }) => void; readyState: number; out: string[]; send: (s: string) => void; close: () => void }[] = [], states: boolean[] = [], asks: unknown[] = [];
  const link = linkToApp({ again: 5, onState: s => states.push(s), onAsk: a => asks.push(a), open: url => { const w = { url, readyState: 1, out: [] as string[], send: (s: string) => { w.out.push(s); }, close: () => undefined }; socks.push(w); return w as never; } });
  ok('this Mac only', socks[0].url.startsWith('ws://127.0.0.1:')); socks[0].onopen!(); socks[0].onmessage!({ data: '{"do":"flow","on":true}' }); socks[0].onclose!(); await new Promise(r => setTimeout(r, 20)); eq('tries again', socks.length, 2); eq('and says so', states.join(), 'true,false'); eq('asks arrive', asks.length, 1); link.stop();
  // the ear
  const fed: string[] = []; let ends = 0; const gate = earGate(p => fed.push(p), () => { ends++; }), feed = (n: number, level: number) => { for (let i = 0; i < n; i++) gate.push({ data: String(i), level }); };
  feed(50, 0.001); eq('a quiet room feeds nothing', fed.length, 0); feed(3, 0.05); eq('speech, with the half second before', fed.length, 7); feed(12, 0.001); eq('ends after quiet', ends, 1); feed(20, 0.001); eq('and rests', fed.length, 19); feed(401, 0.05); eq('a long stretch is cut', ends, 2);
  // signing the app in
  const secret = 'a'.repeat(64), c = await fingerprint(secret); ok('a fingerprint', goodPrint(c) && !goodPrint('x')); const t = await appToken('o@example.com', c);
  eq('the right secret', await appEmail(t, secret), 'o@example.com'); eq('the wrong one', await appEmail(t, 'b'.repeat(64)), null); eq('too late', await appEmail(await appToken('o@example.com', c, Date.now() - 130_000), secret), null); eq('not a magic link', await appEmail('x.y', secret), null);
  drawn = null;
}
// ---- the iPad's taps ----
for (const bad of ['', '{', 'null', '{"do":"order"}', '{"do":"routine"}', '{"do":"routine","name":" "}', '{"do":"page","page":"admin"}']) eq(`refused: ${bad}`, readAsk(bad), null);
eq('talk', readAsk('{"do":"talk","x":1}')!.do, 'talk'); eq('a page', JSON.stringify(readAsk('{"do":"page","page":"news","url":"x"}')), '{"do":"page","page":"news"}');

// ---- memory and routines ----
{
  const run = async (n: string, a: Record<string, unknown> = {}) => (await runSkill(n, a, deps)) as { error?: string; result: unknown };
  await run('remember', { note: 'I trade the first hour only' }); await run('remember', { note: 'i trade the first hour only!' }); eq('a note once', memory.get().notes.length, 1);
  for (const t of ['My account balance is 50,000', 'I bought 500 shares of SOXL', 'my password is x', "I'm long NVDA", 'my positions are red']) { ok(`refused: ${t}`, !!(await run('remember', { note: t })).error); ok('private', isPrivate(t)); }
  for (const t of ['I like five minute charts', 'Skip oil stocks in my briefing', 'I prefer short answers', 'I trade the first hour only']) ok(`fine: ${t}`, !isPrivate(t));
  memory.heard('Why is FCX up?', 'Copper tariffs.'); memory.heard('I bought 500 shares of SOXL', 'Noted.'); memory.heard('', 'x'); eq('private talk is not written down', memory.get().talk.length, 1);
  const again = voiceMemory(() => shelf, () => clock); eq('it survives a refresh', again.get().notes[0].text, 'I trade the first hour only'); eq('and the talk', again.get().talk[0].you, 'Why is FCX up?');
  ok('recall gives both', JSON.stringify(await run('recall')).includes('Copper tariffs') && JSON.stringify(await run('recall')).includes('first hour'));
  clock += 15 * 86_400_000; eq('old talk goes after two weeks', voiceMemory(() => shelf, () => clock).get().talk.length, 0);
  eq('forget nothing by accident', memory.forget('').length + memory.forget('the').length, 0); eq('forget one', memory.forget('first hour').length, 1);
  for (const r of BUILT_IN) ok(`${r.name} uses real look-ups`, r.lookups.length > 0 && r.lookups.every(l => ROUTINE_LOOKUPS.includes(l) && SKILLS.some(s => s.name === l)));
  const b = (await run('run_routine', { name: 'the morning briefing routine' })).result as { routine: string; data: Record<string, unknown> }; eq('found by what people say', b.routine, 'morning briefing'); eq('with all its data', Object.keys(b.data).join(), BUILT_IN[0].lookups.join());
  const down = (await runSkill('run_routine', { name: 'closing recap' }, { ...deps, get: async () => { throw new Error('down'); } })).result as { data: { calendar: { economic?: unknown }; top_catalysts: { error?: string } } }; ok('one dead feed does not stop a routine', !!down.data.top_catalysts.error && !!down.data.calendar.economic);
  const s = await run('save_routine', { name: 'Chip Check', steps: 'Cover NVDA', lookups: 'index_prices,place_order' }); ok('saved', !s.error); eq('only reading look-ups are kept', memory.find('chip check')!.lookups.join(), 'index_prices');
  ok('no account routine', !!(await run('save_routine', { name: 'x', steps: 'Read my positions' })).error); ok('unknown routine lists the rest', JSON.stringify(await run('run_routine', { name: 'laundry' })).includes('midday check'));
  memory.saveRoutine('morning briefing', [], 'Just the weather'); eq('a built-in can be replaced', memory.find('morning briefing')!.steps, 'Just the weather'); memory.dropRoutine('morning briefing'); eq('and comes back', memory.find('morning briefing')!.steps, BUILT_IN[0].steps);
  for (let i = 0; i < 90; i++) memory.heard(`q${i}`, 'a'); eq('a short history', memory.get().talk.length, KEEP.talk); ok('a routine fits the limit', MAX_ROUTINE < 30_000);
  ok('broken storage is survived', voiceMemory(() => ({ getItem: () => '{bad', setItem: () => { throw new Error('full'); } })).get().notes.length === 0);
}

// ---- adding to the Mac, and files ----
{
  const now = new Date(2027, 0, 2, 13, 20).getTime(), w = (a: object) => { const r = whenOf(a, now); return r && `${new Date(r.at).toString().slice(0, 21)}${r.allDay ? ' all day' : ''}`; }, no = (a: object) => { try { whenOf(a, now); return ''; } catch (e) { return (e as Error).message; } };
  eq('tomorrow at 3', w({ day: 'Tomorrow', time: '15:00' }), 'Sun Jan 03 2027 15:00'); eq('a time already gone today is tomorrow', w({ time: '09:30' }), 'Sun Jan 03 2027 09:30'); eq('later today', w({ time: '16:00' }), 'Sat Jan 02 2027 16:00'); eq('the next Friday', w({ day: 'friday', time: '08:00' }), 'Fri Jan 08 2027 08:00');
  eq('the same weekday, later', w({ day: 'saturday', time: '18:00' }), 'Sat Jan 02 2027 18:00'); eq('the same weekday, gone', w({ day: 'saturday', time: '08:00' }), 'Sat Jan 09 2027 08:00'); eq('a date', w({ day: '2027-02-28' }), 'Sun Feb 28 2027 00:00 all day'); eq('in 20 minutes', w({ inMinutes: '20' }), 'Sat Jan 02 2027 13:40'); eq('nothing given', w({}), null);
  for (const bad of [{ day: '2027-02-30' }, { day: '2026-12-31' }, { day: 'today', time: '09:00' }, { time: '3pm' }, { day: 'someday' }, { inMinutes: '-5' }]) ok(`refused: ${JSON.stringify(bad)}`, !!no(bad));
  const asked: MacAsk[] = [], mac: VoiceDeps = { ...deps, mac: async a => { asked.push(a); return a.what === 'pdf' ? { text: 'Lease\nSSN: 123-45-6789\nRent 1,200', pages: 2, cut: false } : { title: 'Milk' }; } }, go = async (n: string, a = {}, d = mac) => (await runSkill(n, a, d)) as { error?: string; result: Record<string, unknown> };
  const r = await go('add_reminder', { text: 'Buy milk', day: 'tomorrow', time: '15:00' }); eq('a reminder', `${r.result.added} ${/3:00/.test(String(r.result.due))} ${JSON.stringify(asked[0]).includes('"allDay":false')}`, 'Buy milk true true');
  const e = await go('add_event', { title: 'Dentist', day: 'friday', time: '10:00', minutes: '30' }), x = asked.at(-1) as { at: number; end: number }; ok('an event lasts as long as said', x.end - x.at === 30 * 60_000 && e.result.minutes === 30); ok('no day, no event', /which day/.test(String((await go('add_event', { title: 'Dentist' })).error))); ok('not from TapeDeck', /Baxtor app/.test(String((await go('add_reminder', { text: 'x' }, deps)).error))); ok('undo', (await go('undo_add')).result.removed === 'Milk');
  const got: unknown[] = [], drive = { ...mac, google: async (a: unknown) => { got.push(a); return (a as { what: string }).what === 'file' ? { id: 'f', name: 'Lease.pdf', pdf: true, parts: 2 } : { data: 'AAAA' }; } } as VoiceDeps, p = await go('read_drive_file', { id: 'f' }, drive);
  eq('a PDF comes in parts', got.length, 3); eq('joined for the Mac', (asked.at(-1) as { data: string }).data, 'AAAAAAAA'); ok('secrets taken out of it', String(p.result.text).includes('Rent') && !String(p.result.text).includes('6789')); ok('a phone says why not', /Mac/.test(String((await go('read_drive_file', { id: 'f' }, { ...drive, mac: undefined })).result.problem))); ok('a scan says so', /scan/.test(String((await go('read_drive_file', { id: 'f' }, { ...drive, mac: async () => ({ text: ' \n ', pages: 3 }) })).result.problem)));
  /* A zip written by hand: one part packed, one not. */
  const zip = (f: Record<string, string>) => { const a: Buffer[] = [], c: Buffer[] = []; let off = 0; Object.entries(f).forEach(([n, t], i) => { const raw = Buffer.from(t), d = i % 2 ? raw : deflateRawSync(raw), h = Buffer.alloc(30), k = Buffer.alloc(46), nb = Buffer.from(n); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(nb.length, 26); k.writeUInt32LE(0x02014b50); k.writeUInt16LE(i % 2 ? 0 : 8, 10); k.writeUInt32LE(d.length, 20); k.writeUInt16LE(nb.length, 28); k.writeUInt32LE(off, 42); a.push(h, nb, d); c.push(k, nb); off += 30 + nb.length + d.length; }); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50); end.writeUInt16LE(c.length / 2, 10); end.writeUInt32LE(off, 16); return Buffer.concat([...a, ...c, end]); };
  eq('Word', officeText(zip({ 'word/document.xml': '<w:p><w:r><w:t xml:space="preserve">Rent &amp; food</w:t></w:r></w:p><w:p><w:t>Done &#8364;5</w:t></w:p>' }), 'word'), 'Rent & food\nDone €5\n');
  eq('Excel', officeText(zip({ 'xl/workbook.xml': '<sheets><sheet name="A &amp; B" sheetId="1" r:id="rId7"/></sheets>', 'xl/_rels/workbook.xml.rels': '<Relationship Id="rId7" Target="worksheets/sheet1.xml"/>', 'xl/sharedStrings.xml': '<sst><si><t>Rent</t></si><si><r><t>Fo</t></r><r><t>od</t></r></si></sst>', 'xl/worksheets/sheet1.xml': '<cols><col min="1"/></cols><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><f>1+1</f><v>2</v></c></row><row r="2"/><row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3" s="4"/><c r="C3" t="inlineStr"><is><t>hi</t></is></c></row>' }), 'excel'), 'Sheet A & B\nRent | 2\nFood |  | hi\n');
  eq('PowerPoint, in order', officeText(zip({ 'ppt/slides/slide10.xml': '<a:p><a:t>Ten</a:t></a:p>', 'ppt/slides/slide2.xml': '<a:p><a:t>Two</a:t></a:p>' }), 'slides').replace(/\n+/g, '|'), 'Slide 1|Two|Slide 2|Ten|'); ok('a locked file is an error, not a crash', (() => { try { officeText(Buffer.from('not a zip at all, sorry, nothing here'), 'word'); return false; } catch { return true; } })());
  eq('a kind in words', fileRow({ id: 'x', mimeType: 'application/pdf' }).kind, 'PDF');
}

// ---- reading aloud in his own voice ----
{
  const known = JSON.stringify(voiceSetup(pickOf(null), ['weather', 'nope'])); ok('only skills the page has', known.includes('"weather"') && !known.includes('"stock_info"') && !known.includes('"nope"')); const rs = JSON.stringify(readSetup(pickOf({ voice: 'Sulafat', accent: 'en-US' }))); ok('the reader has his voice and no skills', rs.includes('Sulafat') && rs.includes('en-US') && !rs.includes('functionDeclarations'));
  eq('the voice reaches TapeDeck', JSON.stringify(readTapeAsk('{"do":"voice","voice":"Kore","accent":"en-AU","x":1}')), '{"do":"voice","voice":"Kore","accent":"en-AU"}'); eq('an odd one becomes the usual', (readTapeAsk('{"do":"voice","voice":"<b>"}') as { voice: string }).voice, 'Charon');
  setBuild('a'); sawBuild('a'); ok('same version', !isOld()); sawBuild(undefined); ok('no answer is not an update', !isOld()); sawBuild('b'); ok('an update is seen', isOld()); setBuild(''); sawBuild('b'); ok('never on a local copy', !isOld());
  Object.assign(READ, { late: 60, stall: 200, idle: 80, rest: 1000 });
  const mk = (o: { noPass?: boolean; mute?: boolean } = {}) => {
    let idle = () => undefined as void, loud = false, passes = 0, t = 0, stops = 0; const sent: string[] = [], spare: string[] = [], socks: (Socket & { closed?: number })[] = []; let voice = 'v1';
    const say = (m: object) => (socks.at(-1)!.onmessage as never as (e: object) => void)({ data: JSON.stringify(m) });
    const r = reader({ pass: async () => { passes++; if (o.noPass) throw new Error('x'); return { token: 't', setup, expires: 0 }; }, clock: () => t, voice: () => voice, spare: x => spare.push(x),
      open: () => { const s = { onopen: null, onmessage: null, onclose: null, close: () => { s.closed = 1; }, send: (x: string) => { const m = JSON.parse(x); if (m.setup) setTimeout(() => say({ setupComplete: {} }), 2); else { sent.push(m.clientContent.turns[0].parts[0].text); if (!o.mute) setTimeout(() => { say({ serverContent: { modelTurn: { parts: [{ inlineData: { data: 'AAAA' } }] } } }); say({ serverContent: { turnComplete: true } }); }, 2); } } } as Socket & { closed?: number }; socks.push(s); setTimeout(() => (s.onopen as never as () => void)?.(), 2); return s; },
      speaker: () => ({ play: () => { loud = true; }, stop: () => { stops++; loud = false; }, onIdle: f => { idle = f; }, busy: () => loud, level: () => 0, duck: () => undefined }) });
    return { r, sent, spare, socks, done: () => { loud = false; idle(); }, set: (v: string) => { voice = v; }, later: (n: number) => { t += n; }, get passes() { return passes; }, get stops() { return stops; } };
  };
  const a = mk(); a.r.say('one'); a.r.say('two'); await wait(25); eq('one at a time', a.sent.join(), 'one'); a.done(); await wait(15); eq('the next when the first is done', a.sent.join(), 'one,two'); a.done(); eq('one pass for both', a.passes, 1); await wait(110); ok('the line closes when quiet', a.socks[0].closed === 1); a.r.say('three'); await wait(25); eq('and opens again', `${a.sent.at(-1)} ${a.passes}`, 'three 2'); a.r.stop(); eq('stopped at once', a.stops, 1); eq('never the spare voice', a.spare.length, 0);
  a.set('v2'); a.r.say('four'); await wait(25); eq('a new voice, a new line', a.passes, 3); a.r.stop();
  const b = mk({ noPass: true }); b.r.say('x'); await wait(10); eq('no Google, the Mac says it', b.spare.join(), 'x'); b.r.say('y'); eq('and keeps to that a while', `${b.spare.join()} ${b.passes}`, 'x,y 1'); b.later(1001); b.r.say('z'); await wait(10); eq('then tries again', b.passes, 2);
  const c = mk({ mute: true }); c.r.say('x'); await wait(90); eq('silence, the Mac says it', c.spare.join(), 'x'); ok('and the line is let go', c.socks[0].closed === 1);
}

// ---- the conversation ----
Object.assign(WAIT, { echo: 0, tap: 20, tail: 15, idle: 120, answer: 150, hold: 5000 });
let picture: string | null = null;
function rig(opts: { micFails?: boolean; noKey?: boolean; silent?: boolean; refuseResume?: boolean } = {}) {
  let loudNow = 0; const ducks: boolean[] = [];
  const sent: Record<string, unknown>[] = [], states: VoiceState[] = [], socks: (Socket & { closed?: number })[] = [], played: string[] = [], skills: string[] = [];
  let heard: ((b: string) => void) | null = null, passes = 0, stops = 0, micOff = 0, idle = () => undefined as void;
  const say = (m: object, i = socks.length - 1) => (socks[i].onmessage as never as (e: object) => void)?.({ data: JSON.stringify(m) });
  const v = new VoiceSession({
    pass: async () => { passes++; if (opts.noKey) throw new Error('no-key'); return { token: 't/1', setup, expires: Date.now() + 3600_000 }; },
    open: () => {
      const s = { onopen: null, onmessage: null, onclose: null, close: () => { s.closed = 1; }, send: (x: string) => { const m = JSON.parse(x); sent.push(m);
        if (m.setup) setTimeout(() => { if (opts.refuseResume && m.setup.sessionResumption.handle) (s.onclose as never as (e: object) => void)({ code: 1008 }); else if (!opts.silent) (s.onmessage as never as (e: object) => void)({ data: new Blob(['{"setupComplete":{}}']) }); }, 5); } } as Socket & { closed?: number };
      socks.push(s); setTimeout(() => (s.onopen as never as () => void)?.(), 5); return s;
    },
    mic: { start: async f => { if (opts.micFails) throw new Error('denied'); heard = f; }, stop: () => { micOff++; heard = null; }, rate: () => 16000 },
    speaker: { play: b => { played.push(b); }, stop: () => { stops++; }, onIdle: f => { idle = f; }, busy: () => loudNow > 0, level: () => loudNow, duck: low => { ducks.push(low); } },
    skill: async (n, a) => { skills.push(n); return runSkill(n, a, deps); }, on: s => states.push(s), eye: () => picture,
  });
  const kinds = () => sent.map(m => { const r = (m as { realtimeInput?: object }).realtimeInput; return r ? Object.keys(r)[0] : Object.keys(m)[0]; }).join();
  return { ducks, playing: (x: number) => { loudNow = x; }, v, sent, states, socks, played, skills, say, kinds, talk: (b: string) => heard?.(b), last: () => states[states.length - 1], get passes() { return passes; }, get stops() { return stops; }, get micOff() { return micOff; }, idle: () => idle() };
}
const audio = { modelTurn: { parts: [{ inlineData: { data: 'AAAA' } }] } };
{
  const r = rig();
  r.v.press(); r.talk('one'); await wait(60); r.talk('two'); r.v.release(); r.talk('tail'); await wait(40);
  eq('speech goes out in order, the first words kept while connecting', r.kinds(), 'setup,activityStart,audio,audio,audio,activityEnd');
  r.talk('after'); await wait(5);
  ok('nothing is heard after letting go', !JSON.stringify(r.sent.slice(1)).includes('after'));
  eq('waiting', r.last().phase, 'thinking');
  r.say({ toolCall: { functionCalls: [{ id: 'a', name: 'get_prices', args: { symbols: 'NVDA' } }, { id: 'b', name: 'place_order', args: {} }] } }); await wait(20);
  const resp = (r.sent.at(-1) as { toolResponse: { functionResponses: { id: string; response: { error?: string } }[] } }).toolResponse.functionResponses;
  eq('each look-up is answered by its id', resp.map(x => x.id).join(), 'a,b'); ok('an order is refused', !!resp[1].response.error);
  r.say({ serverContent: { inputTranscription: { text: 'Price of Nvidia' } } }); r.say({ serverContent: { ...audio, outputTranscription: { text: 'Nvidia is ' } } }); r.say({ serverContent: { outputTranscription: { text: '134.85.' } } }); await wait(10);
  eq('words on screen', `${r.last().heard}|${r.last().said}`, 'Price of Nvidia|Nvidia is 134.85.'); eq('speaking', r.last().phase, 'speaking'); eq('played', r.played.length, 1);
  // interrupt: the old answer stops and its late audio is not played
  const stops = r.stops; r.v.press(); ok('a press stops the voice', r.stops > stops); r.talk('x'); r.say({ serverContent: audio }); await wait(30); eq('late audio is dropped', r.played.length, 1);
  r.say({ serverContent: { interrupted: true } }); r.say({ serverContent: { turnComplete: true } }); r.v.release(); await wait(30);
  r.say({ serverContent: audio }); await wait(10); eq('the next answer plays', r.played.length, 2);
  r.say({ sessionResumptionUpdate: { resumable: true, newHandle: 'h1' } }); r.say({ serverContent: { turnComplete: true } }); await wait(10); eq('ready again', r.last().phase, 'ready');
  // a quick tap says nothing
  const n = r.sent.length; r.v.press(); r.talk('click'); r.v.release(); await wait(40); eq('a tap sends nothing', r.sent.length, n);
  await wait(130); eq('quiet closes the line', r.last().phase, 'off'); ok('and the mic', r.micOff === 1 && !!r.socks[0].closed);
  r.v.press(); r.talk('y'); await wait(60); eq('picked up where it left off', JSON.stringify((r.sent.filter(m => 'setup' in m).at(-1) as { setup: { sessionResumption: object } }).setup.sessionResumption), '{"handle":"h1"}'); eq('on the same pass', r.passes, 1);
  r.v.end(); eq('closed', r.last().phase, 'off');
}
{
  const r = rig({ refuseResume: true });
  r.v.press(); r.talk('a'); await wait(40); r.v.release(); await wait(25); r.say({ sessionResumptionUpdate: { resumable: true, newHandle: 'old' } }); r.say({ serverContent: { turnComplete: true } }); await wait(160);
  r.v.press(); r.talk('b'); await wait(80); r.v.release(); await wait(25);
  eq('a refused pick-up starts a new talk', r.passes, 2); eq('and keeps what was said', r.last().phase, 'thinking'); r.v.end();
}
{ const r = rig(); r.v.press(); r.talk('a'); await wait(5); r.v.release(); await wait(40); eq('a stray tap asks Google nothing', r.passes, 0); eq('and turns the mic back off', r.micOff, 1); }
{ const r = rig({ noKey: true }); r.v.press(); r.talk('a'); await wait(40); ok('no key yet: says what to do', /GEMINI_API_KEY/.test(r.last().error ?? '')); eq('and stops', r.last().phase, 'off'); }
{ const r = rig({ micFails: true }); r.v.press(); await wait(40); ok('blocked mic says so', /microphone/i.test(r.last().error ?? '')); eq('nothing sent', r.kinds().includes('audio'), false); }
{ const r = rig({ silent: true }); r.v.press(); r.talk('a'); await wait(30); r.v.release(); await wait(200); ok('a line that never opens gives up', /No answer/.test(r.last().error ?? '')); }
{ const r = rig(); r.v.press(); await wait(40); r.v.release(); await wait(30); eq('no sound, no question', r.kinds(), 'setup'); r.v.end(); }
{ const r = rig(); r.v.press(); r.talk('a'); await wait(40); r.v.release(); await wait(25); (r.socks[0].onclose as never as (e: object) => void)({ code: 1011 }); ok('the limit is named', /limit/.test(r.last().error ?? '')); r.v.end(); }

// ---- new email ----
{
  const m = (id: string, from = 'Pat', subject = 'Lunch?'): Mail => ({ id, from, subject });
  eq('one', mailWords([m('1')]), 'New email from Pat. Lunch?'); eq('two', mailWords([m('1'), m('2', 'Sam', 'Re: Fwd: Invoice')]), 'New email from Pat. Lunch? And from Sam. Invoice.'); eq('many', mailWords(['A', 'B', 'C', 'D', 'E', 'A'].map((f, i) => m(`${i}`, f))), '6 new emails, from A, B, C, D and others.'); eq('none', mailWords([]), null);
  ok('a code is not read out', !/482913|G-48/.test(mailWords([m('1', 'Bank', 'Your verification code is 482913'), m('2', 'G', 'G-482913 is your code')])!)); ok('an ordinary number is', mailWords([m('1', 'Shop', 'Order 48291 shipped')])!.includes('48291')); eq('the inbox, less the noisy tabs', query(5000), 'in:inbox is:unread -category:promotions -category:social -category:forums after:5');
  const mk = (hour: number, kept: string | null = null) => {
    let t = new Date(2027, 0, 4, hour).getTime(), free = true, bad = false, mail: Mail[] = [], jobs: { f: () => void; at: number }[] = []; const asked: string[] = [], said: string[] = [], box = new Map(kept ? [['baxtor_inbox_at_v1', kept]] : []);
    const stop = watchInbox({ ask: async q => { asked.push(q); if (bad) throw new Error('x'); return mail; }, say: x => { said.push(x); }, free: () => free, clock: () => t, box: { getItem: k => box.get(k) ?? null, setItem: (k, v) => { box.set(k, v); } }, wait: (f, ms) => { const j = { f, at: t + ms }; jobs.push(j); return () => { jobs = jobs.filter(x => x !== j); }; } });
    return { asked, said, stop, set: (o: { mail?: Mail[]; free?: boolean; bad?: boolean }) => { mail = o.mail ?? mail; free = o.free ?? free; bad = o.bad ?? bad; }, run: async (ms: number) => { const end = t + ms; for (;;) { const j = jobs.sort((a, b) => a.at - b.at)[0]; if (!j || j.at > end) break; jobs = jobs.filter(x => x !== j); t = j.at; j.f(); await wait(0); } t = end; } };
  };
  const a = mk(10); await a.run(6000); eq('looks soon after opening', a.asked.length, 1); a.set({ mail: [m('1')] }); await a.run(INBOX.every); eq('says a new one', a.said.join(), 'New email from Pat. Lunch?'); await a.run(INBOX.every * 3); eq('once', a.said.length, 1);
  a.set({ mail: [m('1'), m('2', 'Sam')], free: false }); await a.run(INBOX.every); eq('never over a conversation', a.said.length, 1); a.set({ free: true }); await a.run(3000); ok('but after it', a.said.length === 2 && a.said[1].includes('Sam') && !a.said[1].includes('Pat'));
  const n = a.asked.length; a.set({ bad: true }); await a.run(INBOX.every); eq('one error: looks again as usual', a.asked.length, n + 1); await a.run(INBOX.every); await a.run(INBOX.every * 5); eq('rests after two', a.asked.length, n + 2); a.stop(); await a.run(INBOX.rest * 2); eq('stops', a.asked.length, n + 2);
  const b = mk(23); await b.run(3600_000); eq('nothing at night', b.asked.length, 0); b.stop();
}

// ---- reminders said when due ----
{
  const T = new Date(2027, 0, 4, 15).getTime(), r = (what: string, due: number | null): Row => ({ what, due });
  eq('one', dueWords([r('Call the bank.', T)]), 'Reminder: Call the bank.'); eq('two', dueWords([r('A', T), r('B', T)]), 'Reminders: A. And B.');
  eq('only what just came due', dueNow([r('old', T - 60_000), r('now', T), r('later', T + 1), r('none', null)], T - 30_000, T).map(x => x.what).join(), 'now');
  const M = new Date(2027, 0, 4).getTime(); eq('a date with no time stays silent', dueNow([r('x', M)], M - 1, M + 1000).length, 0); eq('bad rows are dropped', readRows([null, { what: 3 }, { what: ' a  b ', due: 'x' }]).map(x => `${x.what}${x.due}`).join(), 'a bnull'); eq('not a list', readRows(null).length, 0);
  ok('forty overdue is crowded', crowded(Array.from({ length: 40 }, () => r('x', T - 1)), T) && !crowded([r('x', T - 1)], T));
  const mk = (kept?: number, start = T - 60_000) => {
    let t = start, free = true, bad = false, rows: Row[] = [r('Call', T)], jobs: { f: () => void; at: number }[] = [], asks = 0; const said: string[] = [], box = new Map(kept ? [['baxtor_due_at_v1', `${kept}`]] : []);
    const stop = watchDue({ ask: async () => { asks++; if (bad) throw new Error('x'); return rows; }, say: x => { said.push(x); }, warn: () => undefined, free: () => free, clock: () => t, box: { getItem: k => box.get(k) ?? null, setItem: (k, v) => { box.set(k, v); } }, wait: (f, ms) => { const j = { f, at: t + ms }; jobs.push(j); return () => { jobs = jobs.filter(x => x !== j); }; } });
    return { said, stop, asks: () => asks, set: (o: { rows?: Row[]; free?: boolean; bad?: boolean; t?: number }) => { rows = o.rows ?? rows; free = o.free ?? free; bad = o.bad ?? bad; t = o.t ?? t; }, run: async (ms: number) => { const end = t + ms; for (;;) { const j = jobs.sort((a, b) => a.at - b.at)[0]; if (!j || j.at > end) break; jobs = jobs.filter(x => x !== j); t = Math.max(t, j.at); j.f(); await wait(0); } t = end; } };
  };
  const a = mk(); await a.run(50_000); eq('not early', a.said.length, 0); await a.run(DUE.every + 10_000); eq('said within half a minute', a.said.join(), 'Reminder: Call.'); await a.run(300_000); eq('once', a.said.length, 1); a.stop(); const n = a.asks(); await a.run(300_000); eq('stops', a.asks(), n);
  const b = mk(); b.set({ free: false }); await b.run(120_000); eq('not over a conversation', b.said.length, 0); b.set({ free: true }); await b.run(DUE.hold); eq('but after it', b.said.length, 1); b.stop();
  const c = mk(); c.set({ rows: [] }); await c.run(120_000); eq('ticked off first: silent', c.said.length, 0); c.stop();
  const d = mk(T - 120_000); d.set({ t: T + 3600_000 }); await d.run(10_000); eq('an hour late after sleep: silent', d.said.length, 0); d.stop();
  const e = mk(T - 120_000); e.set({ t: T + 120_000 }); await e.run(10_000); eq('two minutes late after sleep: said', e.said.length, 1); e.stop();
  const f = mk(T + 1, T + 60_000); await f.run(60_000); eq('a page reload does not say it again', f.said.length, 0); f.stop();
  const g = mk(); g.set({ bad: true }); await g.run(250_000); eq('no access: rests', g.asks(), 1); g.set({ bad: false }); await g.run(100_000); eq('then says what it missed', g.said.length, 1); g.stop();
}

// ---- research ----
{
  { const many = [{ id: 'x', s: 'AMD', price: 1, dir: 'above' }, { id: 'y', s: 'MU', price: 2, dir: 'above' }]; let t = 50, heard = ''; const gone: string[][] = [], D = { ...deps, turn: () => t, heard: () => heard, alerts: async (a: { what: string; ids?: string[] }) => { if (a.what === 'remove') gone.push(a.ids!); return { alerts: many }; } } as VoiceDeps, go = async () => JSON.stringify(await runSkill('remove_all_alerts', {}, D));
    ok('all alerts: asks first', /"waitingForYes":2/.test(await go()) && !gone.length); ok('not in the same breath', /waitingForYes/.test(await go()) && !gone.length); t = 51; heard = 'no, wait'; ok('a no keeps them', /did not say yes/.test(await go()) && !gone.length); await go(); t = 52; heard = 'yes'; ok('a yes removes them', /"removed":2/.test(await go()) && gone.join() === 'x,y'); t = 60; await go(); t = 70; ok('a late yes asks again', /waitingForYes/.test(await go()) && gone.length === 1); t = 90; await go(); }
  { const was = cleared; await runSkill('clear_alerts', {}, deps); eq('messages cleared', cleared, was + 1); }
  const wiki = { query: { pages: { 7: { index: 2, title: 'B', extract: 'Bee', fullurl: 'https://en.wikipedia.org/wiki/B' }, 9: { index: 1, title: 'A', extract: ' Ay \n x', fullurl: 'https://en.wikipedia.org/wiki/A' }, 3: { title: 'C', extract: '', fullurl: 'https://en.wikipedia.org/wiki/C' }, 4: { title: 'D', extract: 'd', fullurl: 'https://evil.test/' } } } };
  eq('Wikipedia, best first', readWiki(wiki).map(w => `${w.title}:${w.text}`).join(), 'A:Ay x,B:Bee'); eq('nothing found', readWiki({ batchcomplete: '' }).length, 0); ok('its address is allowed, others are not', allowed(wikiUrl('heat pumps & "cost"')) && !allowed('https://en.wikipedia.org/w/index.php?title=A') && !allowed(wikiUrl('a') + '&x=1'));
  { let src: string[] = []; const r = JSON.stringify(await runSkill('look_up', { topic: 'a' }, { ...deps, get: async () => wiki, sources: w => { src = w.map(x => x.url); } })); ok('a look-up brings its pages', r.includes('Bee') && src.length === 2); }
  { const A = 'a1'.repeat(16), B = 'b2'.repeat(16); eq('which Spotify value is off', [keyFault('x', B), keyFault(A, `${B}x`), keyFault(A, A), keyFault(A, B)].join(), 'bad-id,bad-secret,same,bad-key'); }
  { const dev = (name: string, type = 'Speaker', x = {}) => ({ id: `id-${name}`, name, type, is_active: false, is_restricted: false, ...x }), L = readDevices({ devices: [dev('Patio'), dev('Patio Group'), dev('Living Room', 'CastAudio'), dev('Living Room TV', 'TV'), dev("Pat’s iPhone", 'Smartphone'), dev('Old', 'Speaker', { is_restricted: true }), dev('None', 'Speaker', { id: null }), null] });
    const pick = (t: string) => { const p = pickSpeaker(L, t); return p.one ? p.one.name : `${p.why}:${p.names.length}`; };
    eq('speakers Spotify can play on', L.map(x => x.name).join(), 'Patio,Patio Group,Living Room,Living Room TV,Pat’s iPhone');
    eq('the speaker they mean', ['patio', 'the patio group', 'Patio speakers', 'living room', 'the living room TV', 'my phone', 'room', 'kitchen', 'the speakers'].map(pick).join(), 'Patio,Patio Group,Patio,Living Room,Living Room TV,Pat’s iPhone,which:2,no-speaker:5,no-speaker:5'); }
  { const asked: unknown[] = [], toMac: object[] = [], mk = (r: object, mac = true) => ({ ...deps, speaker: async (a: unknown) => { asked.push(a); return r; }, mac: mac ? async (a: object) => { toMac.push(a); return []; } : undefined } as VoiceDeps), go = async (n: string, a: object, D: VoiceDeps) => JSON.stringify(await runSkill(n, a as never, D));
    ok('plays on the group named', /"on":"Patio Group"/.test(await go('play_music', { query: 'jazz', speaker: 'patio group' }, mk({ on: 'Patio Group' }))) && /"on":"patio group"/.test(JSON.stringify(asked)) && !toMac.length);
    ok('a speaker it cannot find is not swapped for the Mac', /Offer/.test(await go('play_music', { query: 'jazz', speaker: 'attic' }, mk({ error: 'no-speaker', names: ['Patio'] }))) && !toMac.length);
    ok('not connected: says so for a speaker', /connect Spotify once/.test(await go('music_control', { action: 'move', speaker: 'patio' }, mk({ error: 'not-connected' }))) && !toMac.length); ok('moving needs a speaker', /which speaker/i.test(await go('music_control', { action: 'move' }, mk({}))));
    await go('music_control', { action: 'pause' }, mk({ error: 'not-connected' })); eq('with no speaker named, the Mac still works', JSON.stringify(toMac), '[{"what":"spotify","move":"pause"}]'); ok('and on a phone it says what is needed', /connect Spotify once/.test(await go('music_control', { action: 'pause' }, mk({ error: 'not-connected' }, false)))); ok('a refused volume is not sent elsewhere', /refuse volume/.test(await go('music_control', { action: 'volume', volume: '20' }, mk({ error: 'cant' }))) && toMac.length === 1); }
  { const u = (name: string, model = 'HS220(US)', x = {}) => ({ id: `i${name}`, name, model, on: false, level: 50, dims: !/^(EP|HS21|KP3)/.test(model), outlet: model.startsWith('KP3'), ...x });
    const H = readUnits([u('Guest Room'), u('Guest Hall'), u('Floor Lamp 1'), u('Floor Lamp 2', 'KL110'), u('Porch1'), u('Porch 2'), u('Garden', 'KP405'), u('Garden Gate'), u('Studio Over'), u('Studio Lamp', 'KL110'), u('Party Lights', 'EP10'), u('Heater', 'EP10'), u('Poster 1'), u('Poster 2', 'HS220', { on: true }), u('Amp 1', 'KP303'), u('Pantry', 'HS210'), u('Nook', 'KL110', { on: true }), null, { id: 1 }]);
    const say = (t: string) => { const m = meant(H, t); return 'units' in m ? m.units.map(x => x.name).join('+') : 'which' in m ? `which ${m.which.length}` : 'none'; };
    eq('which ones they mean', ['the guest room light', 'lamp one', 'the lamps', 'lamp', 'porch 1', 'garden', 'garden lights', 'the Studio lights', 'party lights', 'all the posters', 'poster', 'pantry and the nook', 'nook, garage', 'guest'].map(say).join(' | '),
      'Guest Room | Floor Lamp 1 | Floor Lamp 1+Floor Lamp 2+Studio Lamp | which 3 | Porch1 | Garden | Garden+Garden Gate | Studio Over+Studio Lamp | Party Lights | Poster 1+Poster 2 | which 2 | Pantry+Nook | none | which 2');
    const L = meant(H, 'all the lights'), E = meant(H, 'everything'); ok('all lights leaves the strip and the heater alone', 'units' in L && L.units.length === 15 && !L.units.some(x => /Amp|Heater/.test(x.name))); ok('everything is everything', 'units' in E && E.units.length === H.length);
    const sent: { ids?: string[]; level?: number; on?: boolean }[] = [], ask = async (a: object) => { const b = a as { act: string; ids: string[] }; if (b.act === 'list') return H; sent.push(b); return { done: b.ids.filter(i => i !== 'iFloor Lamp 2') }; };
    await homeSet(ask, 'all the lights', 'dim', 30, 0); eq('dimming a group leaves the dark ones dark', JSON.stringify([sent[0].ids, sent[0].level, sent[0].on]), '[["iPoster 2","iNook"],30,true]'); ok('a switch that cannot dim says so', /only be switched/.test(JSON.stringify(await homeSet(ask, 'pantry', 'dim', 30, 0))));
    const r = JSON.stringify(await homeSet(ask, 'lamps', 'off', null, 1)); ok('one that does not answer is named', /"count":2/.test(r) && /"didNotAnswer":\["Floor Lamp 2"\]/.test(r)); ok('no ids reach the AI', !/"i[A-Z]/.test(r)); ok('a bad brightness is asked about', /how bright/.test(JSON.stringify(await runSkill('home_control', { devices: 'nook', action: 'dim' }, { ...deps, mac: ask as never })))); }
  { const u = (name: string) => ({ id: `i${name}`, name, model: 'KL110', on: false, level: 50, dims: true, outlet: false }), H = readUnits(['Nook', 'Pantry', 'Garden', 'Poster 1', 'Poster 2'].map(u)), sent: string[][] = [], ask = async (a: object) => { const b = a as { act: string; ids: string[] }; if (b.act === 'list') return H; sent.push(b.ids); return { done: b.ids }; };
    const g = async (n: string, h: 'set' | 'add' | 'remove' | 'delete', t: string | null = null) => JSON.stringify(await homeGroup(ask, n, h, t, 0)), on = async (t: string) => { await homeSet(ask, t, 'on', null, 0); return sent.at(-1)!.join(); };
    ok('a group needs real devices', /No Kasa device/.test(await g('Downstairs', 'set', 'nook, attic')) && !groupNames(H).length); ok('made by voice', /"devices":\["Nook","Pantry"\]/.test(await g('Downstairs', 'set', 'nook, pantry')));
    eq('switched by its name', [await on('downstairs'), await on('the downstairs lights'), await on('downstairs group and the garden')].join(' | '), 'iNook,iPantry | iNook,iPantry | iNook,iPantry,iGarden');
    await g('downstairs', 'add', 'all the posters'); await g('Downstairs', 'remove', 'pantry'); eq('changed', await on('downstairs'), 'iNook,iPoster 1,iPoster 2'); ok('never emptied by accident', /empty/.test(await g('downstairs', 'remove', 'downstairs'))); ok('names that mean all are refused', /another name/.test(await g('Lights', 'set', 'nook')) && /another name/.test(await g('everything', 'set', 'nook')));
    ok('deleted', /deleted/.test(await g('downstairs', 'delete')) && !groupNames(H).length); ok('an unknown one says so', /no group/.test(await g('upstairs', 'add', 'nook'))); }
  const M = { tracks: { items: [null, { name: 'So What', uri: 'spotify:track:4vLYewWIvqHfKtJDk8c8tq', artists: [{ name: 'Miles Davis' }] }, { name: 'x', uri: 'javascript:1' }] } }; eq('songs found', JSON.stringify(readMusic(M, 'track')), '[{"uri":"spotify:track:4vLYewWIvqHfKtJDk8c8tq"}]'); eq('none', readMusic({}, 'playlist').length, 0);
  { const sent: object[] = [], D = { ...deps, mac: async (a: object) => { sent.push(a); return { state: 'playing', track: 'So What', artist: 'Miles Davis', volume: 40 }; } } as VoiceDeps, go = async (n: string, a: object) => JSON.stringify(await runSkill(n, a as never, D)); const back = await go('play_music', { query: 'so what' }) + await go('music_control', { action: 'volume', volume: '40%' }); ok('no Spotify names reach the AI', !/So What|Miles|spotify:/.test(back)); eq('why Spotify said no', [refusal(403, null, null), refusal(429, { error: { reason: 'QUOTA_EXCEEDED' } }, '5'), refusal(429, {}, '5'), refusal(401, null, null), refusal(500, null, null)].map(x => `${x.why}${x.wait}`).join(), 'premium0,quota3600000,limit5000,refused0,down0'); ok('a bad volume is asked about', /how loud/.test(await go('music_control', { action: 'volume' }))); ok('only known moves', /not something/.test(await go('music_control', { action: 'quit' }))); eq('what the Mac is told', JSON.stringify(sent), '[{"what":"spotify","move":"play","uri":"spotify:track:4vLYewWIvqHfKtJDk8c8tq"},{"what":"spotify","move":"volume","level":40}]'); }
  eq('the clear message reaches TapeDeck', JSON.stringify(readTapeAsk('{"do":"clearAlerts","x":1}')), '{"do":"clearAlerts"}');
  const good = { spoken: 'Short.', points: ['one', ' ', 3, 'two'], sources: [{ title: 'A', url: 'https://a.com' }, { title: 'X', url: 'file:///etc/passwd' }] }, s = readStudy('Q', good, 5)!;
  ok('a result is checked', s.points.join() === 'one,two' && s.web.length === 1); eq('an empty one is refused', readStudy('Q', { spoken: 'x', points: [] }), null); eq('junk is refused', readStudy('Q', 'text'), null);
  const mk = (o: { check?: string; fail?: string; out?: unknown; free?: () => boolean } = {}) => { const box = new Map<string, string>(), said: string[] = [], done: Study[] = [], asked: string[] = []; let go = () => undefined as void; const held = new Promise<void>(r => { go = r; });
    return { said, done, asked, box, go: () => go(), s: studies({ mac: async a => { asked.push(a.what); if (a.what === 'claude') { if (o.check) throw new Error(o.check); return {}; } await held; if (o.fail) throw new Error(o.fail); return o.out ?? good; }, box: { getItem: k => box.get(k) ?? null, setItem: (k, v) => { box.set(k, v); } }, done: x => done.push(x), say: t => said.push(t), free: o.free ?? (() => true), wait: async () => undefined }) }; };
  { const got: unknown[] = [], D = { ...deps, study: { ...deps.study!, start: async (...x: unknown[]) => { got.push(...x); } } } as VoiceDeps; await runSkill('deep_dive', { symbol: 'mu', focus: 'memory prices' }, D); ok('a deep dive carries TapeDeck\'s data and no account', /MU, above all: memory prices/.test(String(got[0])) && /"ticker":"MU"/.test(String(got[2])) && !/SECRET|email|position/i.test(String(got[2]))); ok('no Claude, no deep dive', /Baxtor app/.test(JSON.stringify(await runSkill('deep_dive', { symbol: 'MU' }, { ...deps, study: undefined })))); }
  const a = mk(); await a.s.start('heat pumps'); ok('it answers at once and works on', a.s.doing() === 'heat pumps' && !a.done.length); ok('one at a time', await a.s.start('x').then(() => false, e => /One at a time/.test(e.message))); a.go(); await wait(5);
  ok('then draws it, says it and keeps it', a.done.length === 1 && a.said.join() === 'Short.' && a.s.doing() === null && a.s.last()?.question === 'heat pumps');
  const b = mk({ check: 'not installed' }); ok('no Claude: says so at once', await b.s.start('x').then(() => false, e => e.message === 'not installed') && b.s.doing() === null && b.asked.join() === 'claude');
  const c = mk({ fail: 'limit' }); await c.s.start('x'); c.go(); await wait(5); ok('a failure is said, and the next can start', /did not finish. limit\.$/.test(c.said[0]) && c.s.doing() === null && !c.done.length);
  let n = 0; const d = mk({ free: () => ++n > 3 }); await d.s.start('x'); d.go(); await wait(5); ok('not over a conversation', d.said.length === 1 && n === 4); eq('nothing kept yet', lastStudy({ getItem: () => 'junk', setItem: () => undefined }), null);
  ok('the voice line never carries search: the free key is refused with it', !/googleSearch/i.test(JSON.stringify([voiceSetup(), readSetup(pickOf(null))])));
}

// ---- nothing said twice ----
{
  const r = rig(), last = () => JSON.stringify(r.sent.filter(m => 'toolResponse' in m).at(-1)); r.v.ask('delete them'); await wait(40);
  r.say({ toolCall: { functionCalls: [{ id: '1', name: 'get_prices', args: { symbols: 'NVDA' } }] } }); await wait(20); ok('nothing said yet, nothing to add', !last().includes('alreadySaidAloud'));
  r.say({ serverContent: { ...audio, outputTranscription: { text: 'Shall I?' } } }); r.say({ toolCall: { functionCalls: [{ id: '2', name: 'get_prices', args: { symbols: 'NVDA' } }] } }); await wait(20); ok('a later look-up knows what was said', last().includes('"alreadySaidAloud":"Shall I?"')); r.v.end();
  const home = (t: string): VoiceDeps => ({ ...deps, memory: { ...memory, get: () => ({ notes: t ? [{ id: '1', text: t, at: 1 }] : [], talk: [], routines: [] }) } as never }), ask = async (t: string) => JSON.stringify(await runSkill('weather', {}, home(t)));
  ok('the saved city is found', (await ask('My home city is Springfield.')).includes('Springfield')); ok('other notes stay out', !(await ask('I like five minute charts')).includes('minute charts')); ok('none saved, he asks', /which city/.test(await ask('')));
}

// ---- hands-free ----
const LOUD = { data: 'L', level: 0.1 }, SOFT = { data: 'S', level: 0.001 };
const many = (r: ReturnType<typeof rig>, p: { data: string; level: number }, n: number) => { for (let i = 0; i < n; i++) r.v.feed(p); };
{
  const r = rig();
  many(r, LOUD, 50); await wait(20); eq('sound before the name goes nowhere', r.sent.length + r.passes, 0);
  r.v.converse(['b1', 'b2']); many(r, LOUD, 5); await wait(40); many(r, SOFT, 11); ok('a short pause does not cut in', r.last().phase === 'listening');
  many(r, SOFT, 1); await wait(20); eq('1.2 seconds of quiet end the turn', r.last().phase, 'thinking');
  ok('the words said with the name are kept', JSON.stringify(r.sent).indexOf('b1') > 0); eq('one turn', r.kinds().split(',').filter(k => k === 'activityEnd').length, 1);
  const n = r.sent.length; many(r, SOFT, 30); r.say({ serverContent: audio }); await wait(10); many(r, LOUD, 2); many(r, SOFT, 30); eq('a quiet room or a knock sends nothing while it thinks', r.sent.length, n);
  r.say({ serverContent: { turnComplete: true } }); await wait(10); eq('then it waits for more', r.last().phase, 'open');
  many(r, SOFT, 40); eq('silence is not sent', r.sent.length, n);
  many(r, LOUD, 1); many(r, SOFT, 1); eq('a click is not speech', r.sent.length, n);
  many(r, LOUD, 4); ok('a follow-up needs no name', r.sent.length > n && r.last().phase === 'listening'); many(r, SOFT, 14); r.say({ serverContent: audio }); r.say({ serverContent: { turnComplete: true } }); await wait(20);
  eq('open again', r.last().phase, 'open'); const m = r.sent.length; many(r, SOFT, 290); eq('still open after 29', r.last().phase, 'open'); many(r, SOFT, 14); eq('thirty quiet seconds close it', r.last().phase, 'ready');
  many(r, LOUD, 50); eq('and nothing more is sent', r.sent.length, m);
  await wait(130); eq('then the line closes', r.last().phase, 'off'); r.v.end();
}
/* "I can't get through giving commands and keep getting cut off" (owner, 2 Jan 2027) */
{ const r = rig(), HUSHED = { data: 'h', level: 0.01 }; r.v.converse(['name']); many(r, SOFT, 17); await wait(40); eq('a pause after the name does not end it', r.last().phase, 'listening');
  many(r, LOUD, 5); many(r, SOFT, 11); eq('nor a pause in the middle', r.last().phase, 'listening'); many(r, LOUD, 5); many(r, HUSHED, 15); eq('nor words said softly', r.last().phase, 'listening'); many(r, SOFT, 13); await wait(10); eq('1.2 seconds of quiet does', r.last().phase, 'thinking'); r.v.end(); }
{ const r = rig(); r.v.converse(['name']); many(r, SOFT, 21); await wait(40); eq('only the name: answers after 2 seconds', r.last().phase, 'thinking'); r.v.end(); }
{ const r = rig(); r.v.converse([]); many(r, LOUD, 3); await wait(40); r.v.press(); r.talk('k'); const n = r.sent.length; many(r, LOUD, 20); eq('Space takes over from hands-free', r.sent.length, n); r.v.end(); }
{ const r = rig(); r.v.converse([]); many(r, LOUD, 400); await wait(40); eq('a radio that never stops is cut at 30 seconds', r.last().phase, 'thinking'); ok('and no more is sent', r.kinds().split(',').filter(k => k === 'audio').length <= 300); r.v.end(); }
{ WAIT.deaf = 30; const r = rig(); r.v.converse([]); await wait(60); ok('a held-back mic says so', /Click anywhere/.test(r.last().error ?? '')); }
{ const r = rig(); r.v.converse(['a']); many(r, SOFT, 21); await wait(40); (r.socks[0].onclose as never as (e: object) => void)({ code: 1011 }); const n = r.sent.length; many(r, LOUD, 20); eq('a failure ends hands-free', r.sent.length, n); eq('off', r.last().phase, 'off'); }
{ const g = speechGate(); for (let i = 0; i < 100; i++) g(0.01); ok('a humming room is not speech', !g(0.011)); ok('talking over it is', g(0.08)); }

{ const r = rig(); ok('a button question', r.v.ask('Run my closing recap routine.')); ok('one at a time', !r.v.ask('again')); await wait(40); eq('typed, not spoken', r.kinds(), 'setup,clientContent'); eq('thinking', r.last().phase, 'thinking');
  r.say({ serverContent: audio }); r.say({ serverContent: { turnComplete: true } }); await wait(20); eq('then a follow-up needs no button', r.last().phase, 'open'); many(r, LOUD, 4); eq('and is heard', r.last().phase, 'listening'); r.v.end(); }
{ const r = rig({ noKey: true }); r.v.ask('x'); await wait(30); ok('a button question says what is wrong', /GEMINI/.test(r.last().error ?? '')); }
{ const r = rig(); r.v.ask('x'); r.v.press(); r.talk('k'); await wait(60); eq('Space beats a button question', r.kinds().includes('clientContent'), false); r.v.end(); }
{ WAIT.echo = 500; const r = rig(); r.v.ask('x'); await wait(30); r.say({ serverContent: { turnComplete: true } }); await wait(10); const n = r.sent.length; many(r, LOUD, 5); eq('the tail of its own answer is not a question', r.sent.length, n); many(r, LOUD, 3); ok('speech after it is', r.sent.length > n); r.v.end(); WAIT.echo = 0; }
{ const r = rig(); r.v.converse([]); many(r, LOUD, 3); await wait(30); many(r, SOFT, 14); eq('not sharing: no picture', r.kinds().includes('video'), false); r.v.end();
  picture = 'JPG'; const q = rig(); q.v.converse([]); many(q, LOUD, 3); await wait(30); many(q, SOFT, 14); eq('sharing: one picture, with the question', q.kinds().split(',').slice(-2).join(), 'video,activityEnd'); eq('just one', q.kinds().split(',').filter(k => k === 'video').length, 1); q.v.end(); picture = null; }

// ---- the name ----
for (const t of ['Baxtor', 'hey Baxter how is the market', "Baxter's", 'okay backster']) ok(`hears "${t}"`, saidName(t));
for (const t of ['back to the store', 'dexter', 'factor', 'the tax story', 'backs the trade', 'jarvis', '']) ok(`ignores "${t}"`, !saidName(t));
{
  type Fake = { processLocally: boolean; onresult: ((e: object) => void) | null; onend: (() => void) | null; onerror: ((e: object) => void) | null; track: unknown };
  const made: Fake[] = [];
  class R { processLocally = false; onresult = null; onend = null; onerror = null; track: unknown = null; constructor() { made.push(this as never); } start(t: unknown) { this.track = t; if (!this.processLocally) throw new Error('online!'); } abort() { /* */ } static available = async () => 'available'; }
  (R.prototype as unknown as { processLocally: boolean }).processLocally = false;
  const K = R as unknown as RecClass; let names = 0, dead = '', heardLast = '';
  const w = wakeListener({ track: 'mac' as never, R: K, gap: 5, onName: () => names++, onHeard: t => { heardLast = t; }, onDead: x => { dead = x; } });
  const hear = (t: string) => made.at(-1)!.onresult?.({ resultIndex: 0, results: [[{ transcript: t }]] });
  w.listen(); ok('always on this computer', made[0].processLocally); eq('from the chosen mic', made[0].track, 'mac');
  hear('buy the dip'); eq('other talk does nothing', names, 0); eq('but shows what it heard', heardLast, 'buy the dip'); hear('okay baxter'); eq('the name wakes it once', names, 1);
  w.listen(); eq('it listens again after', made.length, 2); made[1].onend?.(); await wait(20); eq('and starts over when Chrome stops', made.length, 3);
  w.pause(); made[2].onend?.(); await wait(20); eq('not while paused', made.length, 3);
  w.listen(); for (let i = 0; i < 12; i++) { made.at(-1)!.onend?.(); await wait(8); } eq('gives up if it keeps stopping', dead, 'it keeps stopping'); w.stop();
  const pack = (install: () => Promise<boolean>, after: number) => { let n = 0; return Object.assign(class extends R {}, { install, available: async () => (++n > after ? 'available' : 'downloading') }) as unknown as RecClass; };
  eq('pack arrives though Chrome never answers', await getPack(pack(() => new Promise(() => undefined), 2), 500, 5), 'ready'); eq('refused', await getPack(pack(async () => false, 99), 500, 5), 'refused');
  eq('a click is needed', await getPack(pack(async () => { throw new Error('NotAllowed'); }, 99), 500, 5), 'refused'); eq('never arrives: says so', await getPack(pack(() => new Promise(() => undefined), 999), 60, 5), 'slow');
  eq('pack here', await packState(K), 'ready'); eq('no pack possible: off, never online', await packState(Object.assign(class extends R {}, { available: async () => 'unavailable' }) as unknown as RecClass), 'none');
}
const pad = readFileSync(new URL('../src/components/chart/padMic.ts', import.meta.url), 'utf8');
ok('the iPad link uses no outside server', !/iceServers|stun:|turn:|https?:\/\//.test(pad)); eq('looks less often as it waits', [0, 200_000, 2_000_000].map(lookEvery).join(), '3000,15000,15000');
ok('the iPad waits longer than the Mac\'s slowest look', 27 * 1500 > 2 * lookEvery(1e9));
ok('the online service is never asked for', !/processLocally\s*[:=]\s*false/.test(readFileSync(new URL('../src/lib/voice/wake.ts', import.meta.url), 'utf8')));

// ---- alerts aloud, sound ----
eq('a price alert', alertWords({ s: 'FCX', dir: 'above', price: 50.5 }), 'F C X is up to 50.5');
eq('a Desk alert', alertWords({ s: 'FCX', dir: 'above', price: 1, note: 'Broke out' }), 'F C X. Broke out');
const ev = { event: 'CPI', impact: 'High', dayKey: 'd', minutes: 510 };
eq('five minutes before', [504, 505, 509, 510].map(m => dueSoon([ev], 'd', m).length).join(), '0,1,1,0');
const mic = (deviceId: string, label: string, kind = 'audioinput') => ({ deviceId, label, kind: kind as MediaDeviceKind });
const mac = mic('m', 'MacBook Pro Microphone (Built-in)'), ph = mic('p', "Pat's iPhone Microphone"), pods = mic('a', 'AirPods Pro');
eq('the phone is swapped for the Mac', pickMic([mic('default', "Default - Pat's iPhone Microphone"), ph, pods, mac]), 'm');
eq('an iPad too', pickMic([mic('default', 'Default - iPad Microphone'), mac]), 'm');
eq('a headset stays', pickMic([mic('default', 'Default - AirPods Pro'), ph, pods, mac]), pods.deviceId);
const volt = mic('v', 'Volt 276 (2b5a:0023)'), fake = mic('x', 'Pro Tools Audio Bridge 16 (Virtual)'), def = mic('default', `Default - ${mac.label}`);
eq('the Mac by its own id, though another is listed first', pickMic([volt, mac, fake, def]), 'm'); eq("the owner's choice wins", pickMic([volt, mac, def], volt.label), 'v'); eq('a choice no longer there is skipped', pickMic([mac, def], volt.label), 'm');
eq('a made-up default is not used', pickMic([volt, mac, fake, mic('default', `Default - ${fake.label}`)]), 'm'); eq('made-up ones are not offered', realMics([volt, mac, fake, def]).length, 2);
{ let late = 0; eq('a hung mic is given up on', await inTime(new Promise<number>(r => setTimeout(() => r(1), 30)), () => late++, 10).catch(e => e.message), 'stuck'); await wait(40); eq('and closed if it comes late', late, 1); eq('a quick one passes', await inTime(Promise.resolve(7), () => undefined, 50), 7); }
ok('the name is never favoured (Chrome then repeats it)', !/\.phrases\s*=/.test(readFileSync(new URL('../src/lib/voice/wake.ts', import.meta.url), 'utf8')));
eq('only a phone: use it', pickMic([mic('default', 'Default - iPhone Microphone'), ph]), ph.deviceId);
eq('no names yet', pickMic([mic('', '')]), null);
const back = pcmToFloat(toB64(new Int16Array([0, 16384, -32768]).buffer)); near('sound survives the trip', back[1], 0.5); near('and the low end', back[2], -1);
// ---- price alerts by voice ----
{
  const run = async (n: string, a: Record<string, unknown>, d = deps) => (await runSkill(n, a, d)) as { error?: string; result: Record<string, unknown> };
  eq('the two skills above left the list as it was', alertList.map(x => x.id).join(), 'a1,a2,a3'); eq('muted by voice', spoke.join(), 'false');
  const r = await run('set_alert', { symbol: 'NVDA', price: '$1,40.5' }); eq('the price is read', r.result.alertPrice, 140.5); eq('the way comes from the price now', r.result.direction, 'up'); near('how far away', r.result.movesPctToReach as number, 4.2);
  eq('set once', (await run('set_alert', { symbol: 'NVDA', price: '140.5' })).result.note, 'That alert was already set'); eq('not twice', alertList.filter(x => x.price === 140.5).length, 1);
  ok('the wrong way is asked about', /already above 120/.test((await run('set_alert', { symbol: 'NVDA', price: '120.5', direction: 'up' })).error?.replace('120.5', '120') ?? ''));
  for (const price of ['', 'abc', '-5', '0']) ok(`no price: ${price}`, !!(await run('set_alert', { symbol: 'NVDA', price })).error);
  ok('no live price: not set', /not set/.test((await run('set_alert', { symbol: 'ZZZZ', price: '5' })).error ?? '')); eq('and nothing was', alertList.some(x => x.s === 'ZZZZ'), false);
  ok('two on one stock: asks', /Ask which/.test((await run('remove_alert', { symbol: 'AMD' })).error ?? '')); ok('a wrong price says what there is', /200 and 210/.test((await run('remove_alert', { symbol: 'AMD', price: '205' })).error ?? ''));
  await run('remove_alert', { symbol: 'AMD', all: true }); eq('all gone when asked', alertList.some(x => x.s === 'AMD'), false);
  const l = await run('my_alerts', {}); ok('the email on an alert stays here', !/pat@|email/.test(JSON.stringify(l))); ok('what was said aloud', /up to 140/.test(JSON.stringify(l)));
}
// ---- speaking first ----
{
  const t0 = 1e9, x = (id: string, kind: Said['kind'], at = t0, s = 'NVDA'): Said => ({ id, kind, s, text: id, at }), all = (...l: Said[]) => l.reduce(hear, quietHerald()), ids = (r: { say: Said[] }) => r.say.map(y => y.id).join();
  eq('the same thing once', all(x('a', 'price'), x('a', 'price')).queue.length, 1);
  const b = nextWords(all(x('p', 'price'), x('d', 'desk')), t0, true); eq('never over a conversation', ids(b), ''); eq('it waits', b.state.queue.length, 2);
  eq('after it, the price alert still', ids(nextWords(b.state, t0 + 100_000, false)), 'p'); eq('but not one 3 minutes old', ids(nextWords(b.state, t0 + 181_000, false)), '');
  const p = nextWords(all(x('p', 'price'), x('q', 'price'), x('d', 'desk')), t0, false); eq('price alerts first, all of them', ids(p), 'p,q'); ok('the rest comes after', p.again === 5000 && ids(nextWords(p.state, t0 + 5000, false)) === 'd');
  const d = nextWords(all(x('d', 'desk'), x('e', 'desk', t0 + 1)), t0, false); eq('one at a time', ids(d), 'd'); eq('45 seconds apart', ids(nextWords(d.state, t0 + 20_000, false)), ''); eq('then the next', ids(nextWords(d.state, t0 + HERALD.gap, false)), 'e');
  const n = nextWords(all(x('n', 'news')), t0, false).state; eq('one stock, one story in 10 minutes', ids(nextWords(hear(n, x('m', 'news', t0 + 60_000)), t0 + 60_000, false)), ''); eq('another stock is fine', ids(nextWords(hear(n, x('m', 'news', t0 + 60_000, 'AMD')), t0 + 60_000, false)), 'm');
  let h: HeraldState = quietHerald(), said = 0; for (let i = 0; i < 29; i++) { const r = nextWords(hear(h, x(`k${i}`, 'desk', t0 + i * 60_000, `S${i}`)), t0 + i * 60_000, false); h = r.state; said += r.say.length; } eq('at most 8 in half an hour', said, 8);
  eq('a price alert passes that limit', ids(nextWords(hear(h, x('z', 'price', t0 + 29 * 60_000)), t0 + 29 * 60_000, false)), 'z');
  const c = (side: string, at: number, o = {}) => ({ verdict: { side }, today: true, stale: false, list: [{ at }], ...o }) as never; let f: FlipState = { side: null, next: null };
  const step = (v: never) => { const r = flip(f, v); f = r.state; return r.to; };
  eq('the first side is not news', step(c('buyers', 1)), null); eq('one read is not enough', step(c('sellers', 2)), null); eq('the same read again is not a second', step(c('sellers', 2)), null); eq('two are', step(c('sellers', 3)), 'sellers');
  eq('even changes nothing', [step(c('even', 4)), step(c('sellers', 5))].join(), ','); step(c('buyers', 6)); step(c('sellers', 7)); eq('a flicker back is not a flip', step(c('buyers', 8)), null); eq('old data says nothing', step(c('buyers', 9, { stale: true })), null);
  const v = (name: string, lang: string, localService = true) => ({ name, lang, localService }); eq('a British voice', nearestVoice([v('Samantha', 'en-US'), v('Kate', 'en-GB'), v('Daniel', 'en_GB'), v('Google UK', 'en-GB', false)], 'en-GB')?.name, 'Daniel'); eq('never an online one', nearestVoice([v('Google UK', 'en-GB', false)], 'en-GB'), null);
}
// ---- his calls, kept and scored ----
{
  const day = { call: 'Mixed', plan: { long: true, entry: 10, stop: 9, target: 12 }, r: { target: 40, stop: 50 } }, sw = { call: 'Worth a look', until: '2027-01-15', plan: { entry: 10, stop: 9, target: 13, odds: { target: 30, stop: 40 } } }, p = { s: 'NVDA', live: true, log: { on: '2027-01-04', bar: 10, end: 78 }, day, swing: sw } as unknown as PlanResult;
  const r = callRec(p, { lean: 'pass' }, { lean: 'long' }, 5)!; eq('what he said is kept, not what the plan said', `${r.day!.c}|${r.swing!.c}`, 'Pass|Worth a look'); eq('no price to score, no record', callRec({ ...p, log: undefined } as PlanResult, { lean: 'pass' }, { lean: 'pass' }, 5), null);
  eq('market shut: the swing only', Object.keys(callRec({ ...p, live: false } as PlanResult, { lean: 'pass' }, { lean: 'long' }, 5)!).includes('day'), false);
  const days = ['2027-01-04', '2027-01-05'], back = readCall(JSON.parse(JSON.stringify({ ...r, account: 'x' })), 9, days)!; eq('the server keeps the same', JSON.stringify({ ...back, at: 5 }), JSON.stringify(r)); eq('with its own clock', back.at, 9);
  for (const [why, bad] of Object.entries({ 'another day': { ...r, day: { ...r.day, on: '2026-12-01' } }, 'a stop on the wrong side': { ...r, day: { ...r.day, st: 11 } }, 'a ticker': { ...r, s: '<b>' }, 'nothing': { s: 'NVDA', live: true, bar: 1, end: 78 }, 'a long wait': { ...r, swing: { ...r.swing, until: '2028-01-01' } } })) eq(`refused: ${why}`, readCall(bad, 9, days), null);
  const many = (c: 'Pass' | 'Worth a look', n: number, pc: number) => Array.from({ length: n }, () => ({ ...r, swing: undefined, day: { ...r.day!, c, x: pc > 0 ? 'target' : 'stop', p: pc } }) as PlatRec), words = (l: PlatRec[]) => scoreWords({ day: tally(l, 'day'), swing: tally([], 'swing'), recent: l.slice(0, 2), left: 0 });
  ok('too few is said, not summed up', /Too few to judge: 5 finished/.test(words(many('Worth a look', 5, 9)).dayTrades.verdict)); ok('enough', /beat the passes by 3%/.test(words([...many('Worth a look', 30, 2), ...many('Pass', 30, -1)]).dayTrades.verdict)); ok('worse is said too', /no better/.test(words([...many('Worth a look', 30, -2), ...many('Pass', 30, 1)]).dayTrades.verdict));
  logged.length = 0; await runSkill('trade_take', { symbol: 'NVDA' }, { ...deps, plan: async () => ({ ...p, name: 'N', price: 10, chg: 1, day: { ...day, pros: [], cons: [] }, swing: { ...sw, pros: [], cons: [] } }) as never }); eq('each take is logged', logged.length, 1);
  ok('a failed save does not stop the answer', !(await runSkill('trade_take', { symbol: 'NVDA' }, { ...deps, calls: { ...deps.calls, add: async () => { throw new Error('x'); } }, plan: async () => ({ ...p, name: 'N', price: 10, chg: 1, day: { ...day, pros: [], cons: [] }, swing: null, swingWhy: '' }) as never })).error);
}
{ // the Recommendations list
  const l = (c: 'Pass' | 'Worth a look', o = {}) => ({ c, long: true, e: 10, st: 9, tg: 12, on: '2027-01-04', until: '2027-01-04', pT: 1, pS: 1, ...o }), rec = (s: string, at: number, o: object) => ({ s, at, live: true, bar: 1, end: 78, ...o }) as PlatRec;
  eq('long and short only, newest first', callList([rec('OLD', 1, { day: l('Worth a look') }), rec('NEW', 2, { day: l('Pass'), swing: l('Worth a look', { no: 'x' }) }), rec('NO', 3, { day: l('Pass') })]).map(c => c.s + c.kind).join(), 'NEWswing,OLDday');
  const g = (t: string, gap: number, why: string | null) => ({ t, gap, why }), n = namesToCheck({ day: [{ t: 'AMD' }], swing: [{ t: 'MU' }, { t: 'AMD' }], gappers: { up: [g('X', 50, null), g('Y', 9, 'news')], down: [g('Z', -12, 'news')] } } as never, ['NVDA', 'A', 'B', 'C', 'D', 'E', 'F']);
  eq('who is checked', n.join(), 'AMD,MU,Z,Y,NVDA,A,B,C'); eq('nothing to check', namesToCheck(null).length, 0);
  const f = await findCalls(['BAD', 'OK'], { plan: async s => (s === 'BAD' ? 'no plan' : ({ s, live: false, log: { on: '2027-01-04', bar: 0, end: 78 }, day: null, dayWhy: '', swing: null, swingWhy: '' }) as never), bars: async () => null, add: async () => undefined }); eq('a failed name is said, the rest go on', `${f.failed} ${f.checked}`, 'BAD 2');
}
{ // the weather
  const w = (await runSkill('weather', { place: 'Portland, ME' }, deps)).result as { place: string; nextHours: { time: string }[]; days: { sky: string }[] }; eq('the state counts', w.place, 'Portland, Maine, United States'); eq('only hours still to come', w.nextHours.map(h => h.time).join(), '16:00'); eq('each day', w.days.map(d => d.sky).join(), 'overcast,heavy snow');
  ok('no such place', /No place/.test(String((await runSkill('weather', { place: 'Portland, ZZ' }, deps)).error))); ok('nowhere else off the site', !allowed('https://example.com/?a=1') && !allowed('https://api.open-meteo.com.evil.com/v1/forecast?latitude=1&longitude=1&a=b'));
}
{ // Baxtor reads the squawk
  eq('a major line, whole words', sayLine('fed chair says rate cut is on the table'), 'Fed chair says rate cut is on the table'); eq('chatter is not said', sayLine('good morning everyone and welcome back'), null); eq('a scrap is not said', sayLine('fed rate cut'), null); ok('never long', sayLine(`fed ${'word '.repeat(90)}`)!.length <= 220);
  const t = 1e9, q = (id: string, at: number): Said => ({ id, kind: 'squawk', s: '', text: id, at }), r = nextWords([q('a', t), q('b', t)].reduce(hear, quietHerald()), t, false); eq('squawk one at a time', r.say.map(x => x.id).join(), 'a'); eq('asks again in 15 s', r.again, HERALD.squawkGap); eq('then the next', nextWords(r.state, t + 15_000, false).say.map(x => x.id).join(), 'b');
  let h: HeraldState = quietHerald(); for (let i = 0; i < 20; i++) h = nextWords(hear(h, q(`s${i}`, t + i * 20_000)), t + i * 20_000, false).state; eq('a busy squawk leaves room for the Desk', nextWords(hear(h, { id: 'd', kind: 'desk', s: 'AMD', text: 'd', at: t + 400_000 }), t + 400_000, false).say.map(x => x.id).join(), 'd');
}
eq('the quiet messages', ['{"do":"alerts","x":1}', '{"do":"aloud","on":true}', '{"do":"busy"}'].map(m => JSON.stringify(readTapeAsk(m))).join(), '{"do":"alerts"},{"do":"aloud","on":true},{"do":"busy","on":false}'); eq('what was said aloud', JSON.stringify(readTapeSays('{"t":"told","text":"hi","x":1}')), '{"t":"told","text":"hi"}');
// ---- the analyst ----
{
  const run = async (n: string, a: object = {}) => (await runSkill(n, a as never, deps)) as { result?: Record<string, never>; error?: string }, txt = async (n: string, a: object = {}) => JSON.stringify(await run(n, a));
  const t = await txt('news_tab'); ok('the News tab: scan and wire stories', /chip supply deal/.test(t) && /Exxon raises/.test(t)); ok('no law-firm notices', !/class action/.test(t)); ok('upgrades', /AMD upgraded/.test(t)); ok('a feed that failed is named', /"missing":\["crypto"\]/.test(t)); ok('favourites are marked', /"yours":true/.test(t)); ok('nothing private', !/4321|98765|ACCT-777/.test(t));
  const x = await txt('news_tab', { part: 'feed', about: 'Exxon' }); ok('by word', /Exxon raises/.test(x) && !/chip supply/.test(x)); ok('one part only', !/"analysts"|"social"/.test(x));
  const n = (await run('company_numbers', { symbol: 'NVDA' })).result as unknown as { quartersNewestFirst: { revenueGrowthPct: number | null; beatEps: boolean }[]; nextEarnings: { date: string }; grossMarginPct: number }; eq('sales growth on the year', n.quartersNewestFirst[0].revenueGrowthPct, 100); eq('no year before, no growth', n.quartersNewestFirst[1].revenueGrowthPct, null); eq('a miss is a miss', n.quartersNewestFirst[1].beatEps, false); eq('next report', n.nextEarnings.date, '2027-02-24'); eq('margin', n.grossMarginPct, 74.9); ok('a fund says so', /Funds and ETFs/.test(await txt('company_numbers', { symbol: 'SPY' })));
  const i = await txt('stock_info', { symbol: 'NVDA' }); ok('the panel: CTT Read, float, short', /"cttRead":\{"grade"/.test(i) && /"shortPctOfFloat":5/.test(i)); const h = await txt('market_health'); ok('index averages and chop', /"index":"QQQ","day":\{"10":"below"\},"week":\{"200":"above"\}/.test(h) && /"word":"MIXED"/.test(h)); ok('still nothing private', !/4321|98765|ACCT-777/.test(i + h));
  ok('gappers', /"ticker":"DELL","gapPct":9.1/.test(await txt('gappers')));
  const s = await txt('analyze_stock', { symbol: 'NVDA' }); for (const k of ['trade_take', 'stock_info', 'company_numbers', 'stock_news', 'index_prices', 'squawk', 'onYourFavorites']) ok(`work-up has ${k}`, s.includes(`"${k}"`)); ok('fits', s.length < MAX_ROUTINE && !/Too much/.test(s)); const m = await txt('analyze_market'); for (const k of ['market_health', 'sectors', 'top_catalysts', 'news_tab', 'squawkMajor']) ok(`market has ${k}`, m.includes(`"${k}"`)); ok('market fits and is clean', !/Too much|4321|98765|ACCT-777/.test(m + s));
  ok('added', /"added":"NVDA"/.test(await txt('add_favorite', { symbol: 'NVDA' })) === false); await run('remove_favorite', { symbol: 'NVDA' }); eq('taken off', favList.join(), 'AMD'); ok('put on', /"added":"NVDA"/.test(await txt('add_favorite', { symbol: 'NVDA' }))); eq('others kept', favList.join(), 'AMD,NVDA'); ok('not there', /not on Favorites/.test(await txt('remove_favorite', { symbol: 'TSLA' }))); eq('the link', JSON.stringify(readTapeAsk('{"do":"favorites","x":1}')), '{"do":"favorites"}');
  for (const p of ['/api/news', '/api/news/pool', '/api/admin/chart/float?s=NVDA', '/api/admin/chart/fundamentals?s=NVDA']) ok(`may read ${p}`, allowed(p)); ok('not the favourites route itself', !allowed('/api/admin/chart/favorites')); ok('a dash of news is not any news', !allowed('/api/news/run'));
}
// ---- cutting in ----
{
  const r = rig(), ends = () => r.kinds().split(',').filter(k => k === 'activityEnd').length; r.v.converse(['a']); many(r, LOUD, 3); await wait(40); many(r, SOFT, 14); await wait(10); eq('thinking', r.last().phase, 'thinking');
  many(r, LOUD, 3); await wait(10); eq('more said while it thinks is heard', r.last().phase, 'listening'); r.say({ serverContent: audio }); await wait(10); eq('the old answer is dropped', r.played.length, 0);
  r.say({ serverContent: { interrupted: true } }); r.say({ serverContent: { turnComplete: true } }); await wait(10); eq('still listening', r.last().phase, 'listening'); many(r, SOFT, 14); await wait(10); eq('a second question', ends(), 2);
  r.say({ serverContent: { ...audio, outputTranscription: { text: 'Well' } } }); await wait(10); r.playing(0.2); const n = r.sent.length, E = { data: 'E', level: 0.04 }; many(r, E, 60); eq('its own voice sends nothing', r.sent.length, n); eq('and it does not waver', r.ducks.filter(Boolean).length, 0);
  const stops = r.stops; many(r, { data: 'ME', level: 0.3 }, 3); await wait(10); ok('a voice over it stops it', r.stops > stops); eq('and is heard', r.last().phase, 'listening'); ok('from its first word', JSON.stringify(r.sent.slice(n)).split('"ME"').length === 4); r.v.end();
}
{ const r = rig(); r.v.converse(['a']); many(r, LOUD, 3); await wait(40); many(r, SOFT, 14); r.say({ serverContent: audio }); r.say({ serverContent: { turnComplete: true } }); r.playing(0.2); await wait(10); many(r, { data: 'E', level: 0.04 }, 20); many(r, { data: 'ME', level: 0.3 }, 3); await wait(5); r.playing(0); many(r, SOFT, 14); await wait(5); r.say({ serverContent: audio }); await wait(10); eq('cut in on the last words: the next answer still plays', r.played.length, 2); r.v.end(); }
{ const r = rig(); r.v.press(); many(r, SOFT, 2); r.talk('a'); await wait(60); many(r, SOFT, 1); r.v.release(); await wait(25); many(r, SOFT, 1); r.say({ serverContent: audio }); r.say({ serverContent: { turnComplete: true } }); await wait(20); eq('after Space, an open mic carries on without it', r.last().phase, 'open'); r.v.end(); }
{ /* close in loudness: his voice drops, and what is left decides */
  const c = cutIn(), run = (f: (i: number) => [number, number], n: number) => { const out: string[] = []; for (let i = 0; i < n; i++) { const x = c.push(...f(i), 0.012); if (x) out.push(x); } return out.join(); };
  run(() => [0.05, 0.2], 30); let low = false; const person: string[] = []; for (let i = 0; i < 12 && !person.includes('cut'); i++) { const x = c.push((low ? 0.006 : 0.05) + 0.07, 0.2, 0.012); if (x) person.push(x); if (x === 'duck') low = true; } eq('a person is still there', person.join(), 'duck,cut');
  c.reset(); low = false; const echo: string[] = []; for (let i = 0; i < 12; i++) { const x = c.push(low ? 0.012 * 0.9 : 0.1, 0.2, 0.012); if (x) echo.push(x); if (x) low = x === 'duck'; if (x === 'back') break; } eq('a louder echo is not', echo.join(), 'duck,back');
}
// ---- the squawk, written down ----
{
  const box = new Map<string, string>(), st = squawkStore(() => ({ getItem: k => box.get(k) ?? null, setItem: (k, v) => { box.set(k, v); } }), () => 10 * 86400_000), D = 10 * 86400_000; const got: string[] = []; st.subscribe(l => got.push(l.text));
  st.add({ at: D - 4 * 86400_000, text: 'too old now' }); st.add({ at: D - 5000, text: '  Fed  holds rates ' }); st.add({ at: D - 5000, text: 'the same again' }); st.add({ at: D - 9000, text: 'um' }); st.add({ at: D - 9000, text: 'an earlier line' }); eq('in order, once, no single words, three days', st.all().map(l => l.text).join('|'), 'an earlier line|Fed holds rates'); eq('passed on as they come', got.length, 3);
  for (const t of ['Nvidia to acquire a stake in Intel', 'Federal Reserve: FOMC holds', 'Tesla halted', 'FDA approves the drug']) ok(`major: ${t}`, isMajor(t)); ok('chatter is not', !isMajor('good morning everybody welcome back'));
  const now = Date.now(), lots = Array.from({ length: 400 }, (_, i) => ({ at: now - (400 - i) * 30_000, text: i === 3 ? 'Apple to acquire a robot maker' : `line number ${i} of plain talk about nothing much` })), r = recallSquawk(lots, { hours: 12, now });
  ok('major news is never crowded out', r.lines[0].text.startsWith('Apple') && r.lines[0].major); ok('the rest is the newest', r.lines.at(-1)!.text.includes('399')); eq('the total is told', r.total, 400); eq('by subject', recallSquawk(lots, { about: 'Apple AAPL', hours: 12, now }).lines.length, 1); eq('by time', recallSquawk(lots, { hours: 0.1, now }).total, 12);
  const ask = async (a: object, d = deps) => JSON.stringify(await runSkill('squawk_recall', a as never, d)); ok('fits', JSON.stringify(await runSkill('squawk_recall', {}, { ...deps, squawk: () => lots })).length < 9000); ok('says it can be wrong', /can be wrong/.test(await ask({}))); ok('nothing written down says why', /only while it plays/.test(await ask({}, { ...deps, squawk: () => [] }))); ok('on, but no match', /nothing matched/.test(await ask({ about: 'zebra' })));
  const made: { processLocally: boolean; onresult: ((e: object) => void) | null; onend: (() => void) | null }[] = []; class K { processLocally = false; onresult = null; onend = null; onerror = null; constructor() { made.push(this); } start() { if (!this.processLocally) throw new Error('online!'); } abort() { /* */ } static available = async () => 'available'; } (K.prototype as unknown as { processLocally: boolean }).processLocally = false;
  const lines: string[] = [], stop = writeDown(() => ({ readyState: 'live' }) as never, l => lines.push(l.text), K as unknown as RecClass, 5); await wait(10); ok('read on this computer', made[0].processLocally); made[0].onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'Oil up' }], { isFinal: true })] }); eq('a line', lines.join(), 'Oil up'); made[0].onend?.(); await wait(40); eq('goes on when Chrome stops', made.length, 2); stop(); made[1].onend?.(); await wait(40); eq('until stopped', made.length, 2);
  const w = wakeListener({ track: 'm' as never, R: K as unknown as RecClass, onName: () => undefined, onDead: () => undefined }); w.listen(); const was = made.length, s2 = writeDown(() => ({ readyState: 'live' }) as never, () => undefined, K as unknown as RecClass, 2); await wait(10); eq('the name comes first', made.length, was); w.stop(); await wait(40); eq('then the squawk', made.length, was + 1); s2();
  eq('the link', JSON.stringify(readTapeSays('{"t":"squawk","at":5,"text":"Oil up","x":1}')), '{"t":"squawk","at":5,"text":"Oil up"}'); eq('odd lines are dropped', readTapeSays('{"t":"squawk","text":"x"}'), null);
}
done('voice');
