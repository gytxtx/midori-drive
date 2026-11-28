import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from '@mui/material';
import { useState } from 'react';
import { useAccountScope } from '../account-scope';
import { ApiError, postJson } from '../api';
import type { FileEntry } from '../types';
import { joinPath, withAccount } from '../util';
import FolderPicker from './FolderPicker';

const moveErrors: Record<string, string> = {
  ALREADY_EXISTS: '目标目录已有同名项目，请更换名称或目录。',
  SOURCE_CHANGED: '源文件已变更，请刷新目录后重试。',
  FOLDER_NOT_FOUND: '目标目录已不存在，请重新选择。',
  BAD_NAME: '请输入有效的文件名。',
  BAD_PATH: '目标路径无效或过长。',
};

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
      await postJson(withAccount('/api/private/move', accountId), {
        folder,
        files: files.map((file) => ({
          path: joinPath(path, file.name),
          version: file.version,
          ...(single && name !== file.name ? { name } : {}),
        })),
      });
      onMoved();
    } catch (cause) {
      setError((cause instanceof ApiError && moveErrors[cause.code]) || '移动失败，请重试。');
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
