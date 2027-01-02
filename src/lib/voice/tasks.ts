/* lib/voice/tasks.ts — the owner's to-do board, worked by voice or by hand (owner, 2 Jan 2027: "do what the video showed"). Kept on this computer only;
 * it reaches Google when Baxtor is asked about it. No server, no database. */
import type { Store } from './memory';
export const COLUMNS = ['to do', 'doing', 'done'] as const;
export type Column = (typeof COLUMNS)[number];
export interface Task { id: string; text: string; in: Column; at: number }
const KEY = 'baxtor_tasks_v1', MAX = 60, words = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 1 && !/^(the|my|to|task|and|a)$/.test(w));
export const columnOf = (v: unknown): Column | null => { const s = String(v ?? '').toLowerCase(); return /done|finish|complete/.test(s) ? 'done' : /doing|progress|start|work/.test(s) ? 'doing' : /to ?-?do|back|later|not/.test(s) ? 'to do' : null; };
export function taskStore(store: () => Store | null, now = () => Date.now()) {
  let all: Task[] | null = null, n = 0;
  const subs = new Set<() => void>();
  const get = (): Task[] => { if (!all) try { const j = JSON.parse(store()?.getItem(KEY) || '[]'); all = (Array.isArray(j) ? j : []).filter((t: Task) => t && typeof t.text === 'string' && COLUMNS.includes(t.in)); } catch { all = []; } return all; };
  const put = (t: Task[]) => { all = t; try { store()?.setItem(KEY, JSON.stringify(t)); } catch { /* storage off */ } subs.forEach(f => f()); };
  return {
    get, subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    add: (text: string, to: Column = 'to do'): Task => {
      const t = text.replace(/\s+/g, ' ').trim().slice(0, 160);
      if (!t) throw new Error('There was no task to add');
      const keep = get().length >= MAX ? get().filter(x => x.in !== 'done') : get();   // the finished ones make room
      if (keep.length >= MAX) throw new Error(`The board holds ${MAX} tasks and is full`);
      const x: Task = { id: `${now()}-${n++}`, text: t, in: to, at: now() };
      put([...keep, x]); return x;
    },
    /** Tasks with all the words said; never everything by accident. */
    find: (about: string) => { const w = words(about); return w.length ? get().filter(t => w.every(x => t.text.toLowerCase().includes(x))) : []; },
    move: (id: string, to: Column) => put(get().map(t => (t.id === id ? { ...t, in: to } : t))),
    drop: (id: string) => put(get().filter(t => t.id !== id)),
  };
}
export type TaskStore = ReturnType<typeof taskStore>;
export const browserTasks = taskStore(() => (typeof window === 'undefined' ? null : window.localStorage));
