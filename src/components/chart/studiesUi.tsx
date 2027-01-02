'use client';

/* components/chart/studiesUi.tsx — the CTT chart's indicator library: instances, the add dialog,
 * the settings dialog and the drawing of a study's plots (lib/chart/studies holds the maths).
 *
 * An instance is { uid, id, inputs, hidden }; the same study can be added more than once
 * (two moving averages). Instances are kept in this browser (localStorage), not in KV.
 */

import React, { useMemo, useState } from 'react';
import {
  HistogramSeries, LineSeries, LineStyle, createSeriesMarkers,
  type IChartApi, type ISeriesApi, type UTCTimestamp,
} from 'lightweight-charts';
import { STUDIES, studyById, defaultInputs, maLenKey, maLines, savedInputs, type StudyDef, type StudyOutput } from '@/lib/chart/studies';
import type { Bar } from '@/lib/chart/indicators';
import { fixtureIntraday } from '@/lib/chart/fixture';
import { parseColor, restyle, type Look, type Looks, type Part } from '@/lib/chart/look';
import { ShapesPrimitive } from './primitives';
import ColorBox from './ColorBox';

export interface StudyInst { uid: string; id: string; inputs: Record<string, number | string | boolean>; hidden?: boolean; look?: Looks }

/** A second, third … moving average of the same kind comes with the next usual length and its own colour (one line of it on). */
const MA_LENS = [20, 50, 200, 9, 100, 10, 21], MA_COLORS = ['#5b8def', '#c9667a', '#2f9e8f', '#8e7cc3', '#d98a3d', '#d4a72c', '#7d8ba1'];
export function newInst(def: StudyDef, have: StudyInst[] = []): StudyInst {
  const inst: StudyInst = { uid: Math.random().toString(36).slice(2, 10), id: def.id, inputs: defaultInputs(def) };
  const same = have.filter(x => x.id === def.id);
  if (def.category === 'Moving averages' && same.length && def.plots[0]) {
    if (maLines(def, inst.inputs)) Object.assign(inst.inputs, { on2: false, on3: false, on4: false });
    const used = new Set(same.flatMap(x => maLines(def, savedInputs(def, x.inputs))?.map(([, n]) => n) ?? [Number(x.inputs.len ?? 20)])), colors = new Set(same.flatMap(x => x.look?.[def.plots[0].key]?.c ?? []));
    inst.inputs.len = MA_LENS.find(n => !used.has(n)) ?? inst.inputs.len;
    inst.look = { [def.plots[0].key]: { c: MA_COLORS.find(c => !colors.has(c) && c !== def.plots[0].color) ?? MA_COLORS[same.length % MA_COLORS.length] } };
  }
  return inst;
}

/** "RSI 14", "EMA 20 close": the legend label, from the numeric / source inputs. */
export function instLabel(inst: StudyInst): string {
  const def = studyById(inst.id);
  if (!def) return inst.id;
  const ma = maLines(def, savedInputs(def, inst.inputs));
  if (ma) return [def.short, ...ma.map(([, n]) => n), ...(inst.inputs.src && inst.inputs.src !== 'close' ? [inst.inputs.src] : [])].join(' ');
  const args = def.inputs.filter(i => i.type !== 'bool' && i.type !== 'select').map(i => String(inst.inputs[i.key] ?? i.default));
  return `${def.short}${args.length ? ' ' + args.join(' ') : ''}`;
}

export function computeInst(inst: StudyInst, bars: Bar[]): StudyOutput | null {
  const def = studyById(inst.id);
  if (!def || inst.hidden) return null;
  try { return def.compute(bars, savedInputs(def, inst.inputs)); } catch { return null; }
}

/** Draws one study instance. Returns the series it added (so the page can remove them) and the
 *  pane index it used (`pane` advances only for non-overlay studies). */
