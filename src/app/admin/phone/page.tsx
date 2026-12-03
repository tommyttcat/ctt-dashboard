/* /admin/phone — CTT Pocket, the phone app (2 Dec 2026). Admin-only (middleware lists it). Add to the home screen to use it as an app. */
import type { Metadata, Viewport } from 'next';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'CTT Pocket',
  manifest: '/manifest-phone.json',
  appleWebApp: { capable: true, title: 'CTT Pocket', statusBarStyle: 'black-translucent' },
};
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, viewportFit: 'cover', themeColor: '#070b14' };

export { default } from '@/components/phone/PhoneApp';
