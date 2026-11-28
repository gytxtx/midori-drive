import { Chip, type ChipProps } from '@mui/material';

export type StatusTone = 'neutral' | 'success' | 'warning' | 'error' | 'primary';

const toneMap: Record<StatusTone, ChipProps['color']> = {
  neutral: 'default',
  success: 'success',
  warning: 'warning',
  error: 'error',
  primary: 'primary',
};

/** Compact tonal status pill used across admin, shares, and job views. */
export default function StatusChip({
  label,
  tone = 'neutral',
  variant = 'filled',
}: {
  label: string;
  tone?: StatusTone;
  variant?: ChipProps['variant'];
}) {
  return <Chip size="small" label={label} color={toneMap[tone]} variant={variant} />;
}
