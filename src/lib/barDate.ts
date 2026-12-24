/* lib/barDate.ts — the session date (YYYY-MM-DD) of a DAILY price bar.
 *
 * Polygon stamped daily bars at midnight New York (04:00Z / 05:00Z) until 7 Dec 2026, then at 02:00Z, which is 9 pm the
 * evening BEFORE in New York: reading the stamp in New York time gave every session yesterday's date, asked for weekend days,
 * and stopped the nightly System / exposure jobs. Under both stamps (and FMP's and Webull's midnight New York) the UTC date is
 * the session. Daily bars only: a minute bar after 7 pm New York is already tomorrow in UTC. */
export const barDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
