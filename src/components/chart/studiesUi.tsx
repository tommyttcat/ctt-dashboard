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
import { STUDIES, studyById, defaultInputs, type StudyDef, type StudyOutput } from '@/lib/chart/studies';
import type { Bar } from '@/lib/chart/indicators';
import { ShapesPrimitive } from './primitives';

export interface StudyInst { uid: string; id: string; inputs: Record<string, number | string | boolean>; hidden?: boolean }

export const newInst = (def: StudyDef): StudyInst => ({ uid: Math.random().toString(36).slice(2, 10), id: def.id, inputs: defaultInputs(def) });

/** "RSI 14", "EMA 20 close": the legend label, from the numeric / source inputs. */
export function instLabel(inst: StudyInst): string {
  const def = studyById(inst.id);
  if (!def) return inst.id;
  const args = def.inputs.filter(i => i.type !== 'bool' && i.type !== 'select').map(i => String(inst.inputs[i.key] ?? i.default));
  return `${def.short}${args.length ? ' ' + args.join(' ') : ''}`;
}

export function computeInst(inst: StudyInst, bars: Bar[]): StudyOutput | null {
  const def = studyById(inst.id);
  if (!def || inst.hidden) return null;
  try { return def.compute(bars, { ...defaultInputs(def), ...inst.inputs }); } catch { return null; }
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
  for (const plot of def.plots) {
    const vals = out.series[plot.key];
    if (!vals) continue;
    const cols = out.colors?.[plot.key];
    const data = times.flatMap((t, i) => {
      const v = vals[i];
      if (v == null || !Number.isFinite(v)) return [];
      const c = cols?.[i];
      return [c ? { time: t as UTCTimestamp, value: v, color: c } : { time: t as UTCTimestamp, value: v }];
    });
    if (plot.kind === 'histogram') {
      const h = chart.addSeries(HistogramSeries, { color: plot.color, priceLineVisible: false, lastValueVisible: false, ...(fmtPrice ? { priceFormat: fmtPrice } : {}) }, p);
      h.setData(data);
      series.push(h);
    } else {
      const dots = plot.kind === 'dots';
      const l = chart.addSeries(LineSeries, {
        color: light && plot.color === '#ffffff' ? '#0f172a' : light && plot.color.startsWith('rgba(255,255,255,') ? plot.color.replace('rgba(255,255,255,', 'rgba(15,23,42,') : plot.color, lineWidth: plot.width ?? (def.overlay ? 1 : 2), priceLineVisible: false, lastValueVisible: !def.overlay,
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
        return { kind: 'band' as const, pts: times.flatMap((t, i) => (a?.[i] == null || b?.[i] == null ? [] : [{ t, a: a[i] as number, b: b[i] as number, color: f.color }])) };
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
  return { series, usedPane: !def.overlay, tips };
}

/** The last value of each plot, for the legend. */
export function lastValues(inst: StudyInst, out: StudyOutput | null, idx: number): { color: string; v: number }[] {
  const def = studyById(inst.id);
  if (!def || !out) return [];
  return def.plots.flatMap(p => {
    const v = out.series[p.key]?.[idx];
    return v == null || !Number.isFinite(v) ? [] : [{ color: out.colors?.[p.key]?.[idx] ?? p.color, v }];
  });
}

/* ---- dialogs -------------------------------------------------------------------------------- */

const shell = 'fixed inset-0 z-[90] grid place-items-center bg-black/45 backdrop-blur-[2px]';
const card = 'w-[min(560px,94vw)] max-h-[80vh] flex flex-col rounded-2xl border border-[var(--line2)] bg-[var(--panel)] text-[var(--text)] shadow-[0_40px_120px_-20px_rgba(0,0,0,0.7)] overflow-hidden';

export interface CttLayer { key: string; name: string; desc: string; on: boolean }

export function IndicatorDialog({ onClose, onAdd, ctt, onToggleCtt }: {
  onClose: () => void; onAdd: (def: StudyDef) => void; ctt: CttLayer[]; onToggleCtt: (key: string) => void;
}) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('CTT');
  const cats = useMemo(() => ['CTT', ...Array.from(new Set(STUDIES.map(s => s.category))).filter(c => c !== 'CTT')], []);
  const list = STUDIES.filter(s => (q ? (s.name + ' ' + s.short).toLowerCase().includes(q.toLowerCase()) : s.category === cat));
  return (
    <div className={shell} onClick={onClose}>
      <div className={card} onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-5 h-14 border-b border-[var(--line)]">
          <span className="text-[15px] font-semibold">Indicators</span>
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
              <button key={l.key} onClick={() => onToggleCtt(l.key)} className="w-full flex items-center gap-3 px-5 py-2.5 text-left hover:bg-[var(--raise)]">
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-medium">{l.name}</span>
                  <span className="block text-[11px] text-[var(--muted)] truncate">{l.desc}</span>
                </span>
                <span className={`relative w-8 h-[18px] rounded-full ${l.on ? 'bg-[var(--accent)]' : 'bg-[var(--line2)]'}`}>
                  <span className={`absolute top-[2px] w-[14px] h-[14px] rounded-full bg-white shadow transition-[left] ${l.on ? 'left-[16px]' : 'left-[2px]'}`} />
                </span>
              </button>
            )) : list.map(s => (
              <button key={s.id} onClick={() => onAdd(s)} className="w-full flex items-center gap-3 px-5 py-2.5 text-left hover:bg-[var(--raise)] group">
                <span className="flex-1 min-w-0">
                  <span className="block text-[13px] font-medium">{s.name}</span>
                  <span className="block text-[11px] text-[var(--muted)]">{s.short} · {s.overlay ? 'on price' : 'own pane'}</span>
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

export function SettingsDialog({ inst, onClose, onSave }: { inst: StudyInst; onClose: () => void; onSave: (inputs: StudyInst['inputs']) => void }) {
  const def = studyById(inst.id)!;
  const [vals, setVals] = useState<StudyInst['inputs']>({ ...defaultInputs(def), ...inst.inputs });
  const field = 'h-8 w-28 rounded-lg bg-[var(--raise)] px-2.5 text-[13px] tabular-nums outline-none';
  return (
    <div className={shell} onClick={onClose}>
      <div className={card} onClick={e => e.stopPropagation()}>
        <div className="flex items-center px-5 h-14 border-b border-[var(--line)]">
          <span className="text-[15px] font-semibold">{def.name}</span>
        </div>
        <form className="flex-1 overflow-y-auto px-5 py-3 space-y-2" onSubmit={e => { e.preventDefault(); onSave(vals); }}>
          {def.inputs.map(i => (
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
          <div className="flex items-center gap-2 pt-3">
            <button type="button" onClick={() => setVals(defaultInputs(def))} className="h-8 px-3 rounded-lg text-[12px] text-[var(--muted)] hover:bg-[var(--raise)]">Defaults</button>
            <button type="button" onClick={onClose} className="ml-auto h-8 px-3 rounded-lg text-[12px] text-[var(--muted)] hover:bg-[var(--raise)]">Cancel</button>
            <button type="submit" className="h-8 px-4 rounded-lg text-[12px] font-semibold bg-[var(--accent)] text-white">Apply</button>
          </div>
        </form>
      </div>
    </div>
  );
}
