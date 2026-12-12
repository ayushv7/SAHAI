import { useId, useState, type ReactNode } from 'react';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import { M3Button, type M3ButtonVariant } from './M3Button';

export interface M3MenuItemOption {
  id: string;
  label: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

export interface M3MenuProps {
  buttonLabel: ReactNode;
  buttonVariant?: M3ButtonVariant;
  items: readonly M3MenuItemOption[];
  forceM3?: boolean;
}

/** Material Design 3 popover menu anchored cleanly without overflow. */
export function M3Menu({
  buttonLabel,
  buttonVariant = 'outlined',
  items,
  forceM3 = false,
}: M3MenuProps) {
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const open = Boolean(anchor);

  return (
    <>
      <M3Button
        id={`${id}-trigger`}
        variant={buttonVariant}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${id}-menu` : undefined}
        forceM3={forceM3}
        onClick={(e) => {
          setAnchor(e.currentTarget);
        }}
      >
        {buttonLabel}
      </M3Button>
      <Menu
        id={`${id}-menu`}
        anchorEl={anchor}
        open={open}
        onClose={() => {
          setAnchor(null);
        }}
        slotProps={{
          list: {
            'aria-labelledby': `${id}-trigger`,
          },
        }}
      >
        {items.map((item) => (
          <MenuItem
            key={item.id}
            disabled={item.disabled}
            onClick={() => {
              setAnchor(null);
              item.onSelect();
            }}
          >
            {item.label}
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}
