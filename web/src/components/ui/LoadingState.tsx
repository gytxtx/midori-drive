import { Box, CircularProgress, Typography } from '@mui/material';
import type { ReactNode } from 'react';

interface LoadingStateProps {
  /** Accessible name announced for the spinner. */
  label?: string;
  /** Visible caption shown next to the spinner in the `inline` layout. */
  text?: ReactNode;
  size?: number;
  /** `center` grids and centers the spinner, `inline` adds a caption, `plain` only applies padding, `bare` drops the wrapper. */
  layout?: 'center' | 'inline' | 'plain' | 'bare';
  minHeight?: number;
  /** Vertical padding of the wrapper. */
  py?: number;
  /** Uniform padding of the wrapper. */
  p?: number;
  mt?: number;
}

/** Shared loading indicator for route fallbacks, sections, dialogs, and inline sub-lists. */
export default function LoadingState({ label = '正在加载', text, size = 28, layout = 'center', minHeight, py, p, mt }: LoadingStateProps) {
  const spinner = <CircularProgress size={size} aria-label={label} />;

  if (layout === 'bare') return <CircularProgress size={size} aria-label={label} sx={{ mt }} />;

  if (layout === 'inline') {
    return (
      <Box sx={{ py: py ?? 4, p, mt, display: 'flex', alignItems: 'center', gap: 1.5 }}>
        {spinner}
        <Typography variant="body2" color="text.secondary">
          {text ?? label}
        </Typography>
      </Box>
    );
  }

  if (layout === 'plain') return <Box sx={{ p, py, mt }}>{spinner}</Box>;

  return <Box sx={{ display: 'grid', placeItems: 'center', minHeight, p, py, mt }}>{spinner}</Box>;
}
