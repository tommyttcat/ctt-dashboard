// app/api/admin/chart/phone-setup/route.ts — the phone chart's indicators, synced from the desktop (owner, 4 Dec 2026:
// "Yes, sync them"). Admin cookie only.
//
// GET → { sets: [{ sym, tf, studies, look, toggles }], at } (older saves: one { studies, look, toggles }), or {} when
//       nothing is saved yet (the phone then keeps its built-in SOXL set)
// PUT { sets } → saves every desktop chart's set (owner, 15 Dec 2026: "make the indicators match on the phone that TD has");
//       the phone uses the one for the ticker it shows. PUT { studies, look, toggles } (one set) still works.
//
// One KV key (chart_phone_setup_v1), about 3.5 KB with 5 charts (measured 15 Dec 2026; was 525 B with one). Cost: 1 KV
// read each time the phone app opens or comes back to the front; 1 KV write when the desktop's charts change (indicators
// or tickers), after 20 s with no change, and none when they match the last send. Admin-only, so flat in subscribers.

import { NextResponse, type NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { kv } from '@vercel/kv';
import { verifySession, SESSION_COOKIE } from '@/lib/auth';
import { studyById } from '@/lib/chart/studies';
import { cleanLooks, type Looks } from '@/lib/chart/look';

export const dynamic = 'force-dynamic';

const KEY = 'chart_phone_setup_v1';
const MAX_STUDIES = 30;
const NO_STORE = { 'Cache-Control': 'no-store' };
const MAX_SETS = 12;
const TOGGLE_KEYS = ['clouds', 'or', 'rmve', 'rmv', 'brief', 'vol', 'bdrd', 'vpci'];
const OPTIONAL_TOGGLES: Record<string, boolean> = { gaps: true, amd: true, bounce: true, closeBreak: true, imbLean: true, book: true };   // layers added later: a chart saved before them has no setting

type Input = number | string | boolean;
interface Study { uid: string; id: string; inputs: Record<string, Input>; hidden?: boolean; look?: Looks }

async function admin() {
  const session = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return !!session?.isAdmin;
}
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// Same checks as the layouts route (app/api/admin/chart/layouts).
function cleanStudy(raw: unknown): Study | null {
  if (!isObj(raw)) return null;
  const id = String(raw.id ?? ''), uid = String(raw.uid ?? '');
  if (!studyById(id) || !/^[a-z0-9-]{1,20}$/i.test(uid) || !isObj(raw.inputs)) return null;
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

export async function GET() {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  return NextResponse.json((await kv.get(KEY)) ?? {}, { headers: NO_STORE });
}

export async function PUT(req: NextRequest) {
  if (!(await admin())) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: NO_STORE });
  const bad = (error: string) => NextResponse.json({ error }, { status: 400, headers: NO_STORE });
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return bad('body looks wrong');
  const raw = Array.isArray(body.sets) ? body.sets : [body];
  if (!raw.length || raw.length > MAX_SETS) return bad('sets look wrong');
  const sets: ReturnType<typeof cleanSet>[] = [];
  for (const r of raw) { const c = cleanSet(r); if (typeof c === 'string') return bad(c); sets.push(c); }
  const next = { sets, at: Date.now() };
  await kv.set(KEY, next);
  console.log(`[chart/phone-setup] saved ${sets.length} chart${sets.length === 1 ? '' : 's'}`);
  return NextResponse.json(next, { headers: NO_STORE });
}

/** One chart's set: its ticker and timeframe (blank for an old one-set save), indicators, colours and CTT layers. */
function cleanSet(r: unknown) {
  if (!isObj(r) || !Array.isArray(r.studies) || r.studies.length > MAX_STUDIES) return 'studies look wrong';
  const studies: Study[] = [];
  for (const s of r.studies) { const c = cleanStudy(s); if (!c) return 'a study looks wrong'; studies.push(c); }
  const t = isObj(r.toggles) ? r.toggles : null;
  if (!t || !TOGGLE_KEYS.every(k => typeof t[k] === 'boolean')) return 'toggles look wrong';
  const toggles = { ...Object.fromEntries(TOGGLE_KEYS.map(k => [k, t[k] as boolean])), ...Object.fromEntries(Object.entries(OPTIONAL_TOGGLES).map(([k, d]) => [k, typeof t[k] === 'boolean' ? t[k] as boolean : d])) };
  const sym = typeof r.sym === 'string' && /^[A-Z0-9.^$:=\-]{1,15}$/i.test(r.sym) ? r.sym.toUpperCase() : '';
  const tf = typeof r.tf === 'string' && /^[0-9]{0,3}[mDWM]$/.test(r.tf) ? r.tf : '';
  return { sym, tf, studies, look: cleanLooks(r.look) ?? {}, toggles };
}
