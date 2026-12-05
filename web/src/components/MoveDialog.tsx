import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { useId, useState } from 'react';
import { useAccountScope } from '../account-scope';
import { postJson } from '../api';
import { errorMessage, moveErrorMessages } from '../errors';
import type { Entry } from '../types';
import { driveApi, joinPath, withAccount } from '../util';
import FolderPicker from './FolderPicker';

export default function MoveDialog({
  path,
  entries,
  onClose,
  onMoved,
}: {
  path: string;
  entries: Entry[];
  onClose: () => void;
  onMoved: () => void;
}) {
  const titleId = useId();
  const single = entries.length === 1 ? entries[0] : null;
  const directory = single?.type === 'folder' ? single : null;
  const accountId = useAccountScope();
  const [folder, setFolder] = useState(path);
  const [name, setName] = useState(single?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const rename = single && name !== single.name ? { name } : {};
      const target = directory
        ? { directory: { path: joinPath(path, directory.name), ...rename } }
        : {
            files: entries
              .filter((entry) => entry.type === 'file')
              .map((file) => ({
                path: joinPath(path, file.name),
                version: file.version,
                ...rename,
              })),
          };
      await postJson(withAccount(driveApi('private', 'moves'), accountId), { folder, ...target });
      onMoved();
    } catch (cause) {
      setError(errorMessage(cause, '移动失败，请重试。', moveErrorMessages));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
      slotProps={{ paper: { 'aria-busy': busy } }}
      onClose={() => !busy && onClose()}
    >
      <DialogTitle id={titleId}>{single ? `移动或重命名${directory ? '文件夹' : '文件'}` : `移动 ${entries.length} 个文件`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {single && (
            <TextField
              label={directory ? '文件夹名' : '文件名'}
              value={name}
              disabled={busy}
              onChange={(event) => setName(event.target.value)}
            />
          )}
          <FolderPicker space="private" folder={folder} onChange={setFolder} disabled={busy} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button
          variant="contained"
          onClick={() => void submit()}
          loading={busy}
          disabled={busy || (single !== null && !name.trim()) || (path === folder && name === (single?.name ?? ''))}
        >
          {busy ? '正在保存…' : '保存'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