export function drawStudy(
  chart: IChartApi, inst: StudyInst, out: StudyOutput, times: number[], pane: number,
  light: boolean,
): { series: ISeriesApi<'Line' | 'Histogram'>[]; usedPane: boolean; tips: { t: number; tip: string }[] } {
  const def = studyById(inst.id)!;
  const p = def.overlay ? 0 : pane;
  const series: ISeriesApi<'Line' | 'Histogram'>[] = [];
  const fmtPrice = def.overlay ? undefined : { type: 'price' as const, precision: 2, minMove: 0.01 };
  const look = inst.look ?? {};
  for (const plot of def.plots) {
    const vals = out.series[plot.key], lk = look[plot.key];
    if (!vals) continue;
    const barColor = (c: string) => restyle(c, look[`${plot.key}|${c}`] ?? (lk?.a != null ? { a: lk.a } : undefined));
    const cols = out.colors?.[plot.key];
    const data = times.flatMap((t, i) => {
      const v = vals[i];
      if (v == null || !Number.isFinite(v)) return [];
      // A segment takes the colour of the point it leaves from, so a clear last point hides the bridge over a hole.
      const c = plot.gaps && i + 1 < times.length && vals[i + 1] == null ? 'rgba(0,0,0,0)' : cols?.[i] && barColor(cols[i]!);
      return [c ? { time: t as UTCTimestamp, value: v, color: c } : { time: t as UTCTimestamp, value: v }];
    });
    if (plot.kind === 'histogram') {
      const h = chart.addSeries(HistogramSeries, { color: restyle(plot.color, lk), priceLineVisible: false, lastValueVisible: false, ...(fmtPrice ? { priceFormat: fmtPrice } : {}) }, p);
      h.setData(data);
      series.push(h);
    } else {
      const dots = plot.kind === 'dots';
      const l = chart.addSeries(LineSeries, {
        color: restyle(lk?.c == null && light && plot.color === '#ffffff' ? '#0f172a' : lk?.c == null && light && plot.color.startsWith('rgba(255,255,255,') ? plot.color.replace('rgba(255,255,255,', 'rgba(15,23,42,') : plot.color, lk), lineWidth: lk?.w ?? plot.width ?? 1, priceLineVisible: false, lastValueVisible: !def.overlay,
        crosshairMarkerVisible: !dots, lineVisible: !dots, pointMarkersVisible: dots, pointMarkersRadius: dots ? 1.6 : undefined,
        ...(fmtPrice ? { priceFormat: fmtPrice } : {}),
      }, p);
      l.setData(data);
      series.push(l);
    }
  }
  const host = series[0];
  if (host) {
    for (const lv of def.levels ?? []) {
      host.createPriceLine({ price: lv.value, color: light ? 'rgba(15,23,42,0.25)' : 'rgba(226,232,240,0.22)', lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
    }
    if (def.fills?.length) {
      const prim = new ShapesPrimitive('bottom');
      host.attachPrimitive(prim);
      prim.set(def.fills.map(f => {
        const a = out.series[f.a], b = out.series[f.b];
        return { kind: 'band' as const, pts: times.flatMap((t, i) => (a?.[i] == null || b?.[i] == null ? [] : [{ t, a: a[i] as number, b: b[i] as number, color: restyle(f.color, look[`fill:${f.a}:${f.b}`]) }])) };
      }));
    }
  }
  // Signal marks (e.g. the 3/10's Anti triangles) on the study's own series, with their hovers.
  const tips: { t: number; tip: string }[] = [];
  const markHost = series[series.length - 1] ?? host;
  if (out.marks?.length && markHost) {
    const vals = out.series[def.plots[def.plots.length - 1].key];
    createSeriesMarkers(markHost, out.marks.filter(m => times[m.i] != null && vals?.[m.i] != null).map(m => ({
      time: times[m.i] as UTCTimestamp, position: 'atPriceMiddle' as const, price: vals![m.i] as number,
      shape: m.dir === 'up' ? 'arrowUp' as const : 'arrowDown' as const, color: m.dir === 'up' ? '#22c55e' : '#ef4444', size: 0.8,
    })));
    for (const m of out.marks) if (times[m.i] != null) tips.push({ t: times[m.i], tip: m.tip });
  }
  // Text marks on the price chart (the MACD Crossover's +), on a hidden line on the candles' price scale.
  if (out.glyphs?.length) {
    const gl = out.glyphs.filter(g => times[g.i] != null);
    const carrier = chart.addSeries(LineSeries, { color: 'rgba(0,0,0,0)', lineVisible: false, pointMarkersVisible: false, crosshairMarkerVisible: false, lastValueVisible: false, priceLineVisible: false }, 0);
    carrier.setData([...new Map(gl.map(g => [times[g.i], { time: times[g.i] as UTCTimestamp, value: g.p }])).values()].sort((x, y) => (x.time as number) - (y.time as number)));
    const prim = new ShapesPrimitive('top');
    carrier.attachPrimitive(prim);
    // Past the BD / RD dot that can sit on the same bar (owner, 10 Dec 2026: "the cross is covering the blue dot").
    prim.set(gl.map(g => ({ kind: 'glyph' as const, t: times[g.i], p: g.p, text: g.text, color: restyle(g.color, look[g.below ? 'up' : 'down']), below: g.below, gap: 'marker' as const })));
    for (const g of gl) tips.push({ t: times[g.i], tip: g.tip });
    series.push(carrier);
  }
  return { series, usedPane: !def.overlay, tips };
}

/** The last value of each plot, for the legend. */
export function lastValues(inst: StudyInst, out: StudyOutput | null, idx: number): { color: string; v: number }[] {
  const def = studyById(inst.id);
  if (!def || !out) return [];
  return def.plots.flatMap(p => {
    const v = out.series[p.key]?.[idx];
    return v == null || !Number.isFinite(v) ? [] : [{ color: ((c?: string | null) => (c ? restyle(c, inst.look?.[`${p.key}|${c}`]) : restyle(p.color, inst.look?.[p.key])))(out.colors?.[p.key]?.[idx]), v }];
  });
}

/* ---- dialogs -------------------------------------------------------------------------------- */

const shell = 'fixed inset-0 z-[90] grid place-items-center bg-black/45 backdrop-blur-[2px]';
const card = 'w-[min(560px,94vw)] max-h-[80vh] flex flex-col rounded-2xl border border-[var(--line2)] bg-[var(--panel)] text-[var(--text)] shadow-[0_40px_120px_-20px_rgba(0,0,0,0.7)] overflow-hidden';

export interface CttLayer { key: string; name: string; desc: string; on: boolean }

export function IndicatorDialog({ onClose, onAdd, ctt, onToggleCtt, onLook, chart, have, onEveryChart }: {
  onClose: () => void; onAdd: (def: StudyDef) => void; ctt: CttLayer[]; onToggleCtt: (key: string) => void;
  /** A CTT indicator's colours; undefined for one without any. */ onLook: (key: string) => (() => void) | undefined;
  /** "SOXL 3m": the chart these belong to. */ chart: string;
  have: StudyInst[]; onEveryChart?: () => void;
}) {
  const n = (id: string) => have.filter(x => x.id === id).length;
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('CTT');
  const cats = useMemo(() => ['CTT', ...Array.from(new Set(STUDIES.map(s => s.category))).filter(c => c !== 'CTT')], []);
  const list = STUDIES.filter(s => (q ? (s.name + ' ' + s.short).toLowerCase().includes(q.toLowerCase()) : s.category === cat));
  return (
    <div className={shell} onClick={onClose}>
      <div className={card} onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-5 h-14 border-b border-[var(--line)]">
          <span className="text-[15px] font-semibold">Indicators <span className="font-normal text-[var(--muted)]">· {chart} only</span></span>
          {onEveryChart && <button onClick={onEveryChart} title="Copies this chart’s indicators, settings and colors to every chart in this tab" className="h-8 px-2.5 rounded-lg text-[12px] text-[var(--accent)] hover:bg-[var(--raise)]">Use on every chart</button>}
          <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Search"
            className="ml-auto w-48 h-8 rounded-lg bg-[var(--raise)] px-3 text-[13px] outline-none placeholder:text-[var(--faint)]" />
          <button onClick={onClose} className="h-8 px-3 rounded-lg text-[12px] text-[var(--muted)] hover:bg-[var(--raise)]">Close</button>
        </div>
        <div className="flex min-h-0 flex-1">
          {!q && (
            <div className="w-40 shrink-0 border-r border-[var(--line)] py-2">
              {cats.map(c => (
                <button key={c} onClick={() => setCat(c)} className={`w-full text-left px-4 py-1.5 text-[13px] ${cat === c ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--muted)] hover:text-[var(--text)]'}`}>{c}</button>
              ))}
            </div>
          )}
          <div className="flex-1 overflow-y-auto py-2">
            {!q && cat === 'CTT' && STUDIES.filter(s => s.category === 'CTT').map(s => (
              <button key={s.id} onClick={() => onAdd(s)} className="w-full flex items-center gap-3 px-5 py-2.5 text-left hover:bg-[var(--raise)] group">
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-medium">{s.name}</span>
                  <span className="block text-[11px] text-[var(--muted)]">{s.short} · {s.overlay ? 'on price' : 'own pane'} · click to add</span>
                </span>
                <span className="text-[12px] text-[var(--accent)] opacity-0 group-hover:opacity-100">Add</span>
              </button>
            ))}
            {!q && cat === 'CTT' ? ctt.map(l => (
              <div key={l.key} className="flex items-center hover:bg-[var(--raise)]">
              {onLook(l.key) && <button onClick={onLook(l.key)} className="order-last mr-4 h-7 px-2 rounded-lg text-[11px] text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]">Colors</button>}
              <button onClick={() => onToggleCtt(l.key)} className="flex min-w-0 flex-1 items-center gap-3 pl-5 pr-2 py-2.5 text-left">
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-medium">{l.name}</span>
                  <span className="block text-[11px] text-[var(--muted)] truncate">{l.desc}</span>
                </span>
                <span className={`relative w-8 h-[18px] rounded-full ${l.on ? 'bg-[var(--accent)]' : 'bg-[var(--line2)]'}`}>
                  <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-[left] ${l.on ? 'left-[16px]' : 'left-[2px]'}`} />
                </span>
              </button>
              </div>
            )) : list.map(s => (
              <button key={s.id} onClick={() => onAdd(s)} className="w-full flex items-center gap-3 px-5 py-2.5 text-left hover:bg-[var(--raise)] group">
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-medium">{s.name}</span>
                  <span className="block text-[11px] text-[var(--muted)]">{s.short} · {s.overlay ? 'on price' : 'own pane'}{n(s.id) ? ` · ${n(s.id)} on this chart` : ''}</span>
                </span>
                <span className="text-[12px] text-[var(--accent)] opacity-0 group-hover:opacity-100">Add</span>
              </button>
            ))}
            {q && list.length === 0 && <p className="px-5 py-3 text-[13px] text-[var(--muted)]">No indicator matches “{q}”.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}

/** What a study paints, with the colour each part starts with: its lines, every colour of a line that changes colour, its fills. */
function partsOf(inst: StudyInst): Part[] {
  const def = studyById(inst.id)!;
  let out: StudyOutput | null = null;
  try { out = def.compute(fixtureIntraday('SPY', 5), savedInputs(def, inst.inputs)); } catch { /* lines only */ }
  const parts: Part[] = [];
  for (const pl of def.plots) {
    const colors = [...new Set((out?.colors?.[pl.key] ?? []).filter((c): c is string => !!c))].slice(0, 8);
    if (colors.length > 1) colors.forEach((c, k) => parts.push({ key: `${pl.key}|${c}`, label: `${pl.label} ${k + 1}`, def: c, width: k === 0 && pl.kind !== 'histogram' }));
    else parts.push({ key: pl.key, label: pl.label, def: colors[0] ?? pl.color, width: pl.kind !== 'histogram' });
  }
  for (const f of def.fills ?? []) parts.push({ key: `fill:${f.a}:${f.b}`, label: 'Fill', def: f.color });
  return parts;
}

/** Colour, transparency and (for lines) width of each part. */
export function LookRows({ parts, looks, onChange, defaultWidth = 1, lead }: { parts: Part[]; looks: Looks; onChange: (l: Looks) => void; defaultWidth?: number; /** Shown in place of the name. */ lead?: (i: number) => React.ReactNode }) {
  const set = (k: string, v: Look) => onChange({ ...looks, [k]: { ...looks[k], ...v } });
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2 pb-0.5 text-[11px] text-[var(--faint)]"><span className="flex-1" /><span className="w-9 text-center">Color</span><span className="w-[132px] text-center">Transparency</span><span className="w-12 text-center">Width</span></div>
      {parts.map((p, i) => {
        const d = parseColor(p.def) ?? { hex: '#94a3b8', a: 100 }, l = looks[p.key] ?? {}, a = l.a ?? d.a;
        return (
          <div key={p.key} className="flex items-center gap-2 py-0.5 text-[13px]">
            {lead ? lead(i) : <span className="flex-1 min-w-0 truncate text-[var(--muted)]" title={p.label}>{p.label}</span>}
            <ColorBox value={l.c ?? d.hex} onChange={c => set(p.key, { c })} label={`${p.label} color`} />
            <span className="flex w-[132px] items-center gap-1.5">
              <input type="range" min={0} max={100} step={5} value={100 - a} onChange={e => set(p.key, { a: 100 - Number(e.target.value) })} aria-label={`${p.label} transparency`} className="h-1 w-[92px] accent-[var(--accent)]" />
              <span className="w-9 text-right text-[11px] tabular-nums text-[var(--muted)]">{100 - a}%</span>
            </span>
            {p.width
              ? <select value={l.w ?? defaultWidth} onChange={e => set(p.key, { w: Number(e.target.value) as Look['w'] })} aria-label={`${p.label} width`} className="h-7 w-12 rounded-lg bg-[var(--raise)] px-1.5 text-[12px] outline-none">{[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}</option>)}</select>
              : <span className="w-12" />}
          </div>
        );
      })}
    </div>
  );
}

/** A CTT indicator's colours (EMA Clouds, OR levels, BDRD …) on one chart. */
export function LayerDialog({ name, parts, looks, onClose, onSave }: { name: string; parts: Part[]; looks: Looks; onClose: () => void; onSave: (l: Looks) => void }) {
  const [cur, setCur] = useState<Looks>(looks);
  return (
    <div className={shell} onClick={onClose}>
      <div className={card} onClick={e => e.stopPropagation()}>
        <div className="flex items-center px-5 h-14 border-b border-[var(--line)]"><span className="text-[15px] font-semibold">{name}</span></div>
        <div className="flex-1 overflow-y-auto px-5 py-3">
          <LookRows parts={parts} looks={cur} onChange={setCur} defaultWidth={1} />
          <DialogButtons onDefaults={() => setCur(Object.fromEntries(Object.entries(cur).filter(([k]) => !parts.some(p => p.key === k))))} onClose={onClose} onApply={() => onSave(cur)} />
        </div>
      </div>
    </div>
  );
}

function DialogButtons({ onDefaults, onClose, onApply }: { onDefaults: () => void; onClose: () => void; onApply: () => void }) {
  return (
    <div className="flex items-center gap-2 pt-3">
      <button type="button" onClick={onDefaults} className="h-8 px-3 rounded-lg text-[12px] text-[var(--muted)] hover:bg-[var(--raise)]">Defaults</button>
      <button type="button" onClick={onClose} className="ml-auto h-8 px-3 rounded-lg text-[12px] text-[var(--muted)] hover:bg-[var(--raise)]">Cancel</button>
      <button type="button" onClick={onApply} className="h-8 px-4 rounded-lg text-[12px] font-semibold bg-[var(--accent)] text-white">Apply</button>
    </div>
  );
}

export function SettingsDialog({ inst, onClose, onSave }: { inst: StudyInst; onClose: () => void; onSave: (inputs: StudyInst['inputs'], look: Looks) => void }) {
  const def = studyById(inst.id)!;
  const [vals, setVals] = useState<StudyInst['inputs']>(savedInputs(def, inst.inputs));
  const ma = !!maLines(def, vals);   // SMA / EMA: each line's switch, length and colour on one row
  const [looks, setLooks] = useState<Looks>(inst.look ?? {});
  const parts = useMemo(() => partsOf(inst), [inst]);
  const field = 'h-8 w-28 rounded-lg bg-[var(--raise)] px-2.5 text-[13px] tabular-nums outline-none';
  return (
    <div className={shell} onClick={onClose}>
      <div className={card} onClick={e => e.stopPropagation()}>
        <div className="flex items-center px-5 h-14 border-b border-[var(--line)]">
          <span className="text-[15px] font-semibold">{def.name}</span>
        </div>
        <form className="flex-1 overflow-y-auto px-5 py-3 space-y-2" onSubmit={e => { e.preventDefault(); onSave(vals, looks); }}>
          {def.inputs.filter(i => !ma || i.key === 'src').map(i => (
            <label key={i.key} className="flex items-center gap-3 py-1 text-[13px]">
              <span className="flex-1 text-[var(--muted)]">{i.label}</span>
              {i.type === 'bool' ? (
                <input type="checkbox" checked={!!vals[i.key]} onChange={e => setVals(v => ({ ...v, [i.key]: e.target.checked }))} className="w-4 h-4 accent-[var(--accent)]" />
              ) : i.type === 'source' || i.type === 'select' ? (
                <select value={String(vals[i.key])} onChange={e => setVals(v => ({ ...v, [i.key]: e.target.value }))} className={field}>
                  {(i.options ?? ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4']).map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <input type="number" value={String(vals[i.key])} min={i.min} max={i.max} step={i.step ?? (i.type === 'int' ? 1 : 0.1)}
                  onChange={e => setVals(v => ({ ...v, [i.key]: i.type === 'int' ? Math.round(Number(e.target.value)) : Number(e.target.value) }))} className={field} />
              )}
            </label>
          ))}
          {parts.length > 0 && <div className="border-t border-[var(--line)] pt-2"><LookRows parts={parts} looks={looks} onChange={setLooks} lead={ma ? i => (
            <span className="flex flex-1 min-w-0 items-center gap-2">
              <input type="checkbox" checked={vals[`on${i + 1}`] !== false} onChange={e => setVals(v => ({ ...v, [`on${i + 1}`]: e.target.checked }))} aria-label={`Show line ${i + 1}`} className="h-4 w-4 accent-[var(--accent)]" />
              <input type="number" min={1} max={1000} step={1} value={String(vals[maLenKey(i)])} onChange={e => setVals(v => ({ ...v, [maLenKey(i)]: Math.round(Number(e.target.value)) }))} aria-label={`Line ${i + 1} length`}
                className={`h-7 w-[68px] rounded-lg bg-[var(--raise)] px-2 text-[13px] tabular-nums outline-none ${vals[`on${i + 1}`] === false ? 'opacity-40' : ''}`} />
            </span>
          ) : undefined} /></div>}
          <DialogButtons onDefaults={() => { setVals(defaultInputs(def)); setLooks({}); }} onClose={onClose} onApply={() => onSave(vals, looks)} />
          <button type="submit" hidden />
        </form>
      </div>
    </div>
  );
}
