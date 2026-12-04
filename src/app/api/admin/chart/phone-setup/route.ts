// app/api/admin/chart/phone-setup/route.ts — the phone chart's indicators, synced from the desktop (owner, 4 Dec 2026:
// "Yes, sync them"). Admin cookie only.
//
// GET → { studies, look, toggles, at } or {} when nothing is saved yet (the phone then keeps its built-in SOXL set)
// PUT { studies, look, toggles } → saves them. The desktop sends the set of whichever chart's indicators were last changed.
//
// One KV key (chart_phone_setup_v1), about 1 KB. Cost: 1 KV read each time the phone app opens or comes back to the
// front; 1 KV write per desktop indicator change (the desktop waits 2 s so a burst of edits is one write). Admin-only,
// so flat in subscribers.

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
const TOGGLE_KEYS = ['clouds', 'or', 'rmve', 'rmv', 'brief', 'vol', 'bdrd', 'vpci'];
const OPTIONAL_TOGGLES: Record<string, boolean> = { gaps: true };   // layers added later: a chart saved before them has no setting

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
  const body = await req.json().catch(() => null) as { studies?: unknown; look?: unknown; toggles?: unknown } | null;
  if (!body || !Array.isArray(body.studies) || body.studies.length > MAX_STUDIES) return bad('studies look wrong');
  const studies: Study[] = [];
  for (const s of body.studies) { const c = cleanStudy(s); if (!c) return bad('a study looks wrong'); studies.push(c); }
  const t = isObj(body.toggles) ? body.toggles : null;
  if (!t || !TOGGLE_KEYS.every(k => typeof t[k] === 'boolean')) return bad('toggles look wrong');
  const toggles = { ...Object.fromEntries(TOGGLE_KEYS.map(k => [k, t[k] as boolean])), ...Object.fromEntries(Object.entries(OPTIONAL_TOGGLES).map(([k, d]) => [k, typeof t[k] === 'boolean' ? t[k] as boolean : d])) };
  const next = { studies, look: cleanLooks(body.look) ?? {}, toggles, at: Date.now() };
  await kv.set(KEY, next);
  console.log(`[chart/phone-setup] saved ${studies.length} studies`);
  return NextResponse.json(next, { headers: NO_STORE });
}
