import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { ApiError, postJson } from '../api';
import type { FileEntry, PublishJob } from '../types';
import FolderPicker from './FolderPicker';

export default function PublishDialog({
  file,
  path,
  onClose,
  onQueued,
}: {
  file: FileEntry;
  path: string;
  onClose: () => void;
  onQueued: (job: PublishJob) => void;
}) {
  const [folder, setFolder] = useState('');
  const [name, setName] = useState(file.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [overwriteVersion, setOverwriteVersion] = useState<string>();

  const resetConflict = () => {
    setOverwriteVersion(undefined);
    setError('');
  };

  const selectFolder = (target: string) => {
    setFolder(target);
    resetConflict();
  };

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const job = await postJson<PublishJob>('/api/publish', {
        source: path,
        version: file.version,
        folder,
        name,
        overwriteVersion,
      });
      onQueued(job);
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'ALREADY_EXISTS' && cause.detail?.version) {
        setOverwriteVersion(cause.detail.version);
      } else {
        setOverwriteVersion(undefined);
        if (cause instanceof ApiError && cause.code === 'SOURCE_CHANGED') setError('源文件已变更，请刷新目录后重新选择。');
        else if (cause instanceof ApiError && cause.code === 'DESTINATION_CHANGED') setError('目标位置已变更，请重新确认。');
        else if (cause instanceof ApiError && cause.code === 'DESTINATION_IS_FOLDER')
          setError('目标位置与现有文件或文件夹冲突，请更换名称。');
        else if (cause instanceof ApiError && cause.code === 'BAD_NAME') setError('请输入有效的文件名。');
        else setError('发布任务创建失败，请重试。');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onClose={() => !busy && onClose()} fullWidth maxWidth="sm" aria-labelledby="publish-dialog-title">
      <DialogTitle id="publish-dialog-title">发布到公开区</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 0.5 }}>
          <Typography variant="body2" color="text.secondary">
            复制完成后，访客即可访问公开副本。私有区保留原文件。
          </Typography>
          <TextField
            label="公开文件名"
            value={name}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
              resetConflict();
            }}
            fullWidth
          />
          <FolderPicker space="public" folder={folder} onChange={selectFolder} disabled={busy} />
          {overwriteVersion && <Alert severity="warning">目标目录已有同名文件。覆盖后，该公开直链会指向新版本。</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button variant="contained" onClick={() => void submit()} disabled={busy || !name.trim()}>
          {busy ? '正在加入队列…' : overwriteVersion ? '确认覆盖并发布' : '发布到此目录'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
