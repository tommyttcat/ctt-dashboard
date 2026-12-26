'use client';

/* components/chart/VpciSettings.tsx — VPCI's inputs, opened by double-clicking its tables (owner,
 * 1 Dec 2026). Every option lib/chart/vpci takes, grouped; saved in this browser and applied to every
 * chart at once (useVpciOpts). The "Day Trader" profile locks a few inputs, as the Pine does — those
 * show greyed out with a note. */

import React, { useEffect, useState } from 'react';
import { VPCI_DEFAULTS, type VpciOptions } from '@/lib/chart/vpci';

const KEY = 'ctt_vpci_opts_v1';
const EVT = 'ctt-vpci-opts';
type Opts = Partial<VpciOptions>;

function read(): Opts {
  try { const v = JSON.parse(localStorage.getItem(KEY) || '{}'); return v && typeof v === 'object' ? v : {}; } catch { return {}; }
}

/** The saved VPCI overrides, kept in step across panes. */
export function useVpciOpts(): Opts {
  const [o, setO] = useState<Opts>({});
  useEffect(() => {
    setO(read());
    const on = () => setO(read());
    window.addEventListener(EVT, on);
    return () => window.removeEventListener(EVT, on);
  }, []);
  return o;
}
function save(o: Opts) {
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* storage off */ }
  window.dispatchEvent(new Event(EVT));
}

type Field = { k: keyof VpciOptions; label: string; options?: string[]; step?: number };
const GROUPS: [string, Field[]][] = [
  ['Profile & tables', [
    { k: 'profile', label: 'Profile', options: ['Day Trader', 'Custom'] },
    { k: 'rvolMode', label: 'RVOL baseline', options: ['1 Day', '5 Day', '10 Day', '5+10 Day', '21 Day'] },
    { k: 'floLen', label: 'Money-flow length (MF)' },
    { k: 'vltTimeframe', label: 'HV-rank timeframe (VTR)', options: ['65', '120', '240', 'D'] },
    { k: 'rhyAtrLen', label: 'Rhythm ATR length (RHY)' },
  ]],
  ['Coils & levels', [
    { k: 'showCoils', label: 'Colour coil bars' }, { k: 'coilMaxATR', label: 'Coil max range (× ATR)', step: 0.1 },
    { k: 'showORB', label: 'Opening-range break' }, { k: 'orbPeriod', label: 'OR minutes' },
    { k: 'showKL', label: 'Key levels' }, { k: 'ortMins', label: 'Key-level OR minutes' },
    { k: 'keyAtrLen', label: 'Key-level ATR length' }, { k: 'keyAtrMult', label: 'Key-level ATR ×', step: 0.1 }, { k: 'klRearmAtr', label: 'Re-arm distance (× ATR)', step: 0.1 },
    { k: 'showEMAX', label: 'EMA cross' }, { k: 'emaXFast', label: 'EMA fast' }, { k: 'emaXSlow', label: 'EMA slow' },
  ]],
  ['Signal gates', [
    { k: 'useVIXGate', label: 'VIX gate' }, { k: 'vixComplacent', label: 'VIX calm below', step: 0.5 }, { k: 'vixElevated', label: 'VIX elevated above', step: 0.5 },
    { k: 'useBarCloseConfirm', label: 'Confirm on bar close' }, { k: 'useVolConfirm', label: 'Confirm with volume' },
    { k: 'minDvol', label: 'Min $ volume ($M)', step: 0.5 }, { k: 'useTimeFilter', label: 'Time-of-day filter' },
    { k: 'useDivGate', label: 'Divergence gate' }, { k: 'useLocGate', label: 'Location gate' }, { k: 'minCLV', label: 'Min close location', step: 0.05 },
    { k: 'useMacroFilter', label: 'Macro trend filter' }, { k: 'macroFast', label: 'Macro fast MA' }, { k: 'macroSlow', label: 'Macro slow MA' },
    { k: 'useMTFSignals', label: 'Multi-timeframe signals' },
  ]],
  ['Chop', [
    { k: 'useChop', label: 'Chop filter' }, { k: 'chopPeriod', label: 'Chop period' },
    { k: 'useVWAPChop', label: 'VWAP chop' }, { k: 'vwapChopDist', label: 'VWAP chop distance', step: 0.1 },
    { k: 'useMAChop', label: 'MA chop' }, { k: 'useVWAPDance', label: 'VWAP dance' }, { k: 'useERChop', label: 'Efficiency-ratio chop' },
    { k: 'erChopMax', label: 'ER chop max', step: 0.05 }, { k: 'useEMAXChop', label: 'EMA-cross chop' }, { k: 'emaXChopCount', label: 'EMA crosses = chop' },
    { k: 'chopFastLen', label: 'Chop fast length' }, { k: 'chopHoldBars', label: 'Chop hold bars' }, { k: 'chopBreakATR', label: 'Chop break (× ATR)', step: 0.05 },
  ]],
  ['Advanced', [
    { k: 'atrPeriod', label: 'ATR period' }, { k: 'vltPeriod', label: 'Volatility period' }, { k: 'atrExpansionMult', label: 'ATR expansion ×', step: 0.1 },
    { k: 'periodK', label: 'Stoch %K' }, { k: 'smoothK', label: 'Stoch smoothing' }, { k: 'stochBBLen', label: 'Stoch BB length' }, { k: 'stochBBMult', label: 'Stoch BB ×', step: 0.1 }, { k: 'dotExtreme', label: 'Dots: oversold at (100 = all)' },
    { k: 'squeezeLookback', label: 'Squeeze lookback' }, { k: 'bbMult', label: 'Bollinger ×', step: 0.1 }, { k: 'kcMult', label: 'Keltner ×', step: 0.1 },
    { k: 'volSpikeFactor', label: 'Volume spike ×', step: 0.1 }, { k: 'vpaVolMult', label: 'VPA volume ×', step: 0.1 },
    { k: 'useDivergence', label: 'Divergence' }, { k: 'divLookback', label: 'Divergence lookback' }, { k: 'divExpiryBars', label: 'Divergence expiry (bars)' },
    { k: 'macdFast', label: 'MACD fast' }, { k: 'macdSlow', label: 'MACD slow' }, { k: 'macdSig', label: 'MACD signal' },
    { k: 'absSpreadRatio', label: 'Absorption spread ratio', step: 0.05 }, { k: 'absVolMult', label: 'Absorption volume ×', step: 0.1 },
    { k: 'failBoWindow', label: 'Failed-break window' }, { k: 'failBoExpiry', label: 'Failed-break expiry' },
    { k: 'showLiveMarkers', label: 'Live markers' }, { k: 'sigGapBars', label: 'Bars between signals' }, { k: 'dedupCooldown', label: 'De-dup cooldown' },
    { k: 'srLevelMaxAge', label: 'S/R level max age' }, { k: 'useRTHVWAP', label: 'Regular-hours VWAP' },
  ]],
];
/** What the Day Trader profile forces (lib/chart/vpci profile engine). */
const LOCKED: Partial<Record<keyof VpciOptions, true>> = { showORB: true, showKL: true, useVIXGate: true, useBarCloseConfirm: true, useVolConfirm: true, minDvol: true, useTimeFilter: true, vltTimeframe: true, floLen: true };

