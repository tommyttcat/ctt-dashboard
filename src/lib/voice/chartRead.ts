/* lib/voice/chartRead.ts — one chart put into facts Baxtor can talk about, and the lean (owner, 2 Jan 2027: "I want this to be an intuitive trading
 * assistant … make recommendations based on what data is captured"). Pure: the skills fetch.
 *
 * The lean is Plan a Trade's own verdict (lib/planRead), never a new score: Worth a look = that side, anything else = pass. The chart can only turn a
 * lean into a pass, never make one. Not a proven edge, and the answer says so. */
import { barDate } from '../barDate';
import { etClock, sessionLevels } from '../chart/indicators';
import { vpci } from '../chart/vpci';
import type { PlanResult } from '../planResult';
import { atrOf, candle, shapes, trendOf, turns, type B, type Shape } from './shapes';

export const MINS: Record<string, number> = { '1m': 1, '3m': 3, '5m': 5, '15m': 15, '45m': 45, '65m': 65 };
export interface Drawn { bars: [number, number, number, number, number][]; lines: { name: string; at: [number, number, number, number] }[]; levels: { name: string; p: number }[] }
export interface ChartRead { tf: string; asOf: number; price: number; trend: 'up' | 'down' | 'sideways'; aboveVwap: boolean | null; facts: Record<string, unknown>; draw: Drawn }
const r2 = (v: number) => Math.round(v * 100) / 100, pc = (a: number, b: number) => Math.round((a / b - 1) * 1000) / 10;
export const barsOf = (raw: unknown): B[] => (Array.isArray(raw) ? raw : []).filter((b): b is number[] => Array.isArray(b) && b.length >= 5 && b.slice(0, 5).every(Number.isFinite) && b[4] > 0).map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v: Number.isFinite(v) ? v : 0 })).sort((a, b) => a.t - b.t);
const ema = (b: B[], n: number): number | null => { if (b.length < n) return null; let e = b.slice(0, n).reduce((s, x) => s + x.c, 0) / n; for (const x of b.slice(n)) e += (x.c - e) * (2 / (n + 1)); return e; };

export function readChart(tf: string, bars: B[], daily: B[], now: number): ChartRead | null {
  const min = MINS[tf] ?? null;
  if (bars.length < 30) return null;
  const last = bars[bars.length - 1], price = last.c, today = min ? etClock(last.t).date : barDate(last.t), nowDay = etClock(now);
  const forming = min ? now < last.t + min * 60_000 : tf === 'D' ? today === nowDay.date && nowDay.mins < 960 : now - last.t < 5 * 86400_000;
  const reg = min ? bars.filter(b => { const m = etClock(b.t).mins; return m >= 570 && m < 960; }) : bars, done = (reg[reg.length - 1] === last && forming ? reg.slice(0, -1) : reg).slice(-160);
  if (done.length < 30) return null;
  const atr = atrOf(done), t = turns(done, atr * 2), found = shapes(done), prior = daily.filter(b => barDate(b.t) < today), pd = prior[prior.length - 1], atrD = atrOf(prior);
  let v: ReturnType<typeof vpci> | null = null;
  try { v = vpci({ bars, chartTf: min ?? (tf as 'D' | 'W'), daily: daily.length ? daily : undefined, opts: { lastBarForming: forming } }); } catch { /* the rest still stands */ }
  const vwap = min ? v?.series.vwap[bars.length - 1] ?? null : null, s = min ? sessionLevels(bars).get(today) : undefined;
  const lv: { name: string; p: number | null | undefined }[] = [{ name: 'prior day high', p: min ? pd?.h : null }, { name: 'prior day low', p: min ? pd?.l : null }, { name: 'pre-market high', p: s?.pmh }, { name: 'pre-market low', p: s?.pml }, { name: 'opening range high', p: s?.orh }, { name: 'opening range low', p: s?.orl }, { name: 'VWAP', p: vwap },
    ...[21, 50, 200].map(n => ({ name: `${n}-day average`, p: ema(daily, n) })), ...t.slice(0, -1).slice(-8).map(x => ({ name: `${x.hi ? 'high' : 'low'} from ${min ? new Date(done[x.i].t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }) : barDate(done[x.i].t)}`, p: x.p }))];
  const ok = lv.filter((x): x is { name: string; p: number } => typeof x.p === 'number' && x.p > 0), gap = (atrD || atr) * 0.05;
  const side = (up: boolean) => ok.filter(x => (up ? x.p > price : x.p <= price)).sort((a, b) => Math.abs(a.p - price) - Math.abs(b.p - price)).reduce<{ name: string; p: number }[]>((m, x) => { const w = m.find(y => Math.abs(y.p - x.p) < gap); if (w) { if (!w.name.includes(' and ')) w.name += ` and ${x.name}`; } else m.push({ ...x }); return m; }, []).slice(0, 3);
  const above = side(true), below = side(false), trend = trendOf(t), year = daily.slice(-252), hi = Math.max(...year.map(b => b.h)), vols = prior.slice(-20).map(b => b.v), avg = vols.length ? vols.reduce((a, b) => a + b, 0) / vols.length : 0, dayBar = daily[daily.length - 1];
  const say = (x: { name: string; p: number }) => ({ what: x.name, price: r2(x.p), awayPct: pc(x.p, price) }), cell = (k: string) => v?.cells.find(x => x.key === k), lean = (k: string) => { const c = cell(k); return c ? `${c.text}${/Up$|^up$/.test(c.tone) ? ', leaning up' : /Down$|^down$/.test(c.tone) ? ', leaning down' : ''}` : null; };
  const from = Math.max(0, done.length - 90);
  return {
    tf, asOf: last.t, price, trend, aboveVwap: vwap == null ? null : price >= vwap,
    facts: {
      price: r2(price), lastBar: min ? new Date(last.t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET' : barDate(last.t),
      trend: trend === 'up' ? 'up: higher highs and higher lows' : trend === 'down' ? 'down: lower highs and lower lows' : 'sideways: no clean run of highs and lows',
      averages: Object.fromEntries([10, 21, 50, 200].map(n => [n, ema(bars, n)] as const).filter((x): x is [number, number] => x[1] != null).map(([n, e]) => [`${n}-bar`, `${price >= e ? 'above' : 'below'} ${r2(e)}`])),
      vwap: vwap == null ? null : `${price >= vwap ? 'above' : 'below'} ${r2(vwap)}`,
      patterns: found.map(x => ({ shape: x.name, state: x.state, level: x.level == null ? null : r2(x.level) })), lastCandle: candle(done),
      levelsAbove: above.map(say), levelsBelow: below.map(say), typicalBar: r2(atr), typicalDay: atrD ? r2(atrD) : null,
      belowYearHighPct: year.length > 200 ? pc(price, hi) : null, volume: avg && dayBar && dayBar.v ? { lastSession: barDate(dayBar.t), timesAverage: Math.round((dayBar.v / avg) * 10) / 10, ...(barDate(dayBar.t) === nowDay.date && nowDay.mins < 960 ? { note: 'day not over, so this is low so far' } : {}) } : null,
      vpci: v ? { confluence: lean('CNF'), trend: lean('TRD'), moneyFlowOutOf100: lean('MF'), lastSetups: v.markers.slice(-2).map(m => ({ side: m.side > 0 ? 'up' : 'down', at: min ? new Date(m.t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }) : barDate(m.t), about: m.tip.replace(/\s+/g, ' ').slice(0, 170) })) } : null,
    },
    draw: { bars: done.slice(from).map(b => [b.t, b.o, b.h, b.l, b.c]), levels: [...above.slice(0, 2), ...below.slice(0, 2)], lines: found.flatMap((x: Shape) => x.lines.map(l => ({ name: x.name, at: clip(l, from) }))).filter(x => x.at[2] > x.at[0]) },
  };
}
/** A line moved to start at the first bar drawn. */
function clip([a, p, z, q]: [number, number, number, number], from: number): [number, number, number, number] { const k = Math.max(a, from); return [k - from, p + ((q - p) * (k - a)) / (z - a || 1), z - from, q]; }

