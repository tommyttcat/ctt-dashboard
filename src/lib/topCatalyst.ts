/* lib/topCatalyst.ts — the day's one big story and the stocks trading on it, at the top of the Trading Desk (owner, 2 Jan 2027).
 * Pure. Built from the catalyst routine's read, which the Desk already loads: no extra request. What is moving, not a buy signal. */
import type { CatalystItem, CatalystsPayload } from './catalysts';

/** Under this a name can jump on very little money, so it is listed apart. */
export const SMALL_CAP = 300e6;
export interface StoryName { t: string; chg: number | null }
export interface TopCatalyst { t: string; text: string; url: string | null; runAt: string; big: StoryName[]; small: StoryName[] }

/* Words every read uses; sharing them does not make two stocks one story. */
const COMMON = new Set(('usual volume share company stock today after with from that this into over under higher lower sharply also jumped surged rally rallied '
  + 'quarter revenue earning guidance raised beat estimate analyst price target year million billion announced announcement group whole takes effect deal agreement '
  + 'contract supply first second third record growth sale profit forecast outlook result market more than about their which were have been move moving alone on premium lift').split(' '));
const words = (s: string) => new Set((s.toLowerCase().match(/[a-z]{4,}/g) ?? []).map(w => w.replace(/(?<=[a-z]{4})s$/, '')).filter(w => !COMMON.has(w)));

/** One story: named in the headline read, or the same kind of news sharing at least two of its telling words. */
export function topCatalyst(p: CatalystsPayload | null): TopCatalyst | null {
  if (!p?.top?.text) return null;
  const all = [...(p.ranked ?? []), ...(p.passed ?? [])].filter(x => x.ticker && !x.tags?.includes('No news')), lead = all.find(x => x.ticker === p.top!.ticker);
  const said = new Set(p.top.text.match(/\b[A-Z][A-Z.]{1,5}\b/g) ?? []), key = words(`${p.top.text} ${lead?.summary ?? ''}`);
  const same = (x: CatalystItem) => x.ticker === p.top!.ticker || said.has(x.ticker)
    || (!!lead && x.tags?.some(t => lead.tags.includes(t)) && [...words(x.summary)].filter(w => key.has(w)).length >= 2);
  const seen = new Set<string>(), names = all.filter(x => same(x) && !seen.has(x.ticker) && !!seen.add(x.ticker));
  const pick = (small: boolean) => names.filter(x => (x.mktCap != null && x.mktCap < SMALL_CAP) === small)
    .sort((a, b) => (b.mktCap ?? 0) - (a.mktCap ?? 0)).slice(0, 6).map(x => ({ t: x.ticker, chg: x.chg }));
  return { t: p.top.ticker, text: p.top.text, url: lead?.url ?? null, runAt: p.runAt, big: pick(false), small: pick(true) };
}
