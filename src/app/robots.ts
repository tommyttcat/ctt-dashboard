import type { MetadataRoute } from 'next';

/**
 * The public brief archive (/briefs) was removed on 19 Dec 2026 (owner: "kill the archive", to cut build time and
 * ISR writes), so the app subdomain has no public pages left for a crawler: everything is disallowed and there is
 * no sitemap. The daily brief is still saved by /api/email/briefing (lib/briefArchive), so the pages can come back.
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: '*', disallow: ['/'] }], host: 'https://app.confluencetradingtools.com' };
}