export const PROOF = 'This is TapeDeck\'s rules, not a proven edge. VPCI setups, flags among them, and channels did about as well as chance when tested here; the other shapes are untested. Some shape shows on about two in three charts, so one by itself means little.';
export interface Lean { lean: 'long' | 'short' | 'pass'; direction: 'long' | 'short'; entry: number; stop: number; target: number; stopPct: number; for: string[]; mainReasonAgainst: string; alsoAgainst: string[]; wouldChangeIt?: string }
const plan = (x: { entry: number; stop: number; target: number }) => ({ entry: r2(x.entry), stop: r2(x.stop), target: r2(x.target), stopPct: Math.abs(pc(x.stop, x.entry)) });
/** `chart`: 5-minute for the day trade, daily for the swing. */
export function leanOf(p: PlanResult, kind: 'day' | 'swing', chart: ChartRead | null): Lean | { lean: 'pass'; mainReasonAgainst: string } {
  const x = kind === 'day' ? p.day : p.swing;
  if (!x) return { lean: 'pass', mainReasonAgainst: (kind === 'day' ? p.dayWhy : p.swingWhy) || 'There is no plan for it right now' };
  const long = kind === 'day' ? !!p.day!.plan.long : true, against: string[] = [], want = long ? 'up' : 'down';
  const clash = !!chart && chart.trend !== 'sideways' && chart.trend !== want && (kind === 'swing' || chart.aboveVwap == null || chart.aboveVwap !== long);
  if (clash) against.push(`The ${kind === 'day' ? '5-minute' : 'daily'} chart is still trending ${chart!.trend}${kind === 'day' && chart!.aboveVwap != null ? ` and is ${chart!.aboveVwap ? 'above' : 'below'} VWAP` : ''}`);
  if (kind === 'day' && p.live && p.chop && p.chop.crosses >= 4 && !p.chop.holding) against.push(`It has crossed VWAP ${p.chop.crosses} times today, which can mean chop`);
  if (x.wall) against.push(`${long ? 'Resistance' : 'Support'} at ${r2(x.wall.price)} sits before the target`);
  against.unshift(...x.cons.slice(0, clash ? 0 : 1)); against.push(...x.cons.slice(clash ? 0 : 1));
  const yes = x.call === 'Worth a look' && !clash;
  return { lean: yes ? (long ? 'long' : 'short') : 'pass', direction: long ? 'long' : 'short', ...plan(x.plan), for: x.pros.slice(0, 4), mainReasonAgainst: against[0] ?? 'Nothing in the checks, but the checks are not a proven edge', alsoAgainst: against.slice(1, 4),
    ...(yes ? {} : { wouldChangeIt: clash ? `The ${kind === 'day' ? '5-minute' : 'daily'} trend turning ${want}` : `More of the checks lining up: now it is rated ${x.call}` }) };
}
