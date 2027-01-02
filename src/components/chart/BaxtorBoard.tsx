'use client';

/* components/chart/BaxtorBoard.tsx — draws what Baxtor was asked to show (lib/voice/board), over the chart until closed. Colours: the dataviz palette's
 * first six slots, in order, for stocks; TapeDeck's green and red only for up and down, always with the signed number. */
import React, { useState } from 'react';
import { Diagram, NoteLines, Pictures, Tasks, WebLinks } from './BaxtorPanels';
import { layout } from '@/lib/voice/diagram';
import { barDate } from '@/lib/barDate';
import { axis, timeWords, type Board, type Line, type Panel, type Row } from '@/lib/voice/board';

const DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23'], LIGHT = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];
const pct = (v: number | null, dp = 2) => (v == null ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(dp)}%`);
const usd = (v: number | null) => (v == null ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const big = (v: number | null) => (v == null ? '—' : v >= 1e9 ? `${(v / 1e9).toFixed(1)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}K` : String(v));
const tone = (v: number | null) => ({ color: v == null ? 'var(--muted)' : v >= 0 ? 'var(--up)' : 'var(--down)' });
const W = 860, H = 300, L = 8, R = 92, T = 10, B = 24;

function LineChart({ p, color }: { p: Panel; color: (t: string) => string }) {
  const [at, setAt] = useState<number | null>(null);
  const lines = p.lines as Line[], a = axis(lines), n = a.times.length, pad = (a.hi - a.lo) * 0.06, lo = a.lo - pad, hi = a.hi + pad;
  const x = (i: number) => L + (i / (n - 1)) * (W - L - R), y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B), val = (v: number) => (a.pct ? pct(v, 1) : usd(v));
  const last = (vals: (number | null)[], to = n - 1) => { for (let i = to; i >= 0; i--) if (vals[i] != null) return { i, v: vals[i] as number }; return null; };
  const ends = a.at.map(s => ({ t: s.t, ...last(s.vals)! })).map(e => ({ ...e, y: y(e.v) })).sort((m, k) => m.y - k.y);
  ends.forEach((e, i) => { if (i && e.y - ends[i - 1].y < 16) e.y = ends[i - 1].y + 16; });   // names never sit on each other
  const over = ends.length ? Math.max(0, ends[ends.length - 1].y - (H - B)) : 0;
  const d = (vals: (number | null)[]) => vals.map((v, i) => (v == null ? null : `${x(i).toFixed(1)},${y(v).toFixed(1)}`)).filter(Boolean).join('L');
  const ticks = [0, 1, 2, 3].map(i => a.lo + ((a.hi - a.lo) * i) / 3), marks = [0, 1, 2, 3, 4].map(i => Math.round((i / 4) * (n - 1)));
  const move = (e: React.PointerEvent<SVGSVGElement>) => { const b = e.currentTarget.getBoundingClientRect(), px = ((e.clientX - b.left) / b.width) * W; setAt(Math.max(0, Math.min(n - 1, Math.round(((px - L) / (W - L - R)) * (n - 1))))); };
  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full touch-none" role="img" aria-label={`${p.title}. ${lines.map(l => `${l.t} ${pct(l.chg, 1)}`).join(', ')}`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {ticks.map(v => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--line)" /><text x={L + 2} y={y(v) - 4} fontSize="11" fill="var(--muted)">{val(v)}</text></g>)}
        {a.pct && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="var(--faint)" />}
        {marks.map((i, k) => <text key={k} x={x(i)} y={H - 6} fontSize="11" fill="var(--muted)" textAnchor={k === 0 ? 'start' : k === 4 ? 'end' : 'middle'}>{timeWords(a.times[i], p.range!)}</text>)}
        {p.kind === 'area' && a.at.map(s => { const f = s.vals.findIndex(v => v != null), e = last(s.vals)!, base = y(a.pct ? 0 : lo); return <path key={s.t} d={`M${x(f)},${base}L${d(s.vals)}L${x(e.i)},${base}Z`} fill={color(s.t)} opacity={lines.length > 1 ? 0.12 : 0.2} />; })}
        {a.at.map(s => <path key={s.t} d={`M${d(s.vals)}`} fill="none" stroke={color(s.t)} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />)}
        {ends.map(e => <g key={e.t}><circle cx={x(e.i)} cy={y(e.v)} r="4" fill={color(e.t)} stroke="var(--panel)" strokeWidth="2" /><text x={W - R + 10} y={e.y - over + 4} fontSize="12" fill="var(--text)"><tspan fontWeight="600">{e.t}</tspan> {lines.length > 1 ? pct(e.v, 1) : ''}</text></g>)}
        {at != null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="var(--faint)" />}
      </svg>
      {at != null && (
        <div className="pointer-events-none absolute top-1 rounded-lg border border-[var(--line2)] bg-[var(--raise)] px-3 py-2 text-[12px] tabular-nums" style={x(at) > W / 2 ? { right: `${100 - (x(at) / W) * 100 + 1.5}%` } : { left: `${(x(at) / W) * 100 + 1.5}%` }}>
          <div className="text-[var(--muted)]">{timeWords(a.times[at], p.range!)}{p.range === '1D' || p.range === '5D' ? ' ET' : ''}</div>
          {a.at.map(s => { const v = last(s.vals, at); return <div key={s.t} className="flex items-center gap-2"><span className="h-2 w-2 rounded-full" style={{ background: color(s.t) }} /><b className="font-semibold">{s.t}</b><span className="ml-auto pl-4">{v ? val(v.v) : '—'}</span></div>; })}
        </div>
      )}
      {lines.length > 1 && <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px]">{lines.map(l => <span key={l.t} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full" style={{ background: color(l.t) }} /><b className="font-semibold">{l.t}</b><span className="tabular-nums text-[var(--muted)]">{usd(l.pts[l.pts.length - 1][1])} · {pct(l.chg, 1)}</span></span>)}</div>}
    </div>
  );
}
/** Candles with the shapes and nearest levels Baxtor is talking about. */
function Candles({ p }: { p: Panel }) {
  const { bars, lines, levels } = p.drawn!, n = bars.length, all = [...bars.flatMap(b => [b[2], b[3]])], span = Math.max(...all) - Math.min(...all), near = levels.filter(l => l.p < Math.max(...all) + span * 0.25 && l.p > Math.min(...all) - span * 0.25);
  const hi = Math.max(...all, ...near.map(l => l.p)) + span * 0.04, lo = Math.min(...all, ...near.map(l => l.p)) - span * 0.04, right = 190, x = (i: number) => L + ((i + 0.5) / n) * (W - L - right), y = (v: number) => T + ((hi - v) / (hi - lo)) * (H - T - B), w = Math.max(1.5, ((W - L - right) / n) * 0.65);
  const tags = near.map(l => ({ ...l, y: y(l.p) })).sort((a, b) => a.y - b.y); tags.forEach((e, i) => { if (i && e.y - tags[i - 1].y < 15) e.y = tags[i - 1].y + 15; });
  const when = (t: number) => (p.daily ? new Date(`${barDate(t)}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) : new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' })), names = [...new Set(lines.map(l => l.name))];
  return (
    <div>
      <svg data-baxtor-candles viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`${p.title}. ${names.join(', ') || 'No clear pattern'}`}>
        {near.map(l => <line key={l.name} x1={L} x2={W - right + 4} y1={y(l.p)} y2={y(l.p)} stroke="var(--faint)" strokeDasharray="4 4" />)}
        {tags.map(l => <text key={l.name} x={W - right + 10} y={l.y + 4} fontSize="11" fill="var(--muted)"><tspan fill="var(--text)" fontWeight="600">{usd(l.p)}</tspan> {l.name.length > 24 ? `${l.name.slice(0, 23)}…` : l.name}</text>)}
        {bars.map((b, i) => { const up = b[4] >= b[1], f = up ? '#338ced' : '#8b93a1'; return <g key={b[0]}><title>{`${when(b[0])}: open ${usd(b[1])}, high ${usd(b[2])}, low ${usd(b[3])}, close ${usd(b[4])}`}</title><line x1={x(i)} x2={x(i)} y1={y(b[2])} y2={y(b[3])} stroke={f} /><rect x={x(i) - w / 2} width={w} y={y(Math.max(b[1], b[4]))} height={Math.max(1, Math.abs(y(b[1]) - y(b[4])))} fill={f} /></g>; })}
        {lines.map((l, i) => <line key={i} x1={x(l.at[0])} y1={y(l.at[1])} x2={x(l.at[2])} y2={y(l.at[3])} stroke="#d28e05" strokeWidth="2" strokeLinecap="round" />)}
        {[0, 1, 2, 3].map(k => { const i = Math.round((k / 3) * (n - 1)); return <text key={k} x={x(i)} y={H - 6} fontSize="11" fill="var(--muted)" textAnchor={k === 0 ? 'start' : k === 3 ? 'end' : 'middle'}>{when(bars[i][0])}</text>; })}
      </svg>
      <div className="mt-1 text-[12px] text-[var(--muted)]">{names.length ? `Marked: ${names.join(', ')}` : 'No clear pattern right now'}</div>
    </div>
  );
}
function Bars({ rows }: { rows: Row[] }) {
  const top = Math.max(0.01, ...rows.map(r => Math.abs(r.chg ?? 0))), neg = rows.some(r => (r.chg ?? 0) < 0), pos = rows.some(r => (r.chg ?? 0) > 0), both = neg && pos;
  return (
    <div className="grid gap-1.5 text-[13px]">
      {rows.map(r => { const v = r.chg ?? 0, w = (Math.abs(v) / top) * (both ? 50 : 100); return (
        <div key={r.t} title={`${r.t} ${pct(r.chg)}${r.price == null ? '' : ` at ${usd(r.price)}`}`} className="grid grid-cols-[minmax(64px,auto)_1fr_72px] items-center gap-3">
          <b className="truncate font-semibold">{r.t}</b>
          <span className="relative h-4"><span className={`absolute inset-y-0 ${v >= 0 ? 'rounded-r' : 'rounded-l'}`} style={{ width: `${w}%`, background: v >= 0 ? 'var(--up)' : 'var(--down)', ...(v >= 0 ? { left: both ? '50%' : 0 } : { right: both ? '50%' : 0 }) }} /></span>
          <span className="text-right tabular-nums" style={tone(r.chg)}>{pct(r.chg)}</span>
        </div>); })}
    </div>
  );
}
const Numbers = ({ rows }: { rows: Row[] }) => (
  <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-3">
    {rows.map(r => <div key={r.t} className="rounded-lg bg-[var(--raise)] px-4 py-3"><div className="truncate text-[13px] text-[var(--muted)]">{r.t}</div><div className="text-[24px] font-semibold leading-tight">{r.price == null ? pct(r.chg) : usd(r.price)}</div>{r.price != null && <div className="text-[14px] tabular-nums" style={tone(r.chg)}>{pct(r.chg)}</div>}</div>)}
  </div>
);
function Table({ rows }: { rows: Row[] }) {
  const priced = rows.some(r => r.price != null), c = 'py-1.5 text-right font-normal';
  return (
    <table className="w-full text-[13px] tabular-nums">
      <thead><tr className="text-[12px] text-[var(--muted)]"><th className="py-1.5 text-left font-normal">Name</th>{priced && <th className={c}>Price</th>}<th className={c}>Today</th>{priced && <><th className={c}>Volume</th><th className={c}>High</th><th className={c}>Low</th></>}</tr></thead>
      <tbody>{rows.map(r => <tr key={r.t} className="border-t border-[var(--line)]"><td className="py-1.5 font-semibold">{r.t}</td>{priced && <td className={c}>{usd(r.price)}</td>}<td className={c} style={tone(r.chg)}>{pct(r.chg)}</td>{priced && <><td className={c}>{big(r.vol)}</td><td className={c}>{usd(r.hi)}</td><td className={c}>{usd(r.lo)}</td></>}</tr>)}</tbody>
    </table>
  );
}

