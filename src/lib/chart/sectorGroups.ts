/* lib/chart/sectorGroups.ts — the Sectors card's industry groups and their top stocks (owner, 24 Dec 2026: "show the top stocks for each
 * group and maybe expand the sectors even more"). Membership is FMP's own sector + industry per company, refreshed daily, with FMP's ~150
 * industries folded into groups a trader watches (FOLD) and a few themes FMP has no industry for (THEME, by ticker: check these by hand).
 * Pure: the route (api/admin/chart/sectors) does the fetching. */

export interface Member { t: string; sector: string; group: string }
export interface Px { price: number; pct: number }
export interface GroupStock { t: string; pct: number; price: number }
export interface SectorGroup { name: string; avg: number; n: number; top: GroupStock[] }
export interface SectorBlock { sector: string; avg: number; n: number; top: GroupStock[]; groups: SectorGroup[] }

/** Liquid and mid-size up: enough that a "top stock" is one that can be traded. */
export const FLOOR = { cap: 2e9, dollars: 50e6, price: 3 };
const TOP = 8, MIN_GROUP = 3;

const SECTOR: Record<string, string> = {
  'Technology': 'Technology', 'Financial Services': 'Financials', 'Energy': 'Energy', 'Healthcare': 'Health Care', 'Industrials': 'Industrials',
  'Communication Services': 'Communication Services', 'Consumer Cyclical': 'Consumer Discretionary', 'Consumer Defensive': 'Consumer Staples',
  'Real Estate': 'Real Estate', 'Utilities': 'Utilities', 'Basic Materials': 'Materials',
};

/* FMP industry (start of the name) → group. The first match wins. */
const FOLD: [RegExp, string][] = [
  [/^Semiconductors/, 'Semiconductors'], [/^Software/, 'Software'], [/^(Computer Hardware|Consumer Electronics)/, 'Hardware & Devices'],
  [/^Communication Equipment/, 'Networking'], [/^(Hardware, Equipment|Technology Distributors)/, 'Components'], [/^Information Technology Services/, 'IT Services'],
  [/^(Electronic Gaming|Media & Entertainment)/, 'Gaming'],
  [/^Banks - Diversified/, 'Big Banks'], [/^Banks - Regional/, 'Regional Banks'], [/^Asset Management/, 'Asset Managers'], [/^(Financial - Capital Markets|Investment - Banking)/, 'Investment Banks'],
  [/^(Financial - Credit|Financial - Mortgages)/, 'Payments & Lending'], [/^Financial - Data/, 'Exchanges & Data'], [/^Insurance/, 'Insurance'],
  [/^Biotechnology/, 'Biotech'], [/^(Drug Manufacturers|Medical - Pharmaceuticals)/, 'Pharma'], [/^Medical - (Devices|Instruments|Equipment|Specialties)/, 'Medical Devices'],
  [/^Medical - Diagnostics/, 'Diagnostics'], [/^Medical - (Healthcare Plans|Care|Distribution|Healthcare Information)/, 'Insurers & Care'],
  [/^Aerospace/, 'Defense & Aero'], [/^Airlines/, 'Airlines'], [/^(Electrical Equipment)/, 'Electrical'], [/^Engineering/, 'Construction'],
  [/^(Industrial - |Agricultural - Machinery|Manufacturing|Conglomerates)/, 'Machinery'], [/^(Integrated Freight|Marine|Railroads|Trucking)/, 'Transports'],
  [/^(Consulting|Specialty Business|Staffing|Security|Rental|Waste)/, 'Business Services'],
  [/^Internet Content/, 'Internet & Social'], [/^(Entertainment|Broadcasting|Publishing|Advertising)/, 'Media & Streaming'], [/^Telecom/, 'Telecom'],
  [/^Auto - Manufacturers/, 'Automakers'], [/^Auto/, 'Auto Parts'], [/^(Specialty Retail|Department|Home Improvement)/, 'Retail'], [/^(Apparel|Luxury)/, 'Apparel & Footwear'],
  [/^(Residential Construction|Furnishings)/, 'Homes'], [/^Restaurants/, 'Restaurants'], [/^(Travel|Gambling)/, 'Travel & Casinos'], [/^(Leisure|Personal Products)/, 'Leisure'], [/^Packaging/, 'Packaging'],
  [/^(Discount|Grocery|Food Distribution)/, 'Big Box & Grocery'], [/^Beverages/, 'Beverages'], [/^(Packaged|Food Conf|Agricultural Farm)/, 'Food'], [/^Household/, 'Household'], [/^Tobacco/, 'Tobacco'],
  [/^Oil & Gas (Integrated)/, 'Big Oil'], [/^Oil & Gas Exploration/, 'Oil Producers'], [/^Oil & Gas (Equipment|Drilling)/, 'Oil Services'], [/^Oil & Gas Midstream/, 'Pipelines'],
  [/^Oil & Gas Refining/, 'Refiners'], [/^Solar/, 'Solar'], [/^Uranium/, 'Nuclear & Uranium'],
  [/^(Gold|Silver|Other Precious)/, 'Gold & Silver'], [/^(Copper|Aluminum|Steel|Industrial Materials)/, 'Steel & Copper'], [/^(Chemicals|Agricultural Inputs)/, 'Chemicals'], [/^(Construction Materials|Paper)/, 'Building Materials'],
  [/^REIT - (Specialty|Industrial)/, 'Data Centers'], [/^REIT - Retail/, 'Malls'], [/^REIT - Residential/, 'Apartments'], [/^REIT - Healthcare/, 'Healthcare REITs'],
  [/^REIT - (Office|Hotel|Diversified|Mortgage)/, 'Office & Hotels'], [/^Real Estate/, 'Property Services'],
  [/^(Regulated Electric|Diversified Utilities)/, 'Electric Utilities'], [/^(Independent Power|Renewable)/, 'Power Producers'], [/^Regulated (Gas|Water)/, 'Gas & Water'],
];

