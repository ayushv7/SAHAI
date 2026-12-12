import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';

export interface M3TabItem<T extends string = string> {
  value: T;
  label: string;
}

export interface M3TabsProps<T extends string = string> {
  label: string;
  value: T;
  tabs: readonly M3TabItem<T>[];
  onChange: (value: T) => void;
}

/** Material Design 3 primary navigation tabs with active bar indicator and scroll-safe wrap on narrow screens. */
export function M3Tabs<T extends string = string>({
  label,
  value,
  tabs,
  onChange,
}: M3TabsProps<T>) {
  return (
    <Tabs
      aria-label={label}
      value={value}
      variant="scrollable"
      scrollButtons="auto"
      onChange={(_e, next: T) => {
        onChange(next);
      }}
      sx={{
        borderBottom: '1px solid var(--md-sys-color-outline-variant)',
        maxWidth: '100%',
      }}
    >
      {tabs.map((tab) => (
        <Tab
          key={tab.value}
          value={tab.value}
          label={tab.label}
          sx={{ minWidth: 0, paddingInline: 1.5 }}
        />
      ))}
    </Tabs>
  );
}
