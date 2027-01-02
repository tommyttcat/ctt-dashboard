/* lib/voice/study.ts — research (owner, 2 Jan 2027: "google plus claude"). Two ways:
 *  quick: the look_up skill reads Wikipedia straight from the page. Google Search was the plan, but the owner's free key is refused it: inside the voice session it
 *  closed the whole line (1011, quota), and gemini-2.5-flash-lite, free on paper, was refused too (2 Jan 2027).
 *  deep: the Mac app runs the owner's own Claude Code, signed in by the owner with their own plan, allowed to search and read web pages and nothing else. It takes
 *  minutes, so it runs on its own and Baxtor speaks when it is done. No API key, nothing through our server. Never offered to subscribers. */
export interface Src { title: string; url: string }
export interface Study { question: string; spoken: string; points: string[]; web: Src[]; at: number }
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const srcs = (l: { title?: unknown; url?: unknown }[], max = 8): Src[] => {
  const out: Src[] = [];
  for (const s of l) { const url = clean(s?.url, 2000); let host = ''; try { const u = new URL(url); if (u.protocol !== 'https:') continue; host = u.hostname.replace(/^www\./, ''); } catch { continue; } if (out.length < max && !out.some(o => o.url === url)) out.push({ url, title: clean(s.title, 120) || host }); }
  return out;
};
/** Wikipedia's own search, open to any page and free: the start of the best few articles. */
export const wikiUrl = (q: string) => `https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=4&prop=extracts%7Cinfo&exintro=1&explaintext=1&exchars=1200&exlimit=4&inprop=url&format=json&origin=*&gsrsearch=${encodeURIComponent(clean(q, 120))}`;
export function readWiki(j: unknown): { title: string; text: string; url: string }[] {
  const p = (j as { query?: { pages?: Record<string, { index?: number; title?: unknown; extract?: unknown; fullurl?: unknown }> } } | null)?.query?.pages;
  return Object.values(p ?? {}).sort((a, b) => (a.index ?? 9) - (b.index ?? 9)).flatMap(x => { const text = clean(x.extract, 1200), url = clean(x.fullurl, 400); return text && url.startsWith('https://en.wikipedia.org/') ? [{ title: clean(x.title, 120), text, url }] : []; });
}
/** What Claude handed back, checked. null: not usable. */
export function readStudy(question: string, v: unknown, at = Date.now()): Study | null {
  const o = (v ?? {}) as Record<string, unknown>, points = (Array.isArray(o.points) ? o.points : []).map(p => clean(p, 400)).filter(Boolean).slice(0, 14), spoken = clean(o.spoken, 700);
  return spoken && points.length ? { question, spoken, points, web: srcs(Array.isArray(o.sources) ? o.sources : [], 12), at } : null;
}
const KEY = 'baxtor_study_v1';
type Box = Pick<Storage, 'getItem' | 'setItem'>;
export const lastStudy = (box: Box): Study | null => { try { const s = JSON.parse(box.getItem(KEY) || 'null'); return s?.question && Array.isArray(s.points) ? s : null; } catch { return null; } };
/** One at a time. `start` answers at once, after checking Claude is there and signed in; the work goes on behind the talk. */
export function studies(d: { mac: (a: { what: 'claude' } | { what: 'research'; q: string; brief?: string; data?: string }) => Promise<unknown>; box: Box; done: (s: Study) => void; say: (t: string) => void; free: () => boolean; on?: (question: string | null) => void; wait?: (ms: number) => Promise<void>; clock?: () => number }) {
  const wait = d.wait ?? (ms => new Promise<void>(r => setTimeout(r, ms))), clock = d.clock ?? Date.now; let now: string | null = null;
  const tell = async (t: string) => { for (let i = 0; i < 200 && !d.free(); i++) await wait(3000); d.say(t); };
  const set = (q: string | null) => { now = q; d.on?.(q); };
  return {
    doing: () => now,
    last: () => lastStudy(d.box),
    async start(question: string, brief?: string, data?: string) {   // brief: how to go about it; data: TapeDeck's market data, never the account
      const q = clean(question, 1000); if (!q) throw new Error('Ask what they want researched');
      if (now) throw new Error(`Still working on: ${now}. One at a time`);
      set(q);
      try { await d.mac({ what: 'claude' }); } catch (e) { set(null); throw e; }
      void (async () => {
        try {
          const s = readStudy(q, await d.mac({ what: 'research', q, ...(brief ? { brief } : {}), ...(data ? { data: data.slice(0, 24_000) } : {}) }), clock());
          if (!s) throw new Error('It came back empty');
          try { d.box.setItem(KEY, JSON.stringify(s)); } catch { /* storage off */ }
          set(null); d.done(s); await tell(s.spoken);
        } catch (e) { set(null); await tell(`That research did not finish. ${String((e as Error).message).slice(0, 200)}.`.replace(/\.\.$/, '.')); }
      })();
    },
  };
}
