import {
  BarChart3,
  BookOpen,
  Compass,
  Home,
  Radio,
  UserRound,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

export const SIDEBAR_ITEMS: NavItem[] = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/classroom', label: 'Classroom', icon: Radio },
  { to: '/learn', label: 'Self-Learning', icon: BookOpen },
  { to: '/pathways', label: 'Pathways', icon: Compass },
  { to: '/progress', label: 'Progress', icon: BarChart3 },
];

export const TAB_ITEMS: NavItem[] = [
  { to: '/classroom', label: 'Classroom', icon: Radio },
  { to: '/learn', label: 'Learn', icon: BookOpen },
  { to: '/profile', label: 'Profile', icon: UserRound },
];
