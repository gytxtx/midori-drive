import { Box, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, TextField } from '@mui/material';
import { useId } from 'react';
import { formatBytes } from '../../util';
import type { QuotaEdit } from './useAccountsAdmin';

interface QuotaDialogProps {
  state: QuotaEdit | null;
  busy: string | null;
  onChange: (value: string) => void;
  onClose: () => void;
  onSave: () => void;
}

/** MiB-based private-space quota editor. */
export default function QuotaDialog({ state, busy, onChange, onClose, onSave }: QuotaDialogProps) {
  const titleId = useId();
  return (
    <Dialog
      open={state !== null}
      onClose={() => {
        if (busy === null) onClose();
      }}
      aria-labelledby={titleId}
      slotProps={{ paper: { 'aria-busy': busy !== null } }}
      fullWidth
      maxWidth="xs"
    >
      <Box
        component="form"
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <DialogTitle id={titleId}>设置容量限额</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>
            「{state?.account.username}」的私有空间已用 {formatBytes(state?.account.usage.bytes)}。
          </DialogContentText>
          <TextField
            id="account-quota-size"
            autoFocus
            fullWidth
            label="容量限额（MiB）"
            value={state?.value ?? ''}
            onChange={(event) => onChange(event.target.value)}
            slotProps={{ htmlInput: { inputMode: 'decimal' } }}
            disabled={busy !== null}
            error={Boolean(state?.error)}
            helperText={state?.error ?? '留空表示不限额。填写 0 将禁止增加用量。'}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={busy !== null}>
            取消
          </Button>
          <Button type="submit" variant="contained" loading={busy !== null} disabled={busy !== null}>
            {busy !== null ? '正在保存…' : '保存'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
