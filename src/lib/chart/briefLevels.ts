/* lib/chart/briefLevels.ts — price levels the analyst brief names for one ticker.
 *
 * Since the 24 Sep simplification and the 9 Oct removal of picks, the brief has no structured
 * levels; it names them in prose ("**SPY** is at 731.8, above Friday's 729.15 high and its
 * 10-day average of 725.9"). This reads them back out, so it is a HEURISTIC:
 *   - a number belongs to the ticker when it sits after **TICKER** and before the next bold
 *     ticker in the same sentence;
 *   - only decimals count (731.8, $45.20), never a % or an "x" multiple, so "200-day" and
 *     "+0.65%" are skipped;
 *   - anything more than 40% from the reference price is dropped.
 * It can still pick up a number that is not a level (e.g. an EPS figure written as 1.25).
 * Every line carries the sentence it came from so the hover shows why it is there.
 * Pure, no imports — used by the client.
 */

export interface BriefLevel { price: number; label: string; sentence: string; where: string }

const strip = (s: string) => s.replace(/\*\*/g, '').replace(/\s+/g, ' ').trim();

function texts(brief: any): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  const su = brief?.sessionUpdates ?? {};
  for (const phase of ['closing', 'power', 'midday', 'morning', 'pre']) {
    const u = su[phase];
    if (u?.paragraphs?.length) out.push({ where: u.phase || phase, text: (u.paragraphs as string[]).join(' ') });
  }
  for (const sec of brief?.sections ?? []) {
    if (typeof sec?.analysis === 'string') out.push({ where: sec.section ?? 'Brief', text: sec.analysis });
  }
  const sum = brief?.summary ?? {};
  for (const k of ['conviction', 'watchlist', 'traps', 'tomorrow']) {
    for (const line of sum[k] ?? []) if (typeof line === 'string') out.push({ where: `Summary · ${k}`, text: line });
  }
  return out;
}

/* Words that make a number a level rather than a price print ("slipped to 731.8"). */
const LEVEL = /\b(high|low|average|day|week|ema|sma|ma|support|resistance|level|line|gap|pivot|vwap|range|base|top|bottom|floor|ceiling|shelf|breakout)s?\b/i;

/** "Friday's high", "200-day", "21-day average" — the level words nearest the number. */
function levelLabel(before: string, after: string): string | null {
  const a = after.match(/^\s*([A-Za-z0-9'\- ]{1,30}?)(?=[,.;:)—(]|\s(?:and|but|from|to|with|as|which|while)\b|$)/)?.[1]?.trim();
  if (a && LEVEL.test(a) && a.split(' ').length <= 4) return a;
  const words = before.replace(/[,(;—]/g, ' ').trim().split(/\s+/);
  for (let n = 1; n <= 4 && n <= words.length; n++) {
    const tail = words.slice(-n).join(' ').replace(/\s+(at|of|is|was|near|to|from|the|its|above|below|under|over)$/i, '');
    const cut = tail.replace(/^(at|of|is|was|near|to|from|the|its|above|below|under|over)\s+/i, '');
    if (LEVEL.test(cut)) return cut.replace(/\s+(at|of)$/i, '').replace(/^(its|the)\s+/i, '');
  }
  return null;
}

const NUM = /\$?(\d{1,6}\.\d{1,4})(?![\d.]*\s?(?:%|x\b|×))/g;

export function briefLevels(brief: any, symbol: string, refPrice?: number | null): BriefLevel[] {
  const sym = symbol.toUpperCase();
  const tag = `**${sym}**`;
  const found: BriefLevel[] = [];
  for (const { where, text } of texts(brief)) {
    if (!text.includes(tag)) continue;
    for (const sentence of text.split(/(?<=[.!?])\s+(?=[A-Z*])/)) {
      let idx = sentence.indexOf(tag);
      while (idx >= 0) {
        const rest = sentence.slice(idx + tag.length);
        const next = rest.search(/\*\*[A-Z][A-Z0-9.]{0,6}\*\*/);
        const seg = next >= 0 ? rest.slice(0, next) : rest;
        for (const m of seg.matchAll(NUM)) {
          const price = Number(m[1]);
          if (!(price > 0) || !refPrice || Math.abs(price / refPrice - 1) > 0.4) continue;
          const at = m.index ?? 0;
          const after = seg.slice(at + m[0].length);
          if (/^\s*(billion|million|bn|[bmk]\b)/i.test(after)) continue;   // $17.1 billion is not a price
          const label = levelLabel(seg.slice(Math.max(0, at - 40), at), after.slice(0, 40));
          if (!label) continue;   // only numbers the brief calls a level
          found.push({ price, label, sentence: strip(sentence), where });
        }
        idx = sentence.indexOf(tag, idx + tag.length);
      }
    }
  }
  // One line per level: the first mention wins (latest session first); prices within 0.1% of a
  // kept one are the same level restated. At most 8 lines.
  const kept: BriefLevel[] = [];
  for (const l of found) {
    if (kept.some(k => Math.abs(k.price / l.price - 1) < 0.001)) continue;
    kept.push(l);
    if (kept.length >= 8) break;
  }
  return kept;
}
