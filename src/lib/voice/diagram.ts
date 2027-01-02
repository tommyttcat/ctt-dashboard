/* lib/voice/diagram.ts — boxes and arrows from plain words: "Order placed > Payment; Payment > Shipped: paid". Left to right, each box one column past
 * whatever leads to it. */
export interface Link { from: string; to: string; label: string | null }
export const MAX_BOXES = 18;
export function readLinks(raw: string): Link[] {
  const out: Link[] = [], name = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 48);
  for (const part of raw.split(/[;\n]+/)) {
    const steps = part.split(/\s*(?:->|→|>)\s*/).map(s => s.trim()).filter(Boolean);
    for (let i = 0; i + 1 < steps.length; i++) {
      const last = i + 2 === steps.length, [to, ...lab] = last ? steps[i + 1].split(/:\s*/) : [steps[i + 1]], l = { from: name(steps[i]), to: name(to), label: lab.length ? lab.join(': ').trim().slice(0, 32) || null : null };
      if (l.from && l.to && l.from !== l.to && !out.some(x => x.from === l.from && x.to === l.to)) out.push(l);
    }
  }
  return out;
}
export interface Box { t: string; x: number; y: number; lines: string[] }
export const BOX = { w: 168, h: 56, gx: 76, gy: 26 };
const wrap = (t: string) => { const o = ['']; for (const w of t.split(' ')) if ((o[o.length - 1] + ' ' + w).trim().length <= 20 || !o[o.length - 1]) o[o.length - 1] = (o[o.length - 1] + ' ' + w).trim(); else o.push(w); return o.length > 2 ? [o[0], `${o.slice(1).join(' ').slice(0, 18)}…`] : o; };
export function layout(links: Link[]): { boxes: Box[]; w: number; h: number } {
  const names = [...new Set(links.flatMap(l => [l.from, l.to]))].slice(0, MAX_BOXES), col = new Map<string, number>();
  const depth = (t: string, path: string[]): number => { if (col.has(t)) return col.get(t)!; if (path.includes(t)) return -1; const d = Math.max(-1, ...links.filter(l => l.to === t && names.includes(l.from)).map(l => depth(l.from, [...path, t]))) + 1; if (!path.length) col.set(t, d); return d; };
  names.forEach(t => col.set(t, depth(t, [])));
  const cols: string[][] = []; for (const t of names) (cols[col.get(t)!] ??= []).push(t);
  const used = cols.filter(Boolean), tall = Math.max(...used.map(c => c.length)), h = tall * (BOX.h + BOX.gy) - BOX.gy;
  const boxes = used.flatMap((c, i) => c.map((t, k) => ({ t, x: i * (BOX.w + BOX.gx), y: (h - (c.length * (BOX.h + BOX.gy) - BOX.gy)) / 2 + k * (BOX.h + BOX.gy), lines: wrap(t) })));
  return { boxes, w: used.length * (BOX.w + BOX.gx) - BOX.gx, h };
}
