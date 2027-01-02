/* lib/voice/home.ts — the owner's Kasa switches, plugs and bulbs by voice (2 Jan 2027). The Mac app talks to them on the home network (../baxtor-mac, enum
 * Kasa); this works out which ones the owner means. Nothing goes through this site. Pure, but for the names kept a few minutes. */
export interface Unit { id: string; name: string; model: string; on: boolean; level: number | null; dims: boolean; outlet: boolean }
export function readUnits(v: unknown): Unit[] {
  return (Array.isArray(v) ? v : []).flatMap(x => { const o = (x ?? {}) as Partial<Unit>; return typeof o.id === 'string' && typeof o.name === 'string' ? [{ id: o.id, name: o.name.trim().slice(0, 60), model: String(o.model ?? ''), on: o.on === true, level: typeof o.level === 'number' ? o.level : null, dims: o.dims === true, outlet: o.outlet === true }] : []; });
}
const NUM: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6' };
const words = (t: string) => t.toLowerCase().replace(/[’']s?\b/g, '').replace(/([a-z])(\d)/g, '$1 $2').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').filter(w => w && !/^(the|my|in|on|at|of|a)$/.test(w)).map(w => NUM[w] ?? w);
const one = (w: string) => (/[^s]s$/.test(w) ? w.slice(0, -1) : w), KIND = /^(light|lamp|switch|plug|outlet|bulb)(s|es)?$/;
/** Lights for "all the lights": everything but a power strip's outlets and a plug named after an appliance. */
const isLight = (u: Unit) => !u.outlet && !(/^(HS1|EP|KP1)/.test(u.model) && /heat|fan|fridge|freez|pump|charg|router|modem|\btv\b|printer|comput|iron|oven/i.test(u.name));
/* Groups (owner, 2 Jan 2027: "he needs to be able to do the groups in kasa"). Kasa keeps its own in the user's account, where the devices can't tell us of
 * them, so these are made by voice and kept in this browser, by device id: a renamed light stays in its group. */
export interface Group { name: string; ids: string[] }
const GROUPS = 'baxtor_home_groups_v1';
let groups: Group[] | null = null;
export function homeGroups(): Group[] {
  if (!groups) { try { const j = JSON.parse(localStorage.getItem(GROUPS) ?? '[]'); groups = (Array.isArray(j) ? j : []).filter((g): g is Group => typeof g?.name === 'string' && Array.isArray(g.ids)); } catch { groups = []; } }
  return groups;
}
const keep = (g: Group[]) => { groups = g; try { localStorage.setItem(GROUPS, JSON.stringify(g)); } catch { /* storage off: kept until the page closes */ } };
const groupKey = (t: string) => { const w = words(t), c = w.filter(x => !KIND.test(x) && !/^(groups?|all)$/.test(x)); return (c.length ? c : w).join(' '); };
const findGroup = (said: string) => homeGroups().find(g => groupKey(g.name) === groupKey(said));
export type Meant = { units: Unit[] } | { which: string[] } | { none: string };
function part(all: Unit[], said: string): Meant {
  const g = findGroup(said), inIt = g ? all.filter(u => g.ids.includes(u.id)) : []; if (inIt.length) return { units: inIt };
  const w = words(said), rest = w.filter(x => !/^(all|every|both|everything|whole|house|home)$/.test(x)), every = rest.length < w.length, is = (u: Unit, x: string[]) => words(u.name).join(' ') === x.join(' ');
  const same = all.filter(u => is(u, w)); if (same.length) return { units: same };
  if (every && !rest.filter(x => !/^(light|lamp)s?$/.test(x)).length) { const l = /everything/.test(said.toLowerCase()) && !rest.length ? all : all.filter(isLight); return l.length ? { units: l } : { none: said }; }
  const core = rest.filter(x => !KIND.test(x)), key = core.length ? core : rest, many = every || rest.some(x => KIND.test(x) && /s$/.test(x)) || key.some(x => one(x) !== x);
  if (!key.length) return { none: said };
  const exact = all.filter(u => is(u, key)), has = (x: string[]) => all.filter(u => { const n = words(u.name).map(one); return x.every(k => n.includes(one(k))); }), close = has(rest), near = close.length ? close : has(key);   // with "lamp" or "light" as part of the name first, then without
  if (exact.length && !(many && near.length > exact.length)) return { units: exact };
  return !near.length ? { none: said } : near.length === 1 || many ? { units: near } : { which: near.map(u => u.name) };
}
/** Several can be named at once: "the nook and the pantry". */
export function meant(all: Unit[], said: string): Meant {
  const whole = part(all, said); if ('units' in whole) return whole;
  const bits = said.split(/,|\band\b|&|\bplus\b/i).map(t => t.trim()).filter(Boolean); if (bits.length < 2) return whole;
  const got: Unit[] = [];
  for (const b of bits) { const p = part(all, b); if (!('units' in p)) return p; got.push(...p.units.filter(u => !got.includes(u))); }
  return { units: got };
}
type Ask = (a: { what: 'home'; act: 'list' } | { what: 'home'; act: 'set'; ids: string[]; on: boolean; level?: number }) => Promise<unknown>;
let kept: { at: number; units: Unit[] } | null = null;
export async function homeList(ask: Ask, now: number): Promise<Unit[]> { const units = readUnits(await ask({ what: 'home', act: 'list' })); kept = units.length ? { at: now, units } : null; return units; }
/** On, off, or a brightness. Dimming a group leaves the ones that are off alone, unless all of them are off. */
export async function homeSet(ask: Ask, said: string, want: 'on' | 'off' | 'dim', level: number | null, now: number) {
  const fresh = want === 'dim' || !kept || now - kept.at > 10 * 60_000; let all = fresh ? await homeList(ask, now) : kept!.units, m = meant(all, said);
  if (!('units' in m) && !fresh) { all = await homeList(ask, now); m = meant(all, said); }   // renamed or added since
  if ('which' in m) return { problem: 'More than one matches. Ask which', devices: m.which };
  if ('none' in m) return { problem: `No Kasa device is called "${m.none}"`, devices: all.map(u => u.name) };
  let go = m.units; const fixed = want === 'dim' ? go.filter(u => !u.dims) : [];
  if (want === 'dim') { go = go.filter(u => u.dims); if (!go.length) return { problem: 'That one can only be switched on and off, not dimmed' }; if (go.length > 1 && go.some(u => u.on)) go = go.filter(u => u.on); }
  const r = (await ask({ what: 'home', act: 'set', ids: go.map(u => u.id), on: want !== 'off', ...(want === 'dim' ? { level: level! } : {}) })) as { done?: unknown } | null, ok = new Set(Array.isArray(r?.done) ? r.done : []), failed = go.filter(u => !ok.has(u.id));
  if (failed.length) kept = null;
  return { done: failed.length < go.length, count: go.length - failed.length, devices: go.filter(u => ok.has(u.id)).slice(0, 12).map(u => u.name), ...(failed.length ? { didNotAnswer: failed.map(u => u.name) } : {}), ...(fixed.length ? { cannotDim: fixed.map(u => u.name) } : {}) };
}
/** Makes a group, or changes one: `set` makes or replaces it, `add` and `remove` change what is in it. */
export async function homeGroup(ask: Ask, name: string, how: 'set' | 'add' | 'remove' | 'delete', said: string | null, now: number) {
  const old = findGroup(name), rest = homeGroups().filter(g => g !== old);
  if (how === 'delete') { if (!old) return { problem: 'There is no group by that name', groups: rest.map(g => g.name) }; keep(rest); return { done: true, deleted: old.name }; }
  if (!groupKey(name) || /^(light|lamp|switch|plug|everything|house|home)s?$/.test(groupKey(name))) return { problem: 'That name already means something else. Ask for another name' };
  if (how !== 'set' && !old) return { problem: 'There is no group by that name', groups: rest.map(g => g.name) };
  if (!said) return { problem: 'Ask which devices' };
  const all = await homeList(ask, now), m = meant(all, said);
  if ('which' in m) return { problem: 'More than one matches. Ask which', devices: m.which };
  if ('none' in m) return { problem: `No Kasa device is called "${m.none}". Nothing was saved`, devices: all.map(u => u.name) };
  const ids = m.units.map(u => u.id), next = how === 'set' ? ids : how === 'add' ? [...new Set([...old!.ids, ...ids])] : old!.ids.filter(i => !ids.includes(i));
  if (!next.length) return { problem: 'That would leave the group empty. Offer to delete it instead' };
  const g = { name: old?.name ?? name.replace(/\s+/g, ' ').trim().slice(0, 40), ids: next }; keep([...rest, g]);
  return { done: true, group: g.name, devices: all.filter(u => next.includes(u.id)).map(u => u.name) };
}
export const groupNames = (all: Unit[]) => homeGroups().map(g => ({ group: g.name, devices: all.filter(u => g.ids.includes(u.id)).map(u => u.name) }));
