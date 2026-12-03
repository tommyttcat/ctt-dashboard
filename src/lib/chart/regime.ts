/* lib/chart/regime.ts — RMVE's regime codes in words and colours, for the chart and the phone app. */

const REGIME_WORD: Record<string, string> = {
  CIL: 'COIL', SPR: 'SPRING', LDD: 'LOADED', BRK: 'BREAK', TRD: 'TREND', CLX: 'CLIMAX', STR: 'STRETCH', DFT: 'DRIFT',
};

export function regimeColor(code: string | undefined | null, fallback: string): string {
  return code?.includes('↑') ? 'var(--up)' : code?.includes('↓') ? 'var(--down)' : fallback;
}

export function regimeWord(code: string | undefined | null): string {
  if (!code) return '—';
  const m = code.match(/^([A-Z]{3})(.*)$/);
  if (!m) return code;
  const rest = m[2].trim();
  return `${REGIME_WORD[m[1]] ?? m[1]}${rest ? ' ' + rest : ''}`;
}
