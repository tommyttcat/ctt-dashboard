/* lib/chart/cot.ts — CFTC Commitments of Traders for the chart's ticker (owner, 4 Dec 2026, TapeDeck toolbar tab).
 *
 * COT covers futures only, so a ticker is mapped to the future behind it (QQQ → Nasdaq-100 E-mini). Single stocks have
 * none. The report is positions as of Tuesday, published Friday 3:30 pm ET, via FMP `commitment-of-traders-report`.
 *
 * Groups, in plain words:
 *   funds   = "non-commercial" (large speculators: hedge funds, CTAs)
 *   hedgers = "commercial" (producers, dealers, banks hedging)
 *   small   = "non-reportable" (traders under the reporting size) */

const MAP: Record<string, string> = {};
const add = (fut: string, tickers: string) => tickers.split(' ').forEach(t => { MAP[t] = fut; });
add('ES', 'SPY VOO IVV SPLG SPX ES SPXL SPXS UPRO SPXU SSO SDS SH RSP');
add('NQ', 'QQQ QQQM TQQQ SQQQ QLD QID PSQ NQ NDX');
add('QR', 'IWM TNA TZA UWM TWM RWM RTY');
add('YM', 'DIA UDOW SDOW DDM DXD DOG YM');
add('EW', 'MDY IJH MIDU');
add('GC', 'GLD IAU GLDM SGOL UGL GLL DGP GC');
add('SI', 'SLV SIVR AGQ ZSL SI');
add('PL', 'PPLT PL');
add('PA', 'PALL PA');
add('HG', 'CPER HG');
add('CL', 'USO UCO SCO BNO CL');
add('NG', 'UNG BOIL KOLD NG');
add('RB', 'UGA RB');
add('ZB', 'TLT TMF TMV TBT UBT EDV ZB');
add('ZN', 'IEF ZN');
add('ZF', 'IEI ZF');
add('ZT', 'SHY ZT');
add('DX', 'UUP UDN DX');
add('E6', 'FXE EUO ULE');
add('J6', 'FXY YCS YCL');
add('B6', 'FXB');
add('D6', 'FXC');
add('A6', 'FXA');
add('S6', 'FXF');
add('VX', 'VXX UVXY SVXY UVIX SVIX VIXY VIX');
add('BT', 'IBIT FBTC BITO GBTC BITB ARKB BITX BITI BTC');
add('ZC', 'CORN');
add('ZW', 'WEAT');
add('ZS', 'SOYB');
add('SB', 'CANE');
add('KC', 'JO');

export function cotSymbolFor(ticker: string): string | null {
  return MAP[ticker.toUpperCase().replace(/^\^/, '')] ?? null;
}

export type CotRow = Record<string, unknown>;
export type Cot = {
  fut: string; name: string; date: string;
  funds: { net: number; chg: number; longPct: number };     // longPct = share of the funds' long + short that is long
  hedgers: { net: number; chg: number };
  small: { net: number; chg: number };
  oi: number;
  fundsPctile: number | null;     // where the funds' net sits in its last-3-years range, 0 = most short, 100 = most long
};

const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

/* Rows newest-first or not; the newest week is the reading, the week before gives the change, all weeks give the range. */
export function readCot(fut: string, rows: CotRow[]): Cot | null {
  const r = [...rows].filter(x => typeof x.date === 'string').sort((a, b) => String(b.date).localeCompare(String(a.date)));
  if (!r.length) return null;
  const net = (x: CotRow, l: string, s: string) => n(x[l]) - n(x[s]);
  const f = (x: CotRow) => net(x, 'noncommPositionsLongAll', 'noncommPositionsShortAll');
  const h = (x: CotRow) => net(x, 'commPositionsLongAll', 'commPositionsShortAll');
  const sm = (x: CotRow) => net(x, 'nonreptPositionsLongAll', 'nonreptPositionsShortAll');
  const now = r[0], prev = r[1];
  const fl = n(now.noncommPositionsLongAll), fs = n(now.noncommPositionsShortAll);
  const hist = r.map(f), lo = Math.min(...hist), hi = Math.max(...hist);
  return {
    fut, name: String(now.name ?? fut).replace(/\s*\([A-Z0-9]+\)$/, ''), date: String(now.date).slice(0, 10),
    funds: { net: f(now), chg: prev ? f(now) - f(prev) : 0, longPct: fl + fs > 0 ? (fl / (fl + fs)) * 100 : 50 },
    hedgers: { net: h(now), chg: prev ? h(now) - h(prev) : 0 },
    small: { net: sm(now), chg: prev ? sm(now) - sm(prev) : 0 },
    oi: n(now.openInterestAll),
    fundsPctile: r.length >= 26 && hi > lo ? ((f(now) - lo) / (hi - lo)) * 100 : null,
  };
}
