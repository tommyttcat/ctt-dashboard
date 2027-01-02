/* lib/voice/pictures.ts — free pictures from Wikimedia Commons, with their credit. Only the words searched for are sent there; no key, no server of ours. */
export interface Pic { src: string; title: string; credit: string; page: string }
const text = (v: unknown) => String((v as { value?: unknown } | undefined)?.value ?? '').replace(/<[^>]+>/g, ' ').replace(/&\w+;/g, ' ').replace(/\s+/g, ' ').trim();
export function readPics(j: unknown, n = 4): Pic[] {
  const pages = Object.values((j as { query?: { pages?: Record<string, { index?: number; title?: string; imageinfo?: { thumburl?: string; descriptionurl?: string; extmetadata?: Record<string, unknown> }[] }> } })?.query?.pages ?? {});
  return pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0)).flatMap(p => {
    const i = p.imageinfo?.[0], ok = (u?: string) => !!u && /^https:\/\/(upload|commons)\.wikimedia\.org\//.test(u);
    return ok(i?.thumburl) && ok(i?.descriptionurl) ? [{ src: i!.thumburl!, page: i!.descriptionurl!, title: String(p.title ?? '').replace(/^File:|\.\w+$/g, '').replace(/_/g, ' ').slice(0, 90), credit: [text(i!.extmetadata?.Artist).slice(0, 60), text(i!.extmetadata?.LicenseShortName).slice(0, 30)].filter(Boolean).join(', ') || 'Wikimedia Commons' }] : [];
  }).slice(0, n);
}
export async function findPics(q: string): Promise<Pic[]> {
  const p = new URLSearchParams({ action: 'query', generator: 'search', gsrnamespace: '6', gsrsearch: `${q} filetype:bitmap`, gsrlimit: '8', prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '960', format: 'json', origin: '*' });
  const r = await fetch(`https://commons.wikimedia.org/w/api.php?${p}`, { signal: AbortSignal.timeout(10_000), referrerPolicy: 'no-referrer' });
  if (!r.ok) throw new Error('Pictures could not be searched right now');
  return readPics(await r.json());
}
