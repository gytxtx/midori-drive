import { Button, Stack, type SxProps, TextField, type Theme } from '@mui/material';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';

interface CopyFieldProps {
  value: string;
  /** TextField label; omit for an unlabeled field. */
  label?: string;
  copyLabel?: string;
  /** When set, the button label switches to this after a successful copy. */
  copiedLabel?: string;
  /** Hide the inline copy button when the field is only a manual fallback. */
  showCopyButton?: boolean;
  /** Called when the clipboard write is rejected. */
  onError?: () => void;
  /** Called after a successful clipboard write. */
  onCopied?: () => void;
  sx?: SxProps<Theme>;
}

/** Read-only, focus-to-select value field paired with a copy button. */
export default function CopyField({
  value,
  label,
  copyLabel = '复制',
  copiedLabel,
  showCopyButton = true,
  onError,
  onCopied,
  sx,
}: CopyFieldProps) {
  const { copied, copy } = useCopyToClipboard();

  return (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={sx}>
      <TextField
        label={label}
        value={value}
        fullWidth
        slotProps={{ input: { readOnly: true } }}
        onFocus={(event) => event.target.select()}
        sx={{ flex: 1, minWidth: 0 }}
      />
      {showCopyButton && (
        <Button
          variant="outlined"
          onClick={() => {
            void copy(value).then((ok) => {
              if (ok) onCopied?.();
              else onError?.();
            });
          }}
          sx={{ flexShrink: 0, minHeight: { sm: 56 } }}
        >
          {copied && copiedLabel ? copiedLabel : copyLabel}
        </Button>
      )}
    </Stack>
  );
}
