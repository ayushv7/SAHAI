import type { ReactNode } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import CloseRounded from '@mui/icons-material/CloseRounded';
import { useMotionLevel } from '../../../lib/motion/useMotionLevel';
import { M3IconButton } from './M3IconButton';

export interface M3DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  actions?: ReactNode;
  maxWidth?: 'xs' | 'sm' | 'md';
  forceM3?: boolean;
}

/**
 * Material Design 3 modal dialog with 28px Extra Large container geometry,
 * surfaceContainerHigh elevation, focus trapping, and clean Escape dismissal.
 */
export function M3Dialog({
  open,
  onClose,
  title,
  children,
  actions,
  maxWidth = 'sm',
  forceM3 = false,
}: M3DialogProps) {
  const level = useMotionLevel();
  const exitMs = level === 'full' ? 150 : 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth={maxWidth}
      transitionDuration={{ enter: exitMs, exit: 0 }}
      slotProps={{
        paper: {
          sx: {
            borderRadius: '28px',
            margin: '16px',
            width: 'calc(100% - 32px)',
            maxWidth: maxWidth === 'xs' ? 380 : maxWidth === 'md' ? 640 : 520,
          },
        },
      }}
    >
      <DialogTitle
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 1.5,
          paddingInline: 3,
          paddingTop: 2.5,
          paddingBottom: 1.5,
        }}
      >
        <span>{title}</span>
        <M3IconButton forceM3={forceM3} aria-label="Close dialog" onClick={onClose}>
          <CloseRounded fontSize="small" />
        </M3IconButton>
      </DialogTitle>
      <DialogContent sx={{ paddingInline: 3, paddingBottom: 2 }}>{children}</DialogContent>
      {actions && (
        <DialogActions
          disableSpacing
          sx={{
            paddingInline: 3,
            paddingBottom: 2.5,
            paddingTop: 1,
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          {actions}
        </DialogActions>
      )}
    </Dialog>
  );
}
