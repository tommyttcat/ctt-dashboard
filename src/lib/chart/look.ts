/* lib/chart/look.ts — an indicator's own colours, transparency and line width (owner, 3 Dec 2026: "all indicators should allow you to
 * change colors and transparency"). Kept with each chart's indicators, in this browser and in saved layouts. Pure.
 *
 * A look is keyed by what it paints: a plot ("ma"), one colour of a plot that changes colour bar by bar ("hist|#26a69a"), a fill
 * ("fill:up1:lo1"), or a part of a CTT indicator (LAYER_PARTS). `a` is opacity 0-100 (shown as transparency = 100 − a). */

export interface Look { c?: string; a?: number; w?: 1 | 2 | 3 | 4 }
export type Looks = Record<string, Look>;

/** Any CSS colour the chart uses → its parts. Null when it can't be read. */
export function parseColor(css: string): { hex: string; a: number } | null {
  const s = css.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(s);
  if (m) return { hex: `#${[...m[1]].map(x => x + x).join('')}`, a: 100 };
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s);
  if (m) return { hex: `#${m[1]}`, a: m[2] ? Math.round((parseInt(m[2], 16) / 255) * 100) : 100 };
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+)(%?))?\s*\)$/.exec(s);
  if (!m) return null;
  const h = (v: string) => Math.max(0, Math.min(255, Math.round(Number(v)))).toString(16).padStart(2, '0');
  const a = m[4] == null ? 100 : m[5] ? Number(m[4]) : Number(m[4]) * 100;
  return { hex: `#${h(m[1])}${h(m[2])}${h(m[3])}`, a: Math.max(0, Math.min(100, Math.round(a))) };
}

/** A colour with its look applied; the colour itself when there is none. */
export function restyle(css: string, look?: Look): string {
  if (!look || (look.c == null && look.a == null)) return css;
  const p = parseColor(css) ?? { hex: '#94a3b8', a: 100 }, hex = look.c ?? p.hex, a = look.a ?? p.a;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${(a / 100).toFixed(3).replace(/\.?0+$/, '') || '0'})`;
}

/** Checked before it is stored or read back: plain hex colours, 0-100, widths 1-4; at most 60 entries. */
export function cleanLooks(raw: unknown): Looks | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Looks = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 60)) {
    if (k.length > 60 || !v || typeof v !== 'object') continue;
    const x = v as Record<string, unknown>, l: Look = {};
    if (typeof x.c === 'string' && /^#[0-9a-f]{6}$/i.test(x.c)) l.c = x.c.toLowerCase();
    if (typeof x.a === 'number' && x.a >= 0 && x.a <= 100) l.a = Math.round(x.a);
    if (x.w === 1 || x.w === 2 || x.w === 3 || x.w === 4) l.w = x.w;
    if (Object.keys(l).length) out[k] = l;
  }
  return Object.keys(out).length ? out : undefined;
}

/* ---- the CTT indicators' parts: key, label, the colour shown before it is changed ("" = the theme's) ---- */
export interface Part { key: string; label: string; def: string; width?: boolean }
export const LAYER_PARTS: Record<string, Part[]> = {
  clouds: [
    { key: 'c0u', label: '8/9 up', def: '#0361031a' }, { key: 'c0d', label: '8/9 down', def: '#880e4f1a' },
    { key: 'c1u', label: '5/12 up', def: '#4caf501a' }, { key: 'c1d', label: '5/12 down', def: '#f443361a' },
    { key: 'c2u', label: '34/50 up', def: '#2196f31a' }, { key: 'c2d', label: '34/50 down', def: '#ffb74d1a' },
  ],
  vol: [{ key: 'volU', label: 'Up volume', def: '#2962ff' }, { key: 'volD', label: 'Down volume', def: '#787b86' }, { key: 'volA', label: '20-bar average', def: 'rgba(34,197,94,0.85)', width: true }],
  or: [
    { key: 'orL', label: 'Opening range and yesterday', def: 'rgba(148,163,184,0.75)', width: true }, { key: 'orPH', label: 'Pre-market high', def: 'rgba(8,153,129,0.75)', width: true },
    { key: 'orPL', label: 'Pre-market low', def: 'rgba(242,54,69,0.75)', width: true }, { key: 'orA', label: 'ATR levels', def: 'rgba(179,157,219,0.75)', width: true },
    { key: 'orbU', label: 'ORB up dot', def: '#22d3ee' }, { key: 'orbD', label: 'ORB down dot', def: '#fb923c' },
  ],
  orb: [
    { key: 'orbH', label: '30-minute high and low', def: 'rgba(232,185,49,0.85)', width: true }, { key: 'orbM', label: 'Middle', def: 'rgba(232,185,49,0.45)', width: true },
    { key: 'orbTU', label: 'Up break and targets', def: 'rgba(61,220,151,0.75)', width: true }, { key: 'orbTD', label: 'Down break and targets', def: 'rgba(240,86,106,0.75)', width: true },
  ],
  range: [{ key: 'rng', label: 'Likely high and low', def: 'rgba(45,212,191,0.8)', width: true }],
  rmve: [{ key: 'rm1', label: 'Above zero, rising', def: '#3ddc97', width: true }, { key: 'rm2', label: 'Above zero, falling', def: '#5b7cfa' }, { key: 'rm3', label: 'Below zero, rising', def: '#e8b931' }, { key: 'rm4', label: 'Below zero, falling', def: '#f0566a' }],
  rmv: [{ key: 'rv1', label: 'Tight (20 or less)', def: '#d16bf7', width: true }, { key: 'rv2', label: 'Normal', def: '#5b9cf6' }, { key: 'rv3', label: 'Wide (70 or more)', def: '#f08a4b' }],
  brief: [{ key: 'brf', label: 'Levels', def: 'rgba(180,167,255,0.7)' }],
  bdrd: [
    { key: 'bd', label: 'Buy dots and levels', def: '#2b5bf9' }, { key: 'rd', label: 'Red dots and levels', def: '#ef4444' }, { key: 'glb', label: 'Weekly green line', def: 'rgba(34,197,94,0.85)' },
    { key: 'zR', label: 'Resistance zone', def: 'rgba(240,86,106,0.22)' }, { key: 'zS', label: 'Support zone', def: 'rgba(59,130,246,0.22)' },
  ],
};