/* Themes that cut across FMP's industries. A ticker not on the day's list is simply not there. */
const THEMES: [string, string, string][] = [
  ['Technology', 'Memory & Storage', 'MU SNDK WDC STX SKHY NTAP'],
  ['Technology', 'Chip Equipment', 'ASML AMAT LRCX KLAC TER ENTG MKSI ONTO ACLS CAMT NVMI AMKR FORM'],
  ['Technology', 'Cybersecurity', 'PANW CRWD FTNT ZS NET OKTA S CYBR CHKP TENB RBRK QLYS VRNS SAIL'],
  ['Technology', 'Quantum', 'IONQ RGTI QBTS QUBT QNT INFQ'],
  ['Technology', 'Networking', 'ANET COHR'],
  ['Financials', 'Crypto', 'COIN CRCL BMNR HUT RIOT MARA CLSK MSTR CIFR WULF BTDR BITF GLXY IREN CORZ'],
  ['Industrials', 'Space', 'SPCX RKLB ASTS LUNR PL RDW FLY'],
  ['Energy', 'Nuclear & Uranium', 'CCJ UEC UUUU NXE DNN LEU OKLO SMR NNE XE'],
];
const THEME = new Map(THEMES.flatMap(([sector, group, ts]) => ts.split(' ').map(t => [t, { sector, group }] as const)));

export interface ScreenRow { symbol?: string; sector?: string | null; industry?: string | null; price?: number; avgVolume?: number; marketCap?: number }
export function membersOf(rows: ScreenRow[]): Member[] {
  const out = new Map<string, Member>();
  for (const r of rows) {
    const t = String(r.symbol ?? ''), sector = SECTOR[r.sector ?? ''];
    if (!/^[A-Z]{1,5}$/.test(t) || !sector) continue;   // no second share classes (BRK-A, PBR-A)
    if (!((r.price ?? 0) >= FLOOR.price && (r.marketCap ?? 0) >= FLOOR.cap && (r.avgVolume ?? 0) * (r.price ?? 0) >= FLOOR.dollars)) continue;
    const ind = r.industry ?? '';
    out.set(t, { t, ...(THEME.get(t) ?? { sector, group: FOLD.find(([re]) => re.test(ind))?.[1] ?? 'Other' }) });
  }
  // A group too thin to say anything joins its sector's Other.
  const n = new Map<string, number>(), key = (m: Member) => `${m.sector}|${m.group}`;
  for (const m of out.values()) n.set(key(m), (n.get(key(m)) ?? 0) + 1);
  return [...out.values()].map(m => (n.get(key(m))! < MIN_GROUP ? { ...m, group: 'Other' } : m));
}

/** Every sector's groups, best first; each with its plain average move and its strongest stocks today. */
export function sectorBlocks(members: Member[], px: Map<string, Px>): SectorBlock[] {
  const by = new Map<string, Map<string, GroupStock[]>>();
  for (const m of members) {
    const q = px.get(m.t);
    if (!q || !Number.isFinite(q.pct)) continue;
    const s = by.get(m.sector) ?? by.set(m.sector, new Map()).get(m.sector)!;
    (s.get(m.group) ?? s.set(m.group, []).get(m.group)!).push({ t: m.t, pct: +q.pct.toFixed(2), price: q.price });
  }
  const sum = (xs: GroupStock[]) => ({ avg: +(xs.reduce((a, x) => a + x.pct, 0) / xs.length).toFixed(2), n: xs.length, top: [...xs].sort((a, b) => b.pct - a.pct).slice(0, TOP) });
  return [...by].map(([sector, gs]) => ({
    sector, ...sum([...gs.values()].flat()),
    groups: [...gs].map(([name, xs]) => ({ name, ...sum(xs) })).sort((a, b) => (a.name === 'Other' ? 1 : b.name === 'Other' ? -1 : b.avg - a.avg)),
  }));
}
