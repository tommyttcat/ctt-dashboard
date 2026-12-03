/* TapeDeck's big chart and phone app: the "New version" note over both. */
import NewVersion from '@/components/chart/NewVersion';
import { buildId } from '@/lib/chart/build';

export default function TapeDeckLayout({ children }: { children: React.ReactNode }) {
  return <>{children}<NewVersion build={buildId()} /></>;
}
