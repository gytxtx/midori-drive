import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { useState } from 'react';
import { useAccountScope } from '../account-scope';
import { postJson } from '../api';
import { errorMessage, moveErrorMessages } from '../errors';
import type { FileEntry } from '../types';
import { driveApi, joinPath, withAccount } from '../util';
import FolderPicker from './FolderPicker';

export default function MoveDialog({
  path,
  files,
  onClose,
  onMoved,
}: {
  path: string;
  files: FileEntry[];
  onClose: () => void;
  onMoved: () => void;
}) {
  const single = files.length === 1 ? files[0] : null;
  const accountId = useAccountScope();
  const [folder, setFolder] = useState(path);
  const [name, setName] = useState(single?.name ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      await postJson(withAccount(driveApi('private', 'moves'), accountId), {
        folder,
        files: files.map((file) => ({
          path: joinPath(path, file.name),
          version: file.version,
          ...(single && name !== file.name ? { name } : {}),
        })),
      });
      onMoved();
    } catch (cause) {
      setError(errorMessage(cause, '移动失败，请重试。', moveErrorMessages));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open fullWidth maxWidth="sm" aria-labelledby="move-title" onClose={() => !busy && onClose()}>
      <DialogTitle id="move-title">{single ? '移动或重命名文件' : `移动 ${files.length} 个文件`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          {single && <TextField label="文件名" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />}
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
          disabled={busy || (single !== null && !name.trim()) || (path === folder && name === (single?.name ?? ''))}
        >
          {busy ? '正在保存…' : '保存'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
