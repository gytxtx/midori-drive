import { Box, Stack, Typography } from '@mui/material';
import type { ReactNode } from 'react';
import { mdRadius } from '../../theme';

interface EmptyStateProps {
  icon: ReactNode;
  title: string;
  description?: string;
  actions?: ReactNode;
  /** Tighter spacing and badge for empty states nested in compact sub-lists. */
  compact?: boolean;
}

/** Centered M3 empty-state placeholder with tonal icon badge. */
export default function EmptyState({ icon, title, description, actions, compact = false }: EmptyStateProps) {
  return (
    <Box
      sx={{
        textAlign: 'center',
        py: compact ? 2.5 : { xs: 6, sm: 9 },
        px: 2,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
      }}
    >
      <Box
        sx={{
          width: compact ? 44 : 72,
          height: compact ? 44 : 72,
          borderRadius: compact ? mdRadius.control : mdRadius.card,
          display: 'grid',
          placeItems: 'center',
          bgcolor: 'var(--md-sys-color-primary-container)',
          color: 'var(--md-sys-color-on-primary-container)',
          mb: compact ? 1.5 : 2,
          '& .MuiSvgIcon-root': { fontSize: compact ? 22 : 36 }, // Keep the glyph at half of its badge width.
        }}
      >
        {icon}
      </Box>
      <Typography component="h2" variant={compact ? 'subtitle1' : 'h6'} sx={{ fontWeight: 600 }}>
        {title}
      </Typography>
      {description && (
        <Typography variant="body2" color="text.secondary" sx={{ mt: compact ? 0.5 : 0.75, maxWidth: 420 }}>
          {description}
        </Typography>
      )}
      {actions && (
        <Stack direction="row" spacing={1} useFlexGap sx={{ mt: compact ? 1.5 : 2.5, flexWrap: 'wrap', justifyContent: 'center' }}>
          {actions}
        </Stack>
      )}
    </Box>
  );
}
