import { Box, Card, CardContent } from '@mui/material';
import type { ReactNode } from 'react';
import { mdRadius, mdSafeArea, mdSurface } from '../../theme';

interface StandaloneCardProps {
  maxWidth: number;
  navigation?: ReactNode;
  children: ReactNode;
}

/** Shared standalone layout for login, invitations, and public share links. */
export default function StandaloneCard({ maxWidth, navigation, children }: StandaloneCardProps) {
  return (
    <Box
      component="main"
      id="main-content"
      sx={{
        minHeight: '100dvh',
        display: 'grid',
        placeItems: 'center',
        bgcolor: mdSurface.canvas,
        pl: `max(16px, ${mdSafeArea.left})`,
        pr: `max(16px, ${mdSafeArea.right})`,
        pt: `calc(24px + ${mdSafeArea.top})`,
        pb: `calc(24px + ${mdSafeArea.bottom})`,
      }}
    >
      <Box sx={{ width: '100%', maxWidth, minWidth: 0 }}>
        {navigation}
        <Card sx={{ border: '1px solid', borderColor: 'divider', borderRadius: mdRadius.panel }}>
          <CardContent sx={{ p: { xs: 2.5, sm: 4 }, '&:last-child': { pb: { xs: 2.5, sm: 4 } } }}>{children}</CardContent>
        </Card>
      </Box>
    </Box>
  );
}
