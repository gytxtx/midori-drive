import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useId, useState } from 'react';
import { storageApi } from '../../api';
import { errorMessage } from '../../errors';
import type { Space } from '../../types';
import { type Backend, kindLabel, type Mount, supportsSpace } from './useStorageAdmin';

interface MountDialogProps {
  open: boolean;
  space: Space;
  mount?: Mount;
  backends: Backend[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/** Create/edit dialog for a mount inside one space. */
export default function MountDialog({ open, space, mount, backends, onClose, onSaved }: MountDialogProps) {
  const titleId = useId();
  const [name, setName] = useState('');
  const [backendId, setBackendId] = useState('');
  const [rootPrefix, setRootPrefix] = useState('');
  const [writable, setWritable] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const availableBackends = backends.filter(({ kind, config }) => supportsSpace(kind, config.binding, space));

  useEffect(() => {
    if (!open) return;
    setError('');
    setBusy(false);
    setName(mount?.name ?? '');
    setBackendId(mount?.backendId ?? backends.find(({ kind, config }) => supportsSpace(kind, config.binding, space))?.id ?? '');
    setRootPrefix(mount?.rootPrefix ?? '');
    setWritable(mount?.writable ?? true);
  }, [open, mount, backends, space]);

  const save = async () => {
    setError('');
    setBusy(true);
    try {
      if (mount) {
        const updated = await storageApi.updateMount(mount.id, { name, rootPrefix, writable });
        if (updated.rootPrefix !== mount.rootPrefix) window.dispatchEvent(new Event('md-stats-changed'));
      } else {
        await storageApi.createMount({
          space,
          name,
          backendId,
          rootPrefix,
          writable,
        });
      }
      await onSaved();
    } catch (caught) {
      setError(errorMessage(caught, '保存失败。'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
      slotProps={{ paper: { 'aria-busy': busy } }}
    >
      <DialogTitle id={titleId}>{mount ? '编辑存储位置' : `添加${space === 'public' ? '公开区' : '私有区'}挂载`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            label="挂载名或 /"
            value={name}
            onChange={(event) => setName(event.target.value)}
            helperText="输入 / 可将文件直接显示在空间根目录。"
          />
          <TextField
            select
            label="存储后端"
            value={backendId}
            onChange={(event) => setBackendId(event.target.value)}
            disabled={Boolean(mount)}
          >
            {availableBackends.map((backend) => (
              <MenuItem key={backend.id} value={backend.id}>
                {backend.name}（{kindLabel(backend.kind)}）
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="根前缀"
            value={rootPrefix}
            onChange={(event) => setRootPrefix(event.target.value)}
            helperText={mount ? '留空表示桶根。修改前缀会切换挂载位置，桶内文件保留原位。' : '留空表示桶根。同一存储下的根前缀不能重叠。'}
          />
          {mount && space === 'private' && rootPrefix !== mount.rootPrefix && (
            <Typography variant="body2" color="text.secondary">
              切回原前缀时会恢复原有目录索引。
            </Typography>
          )}
          <FormControlLabel
            control={<Switch checked={writable} onChange={(event) => setWritable(event.target.checked)} />}
            label="允许管理员写入"
          />
          {mount && !mount.enabled && <Alert severity="info">该挂载已卸载。保存修改不会自动恢复，请在列表中使用“恢复”。</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button variant="contained" loading={busy} onClick={() => void save()} disabled={busy}>
          {busy ? '正在保存…' : '保存'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
