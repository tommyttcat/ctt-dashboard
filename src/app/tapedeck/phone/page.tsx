/* /tapedeck/phone — TapeDeck on the phone (2 Dec 2026). Admin-only (middleware). Add to the home screen to use it as an app. */
import type { Metadata, Viewport } from 'next';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'TapeDeck',
  manifest: '/manifest-tapedeck.json',
  appleWebApp: { capable: true, title: 'TapeDeck', statusBarStyle: 'black-translucent' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, viewportFit: 'cover', themeColor: '#070b14' };

export { default } from '@/components/phone/PhoneApp';
