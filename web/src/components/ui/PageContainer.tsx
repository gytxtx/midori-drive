import { Box, Stack } from '@mui/material';
import type { ReactNode } from 'react';
import { mdPageBottomOffset } from '../../theme';

interface PageContainerProps {
  children: ReactNode;
  /** Page content width cap. Defaults to the admin console width. */
  maxWidth?: number;
}

/** Shared page scaffold: centered width cap, responsive gutters, mobile safe-area bottom offset, and 2.5 stack rhythm. */
export default function PageContainer({ children, maxWidth = 1120 }: PageContainerProps) {
  return (
    <Box
      sx={{
        maxWidth,
        mx: 'auto',
        px: { xs: 2, md: 3 },
        pt: { xs: 1.5, md: 2.5 },
        pb: { xs: mdPageBottomOffset, md: 5 },
      }}
    >
      <Stack spacing={2.5}>{children}</Stack>
    </Box>
  );
}
