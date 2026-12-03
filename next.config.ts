import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // TapeDeck moved to /tapedeck (2 Dec 2026); old bookmarks and home-screen icons still land there.
  async redirects() {
    return [
      { source: '/admin/chart', destination: '/tapedeck', permanent: false },
      { source: '/admin/phone', destination: '/tapedeck/phone', permanent: false },
    ];
  },
  serverExternalPackages: ['@sparticuz/chromium', 'puppeteer-core'],
  outputFileTracingIncludes: {
    '/api/og/screenshot': ['./node_modules/@sparticuz/chromium/bin/**'],
  },
};

export default nextConfig;
