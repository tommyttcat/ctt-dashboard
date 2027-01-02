/* /tapedeck/remote — the iPad as Baxtor's remote (2 Jan 2027). Admin-only (middleware). */
import type { Metadata, Viewport } from 'next';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Baxtor', icons: { icon: '/baxtor.svg', apple: '/baxtor-touch.png' }, appleWebApp: { capable: true, title: 'Baxtor', statusBarStyle: 'black' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, maximumScale: 1, themeColor: '#070b14' };

export { default } from '@/components/chart/BaxtorRemote';
