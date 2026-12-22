/* lib/chart/tagRows.ts — level names that would sit on top of each other share one row (owner, 22 Dec 2026: "2 BD", "SUP" and "BD" within
   3 cents). Each name keeps its own colour; the lines and the axis prices are untouched. Works in pixels, so zooming in splits them again. */
export interface Tag { y: number; text: string; color: string }
export interface TagRow { y: number; parts: { text: string; color: string }[] }

/** A timeframe as the dots say it: "3m (chart)", "3m" and "3" are one. */
const bare = (t: string) => t.replace(' (chart)', '').replace(/^1H5$/, '65').replace(/^(\d+)m$/, '$1');
/** One level's name: what it is to price now, then its timeframe (owner, 22 Dec 2026: "● SUP · ● BD · ● RD ✕ · 5 RD ✕" was "way too
    wide"). Under the price = SUP, over it = RES, the same rule as its colour, so a broken RD reads SUP. */
export const levelName = (price: number, last: number, tfs: string[]) => `${price <= last ? 'SUP' : 'RES'} ${tfs.map(bare).join(' ')}`;
/** The strongest zone's name: its word first, so it leads its row and sets the colour, then the timeframes in it ("3 (chart)" = this chart's own). */
export const zoneName = (word: 'SUP' | 'RES', tfs: string[]) => [word, `${word} ${tfs.map(bare).join(' ')}`.trim()].join(' · ');
const mins = (t: string) => (/^\d+$/.test(t) ? parseInt(t) : /h$/i.test(t) ? parseInt(t) * 60 : t === 'D' ? 1e4 : t === 'W' ? 1e5 : 1e6);
/** Names on one row as one, a dot and the timeframes (owner, 22 Dec 2026: "I want the dots and it should be (dot) 3/ 5"):
    "SUP" + "SUP 3" + "SUP 3 5" → "● 3/5"; the colour says which side. A zone with no timeframe on its row keeps its word, "● SUP". Shortest timeframe first, at most three, then "+n". The first
    name of a side sets its colour; anything that isn't SUP / RES is kept as it is. */
export function joinNames(parts: TagRow['parts']): TagRow['parts'] {
  const out: { text: string; color: string; tfs?: Set<string> }[] = [];
  for (const p of parts.flatMap(q => q.text.split(' · ').map(text => ({ text, color: q.color })))) {
    if (!p.text.trim()) continue;
    const [word, ...tfs] = p.text.split(' ');
    if (word !== 'SUP' && word !== 'RES') { out.push(p); continue; }
    const had = out.find(o => o.tfs && o.text === word);
    if (had) tfs.forEach(t => had.tfs!.add(t)); else out.push({ text: word, color: p.color, tfs: new Set(tfs) });
  }
  return out.map(o => {
    const l = [...(o.tfs ?? [])].sort((a, b) => mins(a) - mins(b));
    return { text: !o.tfs ? o.text : `● ${l.length ? l.slice(0, 3).join('/') : o.text}${l.length > 3 ? ` +${l.length - 3}` : ''}`, color: o.color };
  });
}

/** `tags` in any order. A name joins the row above when it is under `gap` px from it and the row spans `span` px at most. A row that
    `fits` turns down (a phone has little room on the right) stays as separate names. */
export function tagRows(tags: Tag[], fits: (parts: TagRow['parts']) => boolean = () => true, gap = 9.5, span = 14): TagRow[] {
  const groups: Tag[][] = [];
  for (const t of tags.filter(x => x.text.trim()).sort((a, b) => a.y - b.y)) {
    const g = groups[groups.length - 1];
    if (g && t.y - g[g.length - 1].y < gap && t.y - g[0].y <= span) g.push(t); else groups.push([t]);
  }
  // The strongest zone (a bare SUP / RES) leads, then the levels, top to bottom.
  const rank = (t: string) => (/^(SUP|RES)( ·|$)/.test(t) ? 0 : 1);
  return groups.flatMap((g): TagRow[] => {
    const parts = [...g].sort((a, b) => rank(a.text) - rank(b.text)).map(t => ({ text: t.text, color: t.color }));
    const short = joinNames(parts);
    if (g.length > 1 && !fits(short)) return g.map(t => ({ y: t.y, parts: joinNames([{ text: t.text, color: t.color }]) }));
    return [{ y: g.reduce((s, t) => s + t.y, 0) / g.length, parts: short }];
  });
}
