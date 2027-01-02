/* lib/voice/when.ts — "tomorrow at 3", as Google's voice hands it over, to a moment on the user's own clock. Pure. */
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
export interface When { at: number; allDay: boolean }
/** null: no day, time or minutes were given. Throws, in words for the voice, when it makes no sense or is already past. */
export function whenOf(a: { day?: unknown; time?: unknown; inMinutes?: unknown }, now = Date.now()): When | null {
  const day = String(a.day ?? '').trim().toLowerCase(), time = String(a.time ?? '').trim(), mins = Number(a.inMinutes);
  if (String(a.inMinutes ?? '').trim()) { if (!Number.isFinite(mins) || mins <= 0 || mins > 525_600) throw new Error('That many minutes makes no sense. Ask again'); return { at: now + Math.round(mins) * 60_000, allDay: false }; }
  if (!day && !time) return null;
  const t = time ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time) : null;
  if (time && !t) throw new Error('Give the time as HH:MM on a 24-hour clock');
  const d = new Date(now), set = () => { if (t) d.setHours(Number(t[1]), Number(t[2]), 0, 0); else d.setHours(0, 0, 0, 0); return d.getTime(); }, iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day), wd = DAYS.indexOf(day);
  if (day === 'tomorrow') d.setDate(d.getDate() + 1);
  else if (wd >= 0) { d.setDate(d.getDate() + ((wd - d.getDay() + 7) % 7)); if (t && set() <= now) d.setDate(d.getDate() + 7); }
  else if (iso) { const [y, m, n] = iso.slice(1).map(Number); d.setFullYear(y, m - 1, n); if (d.getMonth() !== m - 1 || d.getDate() !== n) throw new Error('There is no such date'); }
  else if (!day) { if (set() <= now) d.setDate(d.getDate() + 1); }
  else if (day !== 'today') throw new Error('Give the day as today, tomorrow, a weekday or YYYY-MM-DD');
  const at = set(), today = new Date(now); today.setHours(0, 0, 0, 0);
  if (t ? at <= now : at < today.getTime()) throw new Error('That time has already passed. Ask which day they mean');
  return { at, allDay: !t };
}
