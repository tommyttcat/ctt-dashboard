/* lib/voice/weather.ts — weather for Baxtor (owner, 2 Jan 2027). Open-Meteo: free for personal use, no key, asked straight from the page, so no server call
 * and no KV. Only the name of the place is sent. */
type O = Record<string, unknown>;
const obj = (v: unknown) => (v && typeof v === 'object' ? v : {}) as O, list = (v: unknown) => (Array.isArray(v) ? v : []) as unknown[];
const SKY: [number[], string][] = [[[0], 'clear'], [[1], 'mostly clear'], [[2], 'partly cloudy'], [[3], 'overcast'], [[45, 48], 'fog'], [[51, 53, 55], 'drizzle'], [[56, 57, 66, 67], 'freezing rain'], [[61, 63], 'rain'], [[65], 'heavy rain'], [[71, 73, 77], 'snow'], [[75], 'heavy snow'], [[80, 81], 'showers'], [[82], 'heavy showers'], [[85, 86], 'snow showers'], [[95], 'thunderstorms'], [[96, 99], 'thunderstorms with hail']];
export const sky = (code: unknown) => SKY.find(([c]) => c.includes(Number(code)))?.[1] ?? null;
const STATES: Record<string, string> = Object.fromEntries('AL Alabama,AK Alaska,AZ Arizona,AR Arkansas,CA California,CO Colorado,CT Connecticut,DE Delaware,DC District of Columbia,FL Florida,GA Georgia,HI Hawaii,ID Idaho,IL Illinois,IN Indiana,IA Iowa,KS Kansas,KY Kentucky,LA Louisiana,ME Maine,MD Maryland,MA Massachusetts,MI Michigan,MN Minnesota,MS Mississippi,MO Missouri,MT Montana,NE Nebraska,NV Nevada,NH New Hampshire,NJ New Jersey,NM New Mexico,NY New York,NC North Carolina,ND North Dakota,OH Ohio,OK Oklahoma,OR Oregon,PA Pennsylvania,RI Rhode Island,SC South Carolina,SD South Dakota,TN Tennessee,TX Texas,UT Utah,VT Vermont,VA Virginia,WA Washington,WV West Virginia,WI Wisconsin,WY Wyoming'.split(',').map(x => [x.slice(0, 2), x.slice(3)]));
/** "Portland, ME" → the Maine one. Without a state, the biggest match. null: a state or country was named and nothing is there. */
export function pickPlace(found: unknown, asked: string): O | null {
  const all = list(obj(found).results).map(obj), [, ...rest] = asked.split(',').map(x => x.trim()), where = rest.join(' ');
  if (!where) return all[0] ?? null;
  const want = (STATES[where.toUpperCase()] ?? where).toLowerCase();
  return all.find(p => [p.admin1, p.country, p.country_code].some(x => String(x ?? '').toLowerCase() === want)) ?? null;
}
export function weatherOf(j: unknown, place: O) {
  const c = obj(obj(j).current), d = obj(obj(j).daily), h = obj(obj(j).hourly), n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null), at = (k: string, i: number) => list(d[k])[i], now = String(c.time ?? '');
  const first = Math.max(0, list(h.time).findIndex(t => String(t) > now)), hours = list(h.time).slice(first).filter((_, i) => i % 3 === 0).slice(0, 5).map((t, i) => { const k = first + i * 3; return { time: String(t).slice(11, 16), tempF: n(list(h.temperature_2m)[k]), rainChancePct: n(list(h.precipitation_probability)[k]), sky: sky(list(h.weather_code)[k]) }; });
  return { place: [place.name, place.admin1, place.country].filter(Boolean).join(', '), localTime: now.slice(11, 16), now: { tempF: n(c.temperature_2m), feelsLikeF: n(c.apparent_temperature), sky: sky(c.weather_code), windMph: n(c.wind_speed_10m) }, nextHours: hours,
    days: list(d.time).map((t, i) => ({ day: new Date(`${t}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' }), ...(i < 2 ? { when: i ? 'tomorrow' : 'today' } : {}), sky: sky(at('weather_code', i)), highF: n(at('temperature_2m_max', i)), lowF: n(at('temperature_2m_min', i)), rainOrSnowChancePct: n(at('precipitation_probability_max', i)), windMph: n(at('wind_speed_10m_max', i)) })) };
}
export async function weather(place: string, get: (url: string) => Promise<unknown>) {
  const p = pickPlace(await get(`https://geocoding-api.open-meteo.com/v1/search?count=20&language=en&name=${encodeURIComponent(place.split(',')[0].trim())}`), place);
  if (!p) throw new Error(`No place called ${place} was found. Ask for the city and state`);
  return weatherOf(await get(`https://api.open-meteo.com/v1/forecast?latitude=${Number(p.latitude)}&longitude=${Number(p.longitude)}&timezone=auto&forecast_days=7&temperature_unit=fahrenheit&wind_speed_unit=mph&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&hourly=temperature_2m,precipitation_probability,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,wind_speed_10m_max`), p);
}
