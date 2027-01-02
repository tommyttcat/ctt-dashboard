/* lib/voice/music.ts — Spotify for Baxtor: what a search found, and the only things he may tell the Spotify app on the Mac to do. Pure. */
export const KINDS = ['track', 'album', 'artist', 'playlist'] as const;
export type MusicKind = (typeof KINDS)[number];
export const MOVES = ['play', 'pause', 'next', 'previous', 'volume', 'now'] as const;
export type MusicMove = (typeof MOVES)[number];
export interface Found { name: string; by: string; uri: string }
const URI = /^spotify:(track|album|artist|playlist):[A-Za-z0-9]{10,40}$/;
export const isUri = (v: unknown): v is string => typeof v === 'string' && URI.test(v);
export function readMusic(j: unknown, kind: MusicKind): Found[] {
  const items = (j as Record<string, { items?: unknown[] }> | null)?.[`${kind}s`]?.items;
  return (Array.isArray(items) ? items : []).flatMap(x => {
    const o = (x ?? {}) as { name?: unknown; uri?: unknown; artists?: { name?: unknown }[]; owner?: { display_name?: unknown } };   // Spotify sends nulls among playlists
    return typeof o.name === 'string' && isUri(o.uri) ? [{ name: o.name.slice(0, 120), uri: o.uri, by: (o.artists ?? []).map(a => a?.name).filter((n): n is string => typeof n === 'string').slice(0, 3).join(', ') || (typeof o.owner?.display_name === 'string' ? o.owner.display_name : '') }] : [];
  }).slice(0, 5);
}
