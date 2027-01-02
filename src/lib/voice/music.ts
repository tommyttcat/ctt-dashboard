/* lib/voice/music.ts — Spotify for Baxtor: what a search found, and the only things he may tell the Spotify app on the Mac to do. Pure. */
export const KINDS = ['track', 'album', 'artist', 'playlist'] as const;
export type MusicKind = (typeof KINDS)[number];
export const MOVES = ['play', 'pause', 'next', 'previous', 'volume'] as const;
export type MusicMove = (typeof MOVES)[number];
export interface Found { uri: string }   // the address only: Spotify's terms bar passing names or anything else of theirs to an AI model
const URI = /^spotify:(track|album|artist|playlist):[A-Za-z0-9]{10,40}$/;
export const isUri = (v: unknown): v is string => typeof v === 'string' && URI.test(v);
export function readMusic(j: unknown, kind: MusicKind): Found[] {
  const items = (j as Record<string, { items?: unknown[] }> | null)?.[`${kind}s`]?.items;
  return (Array.isArray(items) ? items : []).flatMap(x => {
    const o = (x ?? {}) as { uri?: unknown };   // Spotify sends nulls among playlists
    return isUri(o.uri) ? [{ uri: o.uri }] : [];
  }).slice(0, 1);
}
/** Why Spotify said no, and how long to leave it alone (ms). */
export function refusal(status: number, body: unknown, retryAfter: string | null): { why: string; wait: number } {
  if (status === 403) return { why: 'premium', wait: 0 };
  if (status === 429) return /QUOTA_EXCEEDED/.test(JSON.stringify(body ?? '')) ? { why: 'quota', wait: 3_600_000 } : { why: 'limit', wait: Math.min(3600, Math.max(1, Number(retryAfter) || 30)) * 1000 };
  return { why: status === 401 || status === 400 ? 'refused' : 'down', wait: 0 };
}
/** Spotify turned the key away: which value looks mis-pasted. Both are 32 letters and digits. Says which, never what. */
export function keyFault(id: string, secret: string): 'bad-id' | 'bad-secret' | 'same' | 'bad-key' {
  const ok = (v: string) => /^[0-9a-f]{32}$/i.test(v);
  return !ok(id) ? 'bad-id' : !ok(secret) ? 'bad-secret' : id === secret ? 'same' : 'bad-key';
}

/* Speakers: what Spotify lists as places to play. A speaker group made in the speaker's own app is one of them, when Spotify lists it. */
export interface Speaker { id: string; name: string; kind: string; active: boolean }
export const DJ = [...MOVES, 'move'] as const;
export interface DjAsk { move: (typeof DJ)[number]; on?: string; uri?: string; level?: number }
export interface DjSaid { error?: string; names?: string[]; on?: string | null; speakers?: { name: string; kind: string; playing: boolean }[] }
export function readDevices(j: unknown): Speaker[] {
  const d = (j as { devices?: unknown[] } | null)?.devices;
  return (Array.isArray(d) ? d : []).flatMap(x => { const o = (x ?? {}) as { id?: unknown; name?: unknown; type?: unknown; is_active?: unknown; is_restricted?: unknown }; return typeof o.id === 'string' && o.id && typeof o.name === 'string' && o.is_restricted !== true ? [{ id: o.id, name: o.name.slice(0, 80), kind: String(o.type ?? '').toLowerCase(), active: o.is_active === true }] : []; });
}
const plain = (t: string) => t.toLowerCase().replace(/[’']s?\b/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const KIND: [RegExp, RegExp][] = [[/^(my )?(cell ?)?(phone|iphone|cell)$/, /smartphone/], [/^(my )?(ipad|tablet)$/, /tablet/], [/^(my |this )?(mac|macbook|computer|laptop)$/, /computer/], [/^(the )?(tv|television)$/, /tv/]];
/** The speaker the owner means by what they said. More than one, or none: the names to offer instead. */
export function pickSpeaker(all: Speaker[], said: string): { one: Speaker; why?: undefined } | { one: null; why: 'which' | 'no-speaker'; names: string[] } {
  const full = plain(said).replace(/^((on|in|to|the|my) )+/, ''), words = full.split(' ').filter(w => !/^(the|on|in|my|speakers?|groups?)$/.test(w)), kind = KIND.find(k => k[0].test(full))?.[1];
  const tries = [(s: Speaker) => plain(s.name) === full, (s: Speaker) => !!words.length && plain(s.name) === words.join(' '), (s: Speaker) => !!words.length && words.every(w => plain(s.name).split(' ').includes(w)), (s: Speaker) => !!kind && kind.test(s.kind)];
  for (const t of tries) { const hit = all.filter(t); if (hit.length === 1) return { one: hit[0] }; if (hit.length) return { one: null, why: 'which', names: hit.map(s => s.name) }; }
  return { one: null, why: 'no-speaker', names: all.map(s => s.name) };
}
