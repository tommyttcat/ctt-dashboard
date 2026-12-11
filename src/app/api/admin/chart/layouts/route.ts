// app/api/admin/chart/layouts/route.ts — named multi-chart layouts for the CTT chart. Admin cookie only.
//
// GET → { layouts }
// POST { name, layout } → saves the layout under that name (replaces one with the same name)
// DELETE ?name=… → removes one
//
// A layout is { name, grid, panes: {sym, tf, studies?, toggles?, look?}[] (each chart's own indicators and colours, 3 Dec 2026), linkSymbol, linkTf, toggles, studies, chartType };
// at most 30, names up to 40 characters. Everything is validated before it is stored.
//
// Stored in one KV key (chart_layouts_v1). Cost: 1 KV read per GET (the chart reads it only when the
// layout menu is first opened); 1 read + 1 write per save / delete. Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { studyById } from '@/lib/chart/studies';
import { cleanLooks, type Looks } from '@/lib/chart/look';

export const dynamic = 'force-dynamic';

const KEY = 'chart_layouts_v1';
const MAX_LAYOUTS = 30;
const MAX_NAME = 40;
const MAX_STUDIES = 30;
const NO_STORE = { 'Cache-Control': 'no-store' };
const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
// Kept in step with components/chart/CttChart.tsx and ChartPane.tsx.
const GRID_N: Record<string, number> = { '1': 1, '2h': 2, '2v': 2, '3': 3, '3c': 3, '4': 4, '4c': 4, '2+1': 3, '2+2': 4, '2+3': 5, '2+4': 6, '6': 6, '1+1': 2, '1+2': 3, '1+3': 4, '1+4': 5 };
const TFS = ['1m', '3m', '5m', '15m', '45m', '65m', 'D', 'W'];
const OLD_TF: Record<string, string> = { '1h': '65m' };   // timeframes the chart no longer offers (30 Nov 2026; 1m back 11 Dec)
const CHART_TYPES = ['candles', 'hollow', 'ha', 'bars', 'line', 'area', 'baseline'];
const TOGGLE_DEFAULTS: Record<string, boolean> = { clouds: true, or: true, rmve: true, rmv: false, brief: true, vol: true, bdrd: true, vpci: true, gaps: true };

type Input = number | string | boolean;
interface Study { uid: string; id: string; inputs: Record<string, Input>; hidden?: boolean; look?: Looks }
interface Layout {
  name: string; grid: string; panes: { sym: string; tf: string; studies?: Study[]; toggles?: Record<string, boolean>; look?: Looks }[]; linkSymbol: boolean; linkTf: boolean;
  toggles: Record<string, boolean>; studies: Study[]; chartType: string;
}
interface Store { layouts: Layout[] }

async function admin() {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return !!session?.isAdmin;
}
const load = async (): Promise<Store> => {
  const s = await kv.get<Store>(KEY);
  return { layouts: Array.isArray(s?.layouts) ? s!.layouts : [] };
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const cleanName = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();

function cleanStudy(raw: unknown): Study | null {
  if (!isObj(raw)) return null;
  const id = String(raw.id ?? ''), uid = String(raw.uid ?? '');
  if (!studyById(id) || !/^[a-z0-9]{1,20}$/i.test(uid) || !isObj(raw.inputs)) return null;
  const entries = Object.entries(raw.inputs);
  if (entries.length > 40) return null;
  const inputs: Record<string, Input> = {};
  for (const [k, v] of entries) {
    if (k.length > 40) return null;
    if (typeof v === 'boolean') inputs[k] = v;
    else if (typeof v === 'number' && Number.isFinite(v)) inputs[k] = v;
    else if (typeof v === 'string' && v.length <= 60) inputs[k] = v;
    else return null;
  }
  const look = cleanLooks(raw.look);
  return { uid, id, inputs, ...(raw.hidden === true ? { hidden: true } : {}), ...(look ? { look } : {}) };
}
function cleanStudies(raw: unknown): Study[] | null {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length > MAX_STUDIES) return null;
  const out: Study[] = [];
  for (const s of list) { const c = cleanStudy(s); if (!c) return null; out.push(c); }
  return out;
}
const cleanToggles = (raw: unknown) => { const t = isObj(raw) ? raw : {}; return Object.fromEntries(Object.entries(TOGGLE_DEFAULTS).map(([k, d]) => [k, typeof t[k] === 'boolean' ? (t[k] as boolean) : d])); };

/** The layout, checked and normalised; null when anything is wrong. */
function cleanLayout(name: string, raw: unknown): Layout | null {
  if (!isObj(raw)) return null;
  const grid = String(raw.grid ?? '');
  const n = GRID_N[grid];
  if (!n || !Array.isArray(raw.panes) || raw.panes.length !== n) return null;
  const panes: Layout['panes'] = [];
  for (const p of raw.panes) {
    if (!isObj(p)) return null;
    const sym = String(p.sym ?? '').trim().toUpperCase(), tf0 = String(p.tf ?? ''), tf = OLD_TF[tf0] ?? tf0;
    if (!TICKER.test(sym) || !TFS.includes(tf)) return null;
    const studies = p.studies === undefined ? undefined : cleanStudies(p.studies), look = cleanLooks(p.look);
    if (studies === null) return null;
    panes.push({ sym, tf, ...(studies ? { studies } : {}), ...(isObj(p.toggles) ? { toggles: cleanToggles(p.toggles) } : {}), ...(look ? { look } : {}) });
  }
  const chartType = String(raw.chartType ?? '');
  if (!CHART_TYPES.includes(chartType)) return null;
  const toggles = cleanToggles(raw.toggles), studies = cleanStudies(raw.studies);
  if (!studies) return null;
  return { name, grid, panes, linkSymbol: raw.linkSymbol === true, linkTf: raw.linkTf === true, toggles, studies, chartType };
}

export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return NextResponse.json(await load(), { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null) as { name?: unknown; layout?: unknown } | null;
  const name = cleanName(body?.name);
  if (!name || name.length > MAX_NAME) return NextResponse.json({ error: `name must be 1–${MAX_NAME} characters` }, { status: 400 });
  const layout = cleanLayout(name, body?.layout);
  if (!layout) return NextResponse.json({ error: 'layout looks wrong' }, { status: 400 });
  const store = await load();
  const i = store.layouts.findIndex(l => l.name === name);
  if (i >= 0) store.layouts[i] = layout;
  else {
    if (store.layouts.length >= MAX_LAYOUTS) return NextResponse.json({ error: `at most ${MAX_LAYOUTS} layouts — delete one first` }, { status: 400 });
    store.layouts.push(layout);
  }
  await kv.set(KEY, store);
  return NextResponse.json(store, { headers: NO_STORE });
}

export async function DELETE(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const name = cleanName(req.nextUrl.searchParams.get('name'));
  if (!name || name.length > MAX_NAME) return NextResponse.json({ error: 'name looks wrong' }, { status: 400 });
  const store = await load();
  const next = { layouts: store.layouts.filter(l => l.name !== name) };
  await kv.set(KEY, next);
  return NextResponse.json(next, { headers: NO_STORE });
}
