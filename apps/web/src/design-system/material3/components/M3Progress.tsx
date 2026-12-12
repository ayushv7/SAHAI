import CircularProgress from '@mui/material/CircularProgress';
import LinearProgress from '@mui/material/LinearProgress';

export interface M3ProgressProps {
  variant?: 'linear' | 'circular';
  value?: number | undefined;
  label?: string | undefined;
}

/** Material Design 3 linear or circular progress indicator (determinate or indeterminate). */
export function M3Progress({ variant = 'linear', value, label }: M3ProgressProps) {
  const determinate = typeof value === 'number' && Number.isFinite(value);

  if (variant === 'circular') {
    return (
      <CircularProgress
        size={24}
        variant={determinate ? 'determinate' : 'indeterminate'}
        value={determinate ? Math.max(0, Math.min(100, value)) : undefined}
        aria-label={label || 'Loading'}
      />
    );
  }

  return (
    <LinearProgress
      variant={determinate ? 'determinate' : 'indeterminate'}
      value={determinate ? Math.max(0, Math.min(100, value)) : undefined}
      aria-label={label || 'Progress'}
      sx={{ width: '100%', height: 6, borderRadius: '9999px' }}
    />
  );
}
