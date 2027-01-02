/* /baxtor — Baxtor on his own: the page inside the Mac app, and since 2 Jan 2027 a web app to install on the desktop, iPad and phone. Admin-only (middleware). */
import type { Metadata, Viewport } from 'next';
import BaxtorApp from '@/components/chart/BaxtorApp';
import { buildId } from '@/lib/chart/build';
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Baxtor', manifest: '/manifest-baxtor.json', icons: { icon: '/baxtor.svg', apple: '/baxtor-touch.png' }, appleWebApp: { capable: true, title: 'Baxtor', statusBarStyle: 'black' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#070b14' };
export default function Page() { return <BaxtorApp build={buildId()} />; }
