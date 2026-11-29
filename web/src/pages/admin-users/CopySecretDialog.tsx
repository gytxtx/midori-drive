import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from '@mui/material';
import { type ReactNode, useId } from 'react';
import CopyField from '../../components/ui/CopyField';

interface CopySecretDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  value: string;
  copyLabel: string;
  onClose: () => void;
}

/** One-time secret modal (invite link or temporary password) with a copyable read-only field. */
export default function CopySecretDialog({ open, title, description, value, copyLabel, onClose }: CopySecretDialogProps) {
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby={titleId}>
      <DialogTitle id={titleId}>{title}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 1.5 }}>{description}</DialogContentText>
        <CopyField value={value} copyLabel={copyLabel} ariaLabel={title} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>关闭</Button>
      </DialogActions>
    </Dialog>
  );
}
