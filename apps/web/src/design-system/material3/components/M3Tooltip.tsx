import type { ReactElement } from 'react';
import Tooltip from '@mui/material/Tooltip';

export interface M3TooltipProps {
  title: string;
  children: ReactElement;
}

/** Accessible Material Design 3 plain tooltip honoring keyboard focus & hover. */
export function M3Tooltip({ title, children }: M3TooltipProps) {
  return (
    <Tooltip title={title} arrow enterDelay={250}>
      {children}
    </Tooltip>
  );
}