export default function VpciSettings({ onClose }: { onClose: () => void }) {
  const [o, setO] = useState<Opts>(() => read());
  const v = <K extends keyof VpciOptions>(k: K) => (o[k] ?? VPCI_DEFAULTS[k]) as VpciOptions[K];
  const set = (k: keyof VpciOptions, val: unknown) => setO(p => ({ ...p, [k]: val }));
  const day = v('profile') !== 'Custom';
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/40" onMouseDown={onClose}>
      <div onMouseDown={e => e.stopPropagation()} className="w-[560px] max-h-[82vh] flex flex-col rounded-xl border border-[var(--line2)] bg-[var(--panel)] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.6)] text-[12px]">
        <div className="flex items-center px-4 h-11 border-b border-[var(--line)]">
          <b className="text-[13px]">CTT VPCI · settings</b>
          {day && <span className="ml-3 text-[11px] text-[var(--faint)]">Day Trader locks the greyed inputs — pick Custom to change them</span>}
          <button onClick={onClose} aria-label="Close" className="ml-auto w-7 h-7 grid place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--raise)]">×</button>
        </div>
        <div className="overflow-y-auto px-4 py-3 space-y-4">
          {GROUPS.map(([g, fields]) => (
            <section key={g}>
              <h4 className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--faint)]">{g}</h4>
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                {fields.map(f => {
                  const cur = v(f.k), off = day && LOCKED[f.k];
                  return (
                    <label key={f.k} className={`flex items-center gap-2 ${off ? 'opacity-40' : ''}`}>
                      <span className="flex-1 text-[var(--muted)]">{f.label}</span>
                      {typeof cur === 'boolean' ? (
                        <input type="checkbox" disabled={!!off} checked={cur} onChange={e => set(f.k, e.target.checked)} className="accent-[var(--accent)]" />
                      ) : f.options ? (
                        <select disabled={!!off} value={String(cur)} onChange={e => set(f.k, e.target.value)} className="h-7 rounded-md bg-[var(--raise)] px-1.5 outline-none">
                          {f.options.map(x => <option key={x} value={x}>{x}</option>)}
                        </select>
                      ) : (
                        <input type="number" disabled={!!off} step={f.step ?? 1} value={Number(cur)} onChange={e => { const n = Number(e.target.value); if (Number.isFinite(n)) set(f.k, n); }}
                          className="w-20 h-7 rounded-md bg-[var(--raise)] px-2 text-right outline-none tabular-nums" />
                      )}
                    </label>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        <div className="flex items-center gap-2 px-4 h-12 border-t border-[var(--line)]">
          <button onClick={() => setO({})} className="px-3 h-8 rounded-lg text-[var(--muted)] hover:text-[var(--text)] hover:bg-[var(--raise)]">Reset to defaults</button>
          <button onClick={onClose} className="ml-auto px-3 h-8 rounded-lg text-[var(--muted)] hover:bg-[var(--raise)]">Cancel</button>
          <button onClick={() => { save(o); onClose(); }} className="px-4 h-8 rounded-lg font-medium text-white bg-[var(--accent)] hover:brightness-110">Apply</button>
        </div>
      </div>
    </div>
  );
}
