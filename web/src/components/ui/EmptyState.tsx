import { Box, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { mdRadius } from '../../theme';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  actions?: ReactNode;
}

/** Centered M3 empty-state placeholder with tonal icon badge. */
export default function EmptyState({ icon, title, description, actions }: EmptyStateProps) {
  return (
    <Box
      sx={{
        textAlign: 'center',
        py: { xs: 6, sm: 9 },
        px: 2,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <Box
        sx={{
          width: 72,
          height: 72,
          borderRadius: mdRadius.card,
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'var(--md-sys-color-primary-container)',
          color: 'var(--md-sys-color-on-primary-container)',
          mb: 2,
          '& .MuiSvgIcon-root': { fontSize: 36 },
        }}
      >
        {icon}
      </Box>
      <Typography component="h2" variant="h6" sx={{ fontWeight: 600 }}>
        {title}
      </Typography>
      {description && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, maxWidth: 420 }}>
          {description}
        </Typography>
      )}
      {actions && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 2.5, flexWrap: 'wrap', justifyContent: 'center' }}>
          {actions}
        </Stack>
      )}
    </Box>
  );
}
