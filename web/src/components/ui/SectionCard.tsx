import { Box, Card, CardContent, Stack, type SxProps, type Theme, Typography } from '@mui/material';
import type { ReactNode } from 'react';

export type SectionCardPadding = 'default' | 'compact' | 'roomy';

const paddingSx: Record<SectionCardPadding, SxProps<Theme>> = {
  default: { p: 3 },
  compact: { p: { xs: 2.5, sm: 3 } },
  roomy: { p: { xs: 3, sm: 4 } },
};

interface SectionCardProps {
  title: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  /** Content padding preset; keeps the original density of each page. */
  padding?: SectionCardPadding;
  headerSx?: SxProps<Theme>;
  sx?: SxProps<Theme>;
  children?: ReactNode;
}

/** Section card with a consistent icon + h2 header row and optional trailing actions. */
export default function SectionCard({ title, icon, actions, padding = 'default', headerSx, sx, children }: SectionCardProps) {
  return (
    <Card component="section" sx={sx}>
      <CardContent sx={paddingSx[padding]}>
        <Stack direction="row" spacing={1} alignItems="center" sx={headerSx}>
          {icon}
          <Typography component="h2" variant="h6">
            {title}
          </Typography>
          <Box sx={{ flex: 1 }} />
          {actions}
        </Stack>
        {children}
      </CardContent>
    </Card>
  );
}
