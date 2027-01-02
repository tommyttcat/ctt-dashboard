/* lib/google/office.ts — the words in a Word, Excel or PowerPoint file (owner, 2 Jan 2027). They are zip files of XML, so this needs no package. Server only, pure. */
import { inflateRawSync } from 'node:zlib';
const MAX_PART = 25_000_000;
/** The parts of a zip, unpacked only when asked for, and never past a size no honest file needs. */
export function unzip(b: Buffer): { names: string[]; text: (n: string) => string } {
  let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip');
  const at = new Map<string, { off: number; size: number; how: number }>(); let p = b.readUInt32LE(e + 16);
  for (let i = b.readUInt16LE(e + 10); i > 0 && b.readUInt32LE(p) === 0x02014b50; i--) { const n = b.readUInt16LE(p + 28); at.set(b.toString('utf8', p + 46, p + 46 + n), { how: b.readUInt16LE(p + 10), size: b.readUInt32LE(p + 20), off: b.readUInt32LE(p + 42) }); p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32); }
  return { names: [...at.keys()], text: n => { const f = at.get(n); if (!f) return ''; const s = f.off + 30 + b.readUInt16LE(f.off + 26) + b.readUInt16LE(f.off + 28), raw = b.subarray(s, s + f.size); return (f.how === 8 ? inflateRawSync(raw, { maxOutputLength: MAX_PART }) : raw).toString('utf8'); } };
}
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (x: string) => x.replace(/<[^>]+>/g, '').replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, k: string) => (k[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, parseInt(k.replace(/^#x?/i, ''), /^#x/i.test(k) ? 16 : 10) || 32)) : ENT[k] ?? m));
const all = (x: string, tag: string) => [...x.matchAll(new RegExp(`<${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g'))].map(m => ({ at: m[1] ?? '', in: m[2] ?? '' }));
const attr = (a: string, k: string) => new RegExp(`(?:^|\\s)${k}="([^"]*)"`).exec(a)?.[1] ?? '';
export type OfficeKind = 'word' | 'excel' | 'slides';
export const officeKind = (type = ''): OfficeKind | null => (/wordprocessingml\.document$/.test(type) ? 'word' : /spreadsheetml\.sheet$/.test(type) ? 'excel' : /presentationml\.presentation$/.test(type) ? 'slides' : null);
export function officeText(b: Buffer, kind: OfficeKind, max = 20_000): string {
  const z = unzip(b);
  if (kind === 'word') return plain(z.text('word/document.xml').replace(/<w:(tab|br)\b[^>]*>/g, ' ').replace(/<\/w:tc>/g, ' | ').replace(/<\/w:p>/g, '\n')).slice(0, max);
  if (kind === 'slides') return z.names.filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((x, y) => Number(/\d+/.exec(x)![0]) - Number(/\d+/.exec(y)![0])).map((n, i) => `Slide ${i + 1}\n${plain(z.text(n).replace(/<\/a:p>/g, '\n'))}`).join('\n').slice(0, max);
  const words = all(z.text('xl/sharedStrings.xml'), 'si').map(s => all(s.in, 't').map(t => plain(t.in)).join('')), links = new Map(all(z.text('xl/_rels/workbook.xml.rels'), 'Relationship').map(r => [attr(r.at, 'Id'), attr(r.at, 'Target').replace(/^\/?(xl\/)?/, 'xl/')]));
  let out = '';
  for (const s of all(z.text('xl/workbook.xml'), 'sheet')) {
    out += `Sheet ${plain(attr(s.at, 'name'))}\n`;
    for (const r of all(z.text(links.get(attr(s.at, 'r:id')) ?? ''), 'row')) {
      const cells = all(r.in, 'c').map(c => { const v = plain(all(c.in, 'v')[0]?.in ?? ''), t = attr(c.at, 't'); return t === 's' ? words[Number(v)] ?? '' : t === 'inlineStr' ? all(c.in, 't').map(x => plain(x.in)).join('') : v; });
      if (cells.some(Boolean)) out += `${cells.join(' | ')}\n`;
      if (out.length > max) return out.slice(0, max);
    }
  }
  return out;
}