/** `full`: it is the whole window (the Mac app), not a card over the chart. */
export default function BaxtorBoard({ board, light, onClose, onDrop, full = false }: { board: Board; light: boolean; full?: boolean; onClose: () => void; onDrop: (id: number) => void }) {
  const hues = light ? LIGHT : DARK, color = (t: string) => hues[board.slots[t]] ?? 'var(--muted)', many = board.panels.length > 1;
  const x = 'ml-auto h-7 w-7 shrink-0 text-[18px] leading-none text-[var(--muted)] hover:text-[var(--text)]';
  return (
    <section data-baxtor-board aria-label="Baxtor’s board" className={full ? 'pb-4 text-[var(--text)]' : `fixed left-1/2 top-14 z-40 max-h-[calc(100vh-280px)] max-w-[calc(100vw-24px)] -translate-x-1/2 overflow-y-auto rounded-xl border border-[var(--line2)] bg-[var(--panel)] text-[var(--text)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] ${many ? 'w-[1280px]' : 'w-[860px]'}`}>
      {many && !full && <div className="flex items-center px-5 pt-3 text-[13px] text-[var(--muted)]">{board.panels.length} panels<button type="button" onClick={onClose} className="ml-auto hover:text-[var(--text)]">Close all</button></div>}
      <div className={full ? (many ? 'grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(min(100%,520px),1fr))]' : 'mx-auto max-w-[1120px]') : many ? 'grid lg:grid-cols-2' : ''}>
        {board.panels.map(p => (
          <div key={p.id} className={`min-w-0 p-5 ${p.links && layout(p.links).w > 600 ? 'col-span-full' : ''} ${full ? 'rounded-xl border border-[var(--line)] bg-[var(--panel)]' : ''}`}>
            <div className="mb-3 flex items-center gap-3">
              <h3 className="min-w-0 truncate text-[16px] font-semibold">{p.title}</h3>
              {(p.lines || p.rows || p.drawn) && <span className="shrink-0 text-[12px] text-[var(--muted)]">as of {new Date(p.at).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' })} ET</span>}
              <button type="button" onClick={() => (many ? onDrop(p.id) : onClose())} aria-label={`Close ${p.title}`} className={x}>×</button>
            </div>
            {p.kind === 'tasks' ? <Tasks /> : p.drawn ? <Candles p={p} /> : p.links ? <Diagram links={p.links} title={p.title} /> : p.pics ? <Pictures pics={p.pics} /> : p.text ? <><NoteLines text={p.text} />{p.web?.length ? <div className="mt-4"><WebLinks web={p.web} /></div> : null}</> : p.lines ? <LineChart p={p} color={color} /> : p.kind === 'bars' ? <Bars rows={p.rows!} /> : p.kind === 'numbers' ? <Numbers rows={p.rows!} /> : <Table rows={p.rows!} />}
          </div>
        ))}
      </div>
    </section>
  );
}
