/* scripts/voice.test.mts — the voice assistant against a pretend Google: nothing about the account can leave, no skill can trade, and holding, letting go,
 * interrupting, looking things up, reconnecting and failing all end where they should. */
import { readFileSync } from 'node:fs';
import { SKILLS, allowed, declarations, runSkill, type VoiceDeps } from '../src/lib/voice/skills.ts';
import { voiceSetup } from '../src/lib/voice/setup.ts';
import { VoiceSession, WAIT, type Socket, type VoiceState } from '../src/lib/voice/session.ts';
import { alertWords, dueSoon } from '../src/lib/voice/aloud.ts';
import { pcmToFloat, pickMic, toB64 } from '../src/lib/voice/audio.ts';
import { done, eq, near, ok } from './testkit.mts';

// ---- what may be read ----
for (const p of ['/api/live-quotes?s=NVDA,BRK.B', '/api/admin/chart/context?s=NVDA', '/api/catalysts', '/api/admin/chart/topd']) ok(`may read ${p}`, allowed(p));
for (const p of ['/api/admin/broker', '/api/admin/broker?id=1', '/api/admin/broker/hotkey', '/api/admin/trades', '/api/admin/chart/layouts', '/api/admin/chart/plat-log', '/api/settings', '/api/catalysts/run', '/api/catalysts?x=1',
  '/api/admin/chart/context?s=NVDA&x=1', '/api/admin/chart/context?s=../broker', 'https://evil.example/api/catalysts', '//evil.example/api/catalysts', '/api/live-quotes?s=A/../../admin/broker']) ok(`may not read ${p}`, !allowed(p));
