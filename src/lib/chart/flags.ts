/* lib/chart/flags.ts — the coloured lists beside Favorites, TradingView's six (owner, 2 Dec 2026). A stock carries one
 * colour at most, whether or not it is also on Favorites. */
export const FLAG_COLORS = { red: '#f7525f', blue: '#2962ff', green: '#66bb6a', orange: '#ffa726', purple: '#ab47bc', cyan: '#00e5ff' } as const;
export type Flag = keyof typeof FLAG_COLORS;
export const FLAGS = Object.keys(FLAG_COLORS) as Flag[];
export type Flags = Record<string, Flag>;
export const isFlag = (v: unknown): v is Flag => typeof v === 'string' && Object.prototype.hasOwnProperty.call(FLAG_COLORS, v);
export const flagName = (f: Flag) => f[0].toUpperCase() + f.slice(1);

const TICKER = /^[A-Z][A-Z0-9.\-]{0,9}$/;
/** Only real tickers with a real colour, from whatever was stored or sent. */
export function cleanFlags(v: unknown): Flags {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  return Object.fromEntries(Object.entries(v).filter(([t, f]) => TICKER.test(t) && isFlag(f))) as Flags;
}
/** The same flags with one stock's colour set (null = none). */
export function withFlag(flags: Flags, t: string, f: Flag | null): Flags {
  const next = { ...flags };
  delete next[t];
  if (f) next[t] = f;
  return next;
}
