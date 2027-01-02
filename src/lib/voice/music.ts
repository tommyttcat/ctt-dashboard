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
