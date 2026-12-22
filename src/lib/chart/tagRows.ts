/* lib/chart/tagRows.ts — level names that would sit on top of each other share one row (owner, 22 Dec 2026: "2 BD", "SUP" and "BD" within
   3 cents). Each name keeps its own colour; the lines and the axis prices are untouched. Works in pixels, so zooming in splits them again. */
export interface Tag { y: number; text: string; color: string }
export interface TagRow { y: number; parts: { text: string; color: string }[] }

/** `tags` in any order. A name joins the row above when it is under `gap` px from it and the row spans `span` px at most. A row that
    `fits` turns down (a phone has little room on the right) stays as separate names. */
export function tagRows(tags: Tag[], fits: (parts: TagRow['parts']) => boolean = () => true, gap = 9.5, span = 14): TagRow[] {
  const groups: Tag[][] = [];
  for (const t of tags.filter(x => x.text.trim()).sort((a, b) => a.y - b.y)) {
    const g = groups[groups.length - 1];
    if (g && t.y - g[g.length - 1].y < gap && t.y - g[0].y <= span) g.push(t); else groups.push([t]);
  }
  // A SUP / RES zone leads, then the chart's own dot line (●), then the other timeframes, top to bottom.
  const rank = (t: string) => (/\b(SUP|RES)\b/.test(t) ? 0 : t.startsWith('●') ? 1 : 2);
  return groups.flatMap((g): TagRow[] => {
    const parts = [...g].sort((a, b) => rank(a.text) - rank(b.text)).map((t, i) => ({ text: i ? t.text.replace(/^●\s*/, '') : t.text, color: t.color }));
    if (g.length > 1 && !fits(parts)) return g.map(t => ({ y: t.y, parts: [{ text: t.text, color: t.color }] }));
    return [{ y: g.reduce((s, t) => s + t.y, 0) / g.length, parts }];
  });
}