for (const f of ['skills', 'setup', 'session', 'audio', 'aloud']) ok(`${f} never touches the broker`, !/from '[^']*(broker|trade-?log|tradestation|webull)/i.test(readFileSync(new URL(`../src/lib/voice/${f}.ts`, import.meta.url), 'utf8')));
const dock = readFileSync(new URL('../src/components/chart/VoiceDock.tsx', import.meta.url), 'utf8');
ok('the dock never touches the broker', !/broker|hotkey'|smart-stop|postHot|placeStop/i.test(dock));
ok('no skill trades', !SKILLS.some(s => /buy|sell|order(?!s$)|stop|position|account|flatten/i.test(s.name)));
eq('only these skills change the screen', SKILLS.filter(s => s.acts).map(s => s.name).join(), 'plan_trade,show_chart,open_page,set_flow');
ok('every skill is offered once', new Set(declarations().map(d => d.name)).size === SKILLS.length);
const setup = voiceSetup();
ok('hold to talk', setup.realtimeInputConfig.automaticActivityDetection.disabled);
ok('the key is not in the setup', !JSON.stringify(setup).includes('GEMINI'));

// ---- skills ----
const did: string[] = [], asked: string[] = [];
const secret = { positions: [{ sym: 'SOXL', qty: 4321 }], buyingPower: 98765, account: 'ACCT-777' };
const idea = { t: 'FCX', name: 'Freeport', price: 50.123, chg: 13, why: 'Copper tariff', pros: ['a'], cons: ['b'], breaks: null, overhead: null, stats: { rvol: 3, rs: 90 }, ...secret };
const deps: VoiceDeps = {
  get: async p => { asked.push(p);
    if (p.includes('live-quotes')) return { session: 'Open', ...secret, quotes: { NVDA: { price: 134.851, pct: 1.234, vol: 139787428, ...secret } } };
    if (p.includes('/control')) return { in: 6e6, out: 4e6, date: '20270104', ...secret };
    if (p.includes('/context')) return { rs: 8, hits: [{ label: 'Swing', tier: 'green', ...secret }], catalyst: { text: 'Chip news' }, ...secret };
    if (p.includes('/news')) return { items: [{ title: 'T', publishedUtc: '2027-01-04T15:00:00.000Z', ...secret }] };
    if (p.includes('/name')) return { name: 'NVIDIA', mcap: 3.2364e12, ...secret };
    if (p.includes('sentiment')) return { live: { asOf: 1, rows: [{ t: 'NVDA', st: { bull: 6 }, ...secret }], ...secret } };
    if (p.includes('large')) return { session: 'x', buy: [{ t: 'META', net: 2.85e9, share: 0.947, ...secret }], sell: [] };
    if (p.includes('topd')) return { rows: [{ t: 'PLTR', adr: 4.44, pe: 'loss', ...secret }] };
    return { runAt: '2027-01-04T15:00:00Z', ranked: [{ ticker: 'COPR', name: 'Idaho', chg: 166.3, summary: 'x', mktCap: 3e7, ...secret }], ...secret };
  },
  desk: () => ({ asOf: 1, market: { stance: 'Risk on', line: 'l', facts: [] }, day: [idea], swing: [], pass: [], looked: 1, phase: 'open', preAt: null, events: [], recap: null, earningsChecked: true, catalyst: null, ...secret }) as never,
  events: () => ({ econ: [{ event: 'CPI', date: '2999-01-01 08:30:00', impact: 'High', ...secret }], earnings: [{ symbol: 'CRM', date: '2999-01-01', ...secret }] }),
  chart: () => ({ symbol: 'QQQ', timeframe: '5m', page: 'chart', flow: false }), word: () => 'Buyers',
  plan: async s => ({ s, name: 'N', price: 10, chg: 1, day: { call: 'Mixed', pros: [], cons: [], plan: { long: true, entry: 10, stop: 9, target: 12 }, ...secret }, dayWhy: '', swing: null, swingWhy: 'no base', ...secret }) as never,
  showChart: (s, t) => did.push(`chart ${s} ${t}`), openPage: p => did.push(`page ${p}`), openPlan: s => did.push(`plan ${s}`), setFlow: on => did.push(`flow ${on}`),
};
const ARGS: Record<string, Record<string, unknown>> = { desk_ideas: { side: 'day' }, get_prices: { symbols: 'nvda, $amd' }, stock_info: { symbol: 'nvda' }, stock_news: { symbol: 'NVDA' }, plan_trade: { symbol: 'FCX' }, show_chart: { symbol: 'nvda', timeframe: '5m' }, open_page: { page: 'news' }, set_flow: { on: true } };
for (const s of SKILLS) {
  const r = await runSkill(s.name, ARGS[s.name] ?? {}, deps), t = JSON.stringify(r);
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

// ---- the conversation ----
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
Object.assign(WAIT, { tap: 20, tail: 15, idle: 120, answer: 150, hold: 5000 });
function rig(opts: { micFails?: boolean; noKey?: boolean; silent?: boolean; refuseResume?: boolean } = {}) {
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
    speaker: { play: b => { played.push(b); }, stop: () => { stops++; }, onIdle: f => { idle = f; }, busy: () => false },
    skill: async (n, a) => { skills.push(n); return runSkill(n, a, deps); }, on: s => states.push(s),
  });
  const kinds = () => sent.map(m => { const r = (m as { realtimeInput?: object }).realtimeInput; return r ? Object.keys(r)[0] : Object.keys(m)[0]; }).join();
  return { v, sent, states, socks, played, skills, say, kinds, talk: (b: string) => heard?.(b), last: () => states[states.length - 1], get passes() { return passes; }, get stops() { return stops; }, get micOff() { return micOff; }, idle: () => idle() };
}
const audio = { modelTurn: { parts: [{ inlineData: { data: 'AAAA' } }] } };
{
  const r = rig();
  r.v.press(); r.talk('one'); await wait(60); r.talk('two'); r.v.release(); r.talk('tail'); await wait(40);
  eq('speech goes out in order, the first words kept while connecting', r.kinds(), 'setup,activityStart,audio,audio,audio,activityEnd');
  r.talk('after'); await wait(5);
  ok('nothing is heard after letting go', !JSON.stringify(r.sent).includes('after'));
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

// ---- alerts aloud, sound ----
eq('a price alert', alertWords({ s: 'FCX', dir: 'above', price: 50.5 }), 'F C X is up to 50.5');
eq('a Desk alert', alertWords({ s: 'FCX', dir: 'above', price: 1, note: 'Broke out' }), 'F C X. Broke out');
const ev = { event: 'CPI', impact: 'High', dayKey: 'd', minutes: 510 };
eq('five minutes before', [504, 505, 509, 510].map(m => dueSoon([ev], 'd', m).length).join(), '0,1,1,0');
const mic = (deviceId: string, label: string, kind = 'audioinput') => ({ deviceId, label, kind }) as never;
const mac = mic('m', 'MacBook Pro Microphone (Built-in)'), ph = mic('p', "Pat's iPhone Microphone"), pods = mic('a', 'AirPods Pro');
eq('the phone is swapped for the Mac', pickMic([mic('default', "Default - Pat's iPhone Microphone"), ph, pods, mac]), 'm');
eq('an iPad too', pickMic([mic('default', 'Default - iPad Microphone'), mac]), 'm');
eq('a headset stays', pickMic([mic('default', 'Default - AirPods Pro'), ph, pods, mac]), null);
eq('the Mac stays', pickMic([mic('default', 'Default - MacBook Pro Microphone (Built-in)'), ph, mac]), null);
eq('only a phone: use it', pickMic([mic('default', 'Default - iPhone Microphone'), ph]), null);
eq('no names yet', pickMic([mic('', '')]), null);
const back = pcmToFloat(toB64(new Int16Array([0, 16384, -32768]).buffer)); near('sound survives the trip', back[1], 0.5); near('and the low end', back[2], -1);
done('voice');
