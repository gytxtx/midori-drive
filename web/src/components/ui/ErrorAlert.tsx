import { Alert, Button, Stack, type SxProps, type Theme } from '@mui/material';
import type { ReactNode } from 'react';

interface ErrorAlertProps {
  children: ReactNode;
  /** Shows a retry action only when provided. */
  onRetry?: () => void;
  retryLabel?: string;
  /** `action` keeps the button inside the alert, `below` stacks it underneath. */
  retryPlacement?: 'action' | 'below';
  onClose?: () => void;
  sx?: SxProps<Theme>;
}

/** Standard destructive-feedback alert with optional retry affordance. */
export default function ErrorAlert({ children, onRetry, retryLabel = '重试', retryPlacement = 'action', onClose, sx }: ErrorAlertProps) {
  if (retryPlacement === 'below' && onRetry) {
    return (
      <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
        <Alert severity="error" sx={{ width: '100%' }}>
          {children}
        </Alert>
        <Button variant="outlined" onClick={onRetry}>
          {retryLabel}
        </Button>
      </Stack>
    );
  }

  return (
    <Alert
      severity="error"
      onClose={onClose}
      sx={sx}
      action={
        onRetry ? (
          <Button color="inherit" size="small" onClick={onRetry}>
            {retryLabel}
          </Button>
        ) : undefined
      }
    >
      {children}
    </Alert>
  );
}
