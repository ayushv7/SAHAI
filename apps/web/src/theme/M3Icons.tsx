import HomeRounded from '@mui/icons-material/HomeRounded';
import PodcastsRounded from '@mui/icons-material/PodcastsRounded';
import MenuBookRounded from '@mui/icons-material/MenuBookRounded';
import ExploreRounded from '@mui/icons-material/ExploreRounded';
import BarChartRounded from '@mui/icons-material/BarChartRounded';
import PersonRounded from '@mui/icons-material/PersonRounded';
import MicRounded from '@mui/icons-material/MicRounded';
import StopRounded from '@mui/icons-material/StopRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import VolumeUpRounded from '@mui/icons-material/VolumeUpRounded';
import VolumeOffRounded from '@mui/icons-material/VolumeOffRounded';
import MenuRounded from '@mui/icons-material/MenuRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import MenuOpenRounded from '@mui/icons-material/MenuOpenRounded';
import ViewSidebarRounded from '@mui/icons-material/ViewSidebarRounded';
import type { SvgIconComponent } from '@mui/icons-material';
import type { LucideIcon } from 'lucide-react';
import { useSettings } from '../stores/settings';

const M3_ICON_STYLE = (size: number) => ({
  fontSize: size,
  width: size,
  height: size,
  flexShrink: 0,
});

export type NavRouteKey = '/' | '/classroom' | '/learn' | '/pathways' | '/progress' | '/profile';

const NAV_MUI_ICONS: Record<NavRouteKey, SvgIconComponent> = {
  '/': HomeRounded,
  '/classroom': PodcastsRounded,
  '/learn': MenuBookRounded,
  '/pathways': ExploreRounded,
  '/progress': BarChartRounded,
  '/profile': PersonRounded,
};

export function NavRouteIcon({
  to,
  Lucide,
  size = 20,
}: {
  to: string;
  Lucide: LucideIcon;
  size?: number;
}) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3');
  const MuiIcon = NAV_MUI_ICONS[to as NavRouteKey] as SvgIconComponent | undefined;
  if (isM3 && MuiIcon) {
    return <MuiIcon aria-hidden="true" sx={M3_ICON_STYLE(size)} />;
  }
  return <Lucide size={size} aria-hidden="true" />;
}

export type ChromeIconName =
  | 'menu'
  | 'close'
  | 'chevronDown'
  | 'mic'
  | 'stop'
  | 'volumeOn'
  | 'volumeOff'
  | 'panelClose'
  | 'panelOpen'
  | 'person';

const CHROME_MUI_ICONS: Record<ChromeIconName, SvgIconComponent> = {
  menu: MenuRounded,
  close: CloseRounded,
  chevronDown: ExpandMoreRounded,
  mic: MicRounded,
  stop: StopRounded,
  volumeOn: VolumeUpRounded,
  volumeOff: VolumeOffRounded,
  panelClose: MenuOpenRounded,
  panelOpen: ViewSidebarRounded,
  person: PersonRounded,
};

export function AdaptiveIcon({
  name,
  Lucide,
  size = 18,
  className,
}: {
  name: ChromeIconName;
  Lucide: LucideIcon;
  size?: number;
  className?: string;
}) {
  const isM3 = useSettings((s) => s.uiStyle === 'm3');
  if (isM3) {
    const MuiIcon = CHROME_MUI_ICONS[name];
    return <MuiIcon aria-hidden="true" className={className} sx={M3_ICON_STYLE(size)} />;
  }
  return <Lucide size={size} aria-hidden="true" className={className} />;
}
