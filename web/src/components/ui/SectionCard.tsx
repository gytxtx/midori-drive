import { Box, Card, CardContent, Stack, type SxProps, type Theme, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { mdRadius, mdSurface } from '../../theme';

export type SectionCardPadding = 'default' | 'compact' | 'roomy';

/** Header styles are merged into the shared row `sx`, so array-form `SxProps` is not supported. */
type HeaderSx = Exclude<SxProps<Theme>, ReadonlyArray<unknown>>;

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
  headerSx?: HeaderSx;
  sx?: SxProps<Theme>;
  children?: ReactNode;
}

/** Section card with a consistent icon + h2 header row and optional trailing actions. */
export default function SectionCard({ title, icon, actions, padding = 'default', headerSx, sx, children }: SectionCardProps) {
  const headerStackSx: SxProps<Theme> = [{ alignItems: 'center', flexWrap: 'wrap', columnGap: 1.5, rowGap: 0.5 }, headerSx ?? {}];
  return (
    <Card component="section" sx={sx}>
      <CardContent sx={paddingSx[padding]}>
        <Stack direction="row" sx={headerStackSx}>
          {icon && (
            <Box
              sx={{
                width: 40,
                height: 40,
                flexShrink: 0,
                display: 'grid',
                placeItems: 'center',
                borderRadius: mdRadius.badge,
                bgcolor: mdSurface.card,
              }}
            >
              {icon}
            </Box>
          )}
          <Typography component="h2" variant="h6" sx={{ flex: '1 1 auto', minWidth: 0, overflowWrap: 'anywhere' }}>
            {title}
          </Typography>
          {actions}
        </Stack>
        {children}
      </CardContent>
    </Card>
  );
}
