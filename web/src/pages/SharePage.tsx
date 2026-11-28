import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PreviewRoundedIcon from '@mui/icons-material/PreviewRounded';
import { useParams } from 'react-router-dom';
import { api, ApiError, postJson } from '../api';
import { useConfig } from '../config';
import EntryIcon from '../components/EntryIcon';
import PreviewDialog from '../components/PreviewDialog';
import type { FileEntry } from '../types';
import { fileKind, formatBytes, isPreviewable, shareUrl } from '../util';

type SharedFile = Pick<FileEntry, 'name' | 'size' | 'contentType'>;

export default function SharePage() {
  const { id = '' } = useParams();
  return <ShareContent key={id} id={id} />;
}

function ShareContent({ id }: { id: string }) {
  const { siteName } = useConfig();
  const [state, setState] = useState<{ file?: SharedFile; error?: 'unavailable' | 'connection' | 'locked' } | null>(null);
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState(false);
  const [password, setPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const endpoint = `/api/share/${encodeURIComponent(id)}`;

  useEffect(() => {
    const controller = new AbortController();
    api<{ file: SharedFile }>(endpoint, { signal: controller.signal })
      .then(({ file }) => {
        if (!controller.signal.aborted) setState({ file });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          if (error instanceof ApiError && error.code === 'SHARE_PASSWORD_REQUIRED') setState({ error: 'locked' });
          else setState({ error: error instanceof ApiError && error.status === 404 ? 'unavailable' : 'connection' });
        }
      });
    return () => controller.abort();
  }, [endpoint, revision]);

  const unlock = async () => {
    setUnlocking(true);
    setUnlockError('');
    try {
      await postJson(`${endpoint}/unlock`, { password });
      setPassword('');
      setState(null);
      setRevision((value) => value + 1);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setState({ error: 'unavailable' });
      else if (error instanceof ApiError && error.status === 429) setUnlockError('尝试过于频繁，请稍后重试。');
      else if (error instanceof ApiError && error.code === 'WRONG_SHARE_PASSWORD') setUnlockError('分享密码不正确。');
      else setUnlockError('暂时无法验证密码，请重试。');
    } finally {
      setUnlocking(false);
    }
  };

  const file = state?.file;
  const kind = file ? fileKind(file.name, file.contentType) : 'other';
  const download = `${endpoint}/file`;

  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2.5, bgcolor: 'var(--md-app-bg)' }}>
      <Paper elevation={0} sx={{ width: '100%', maxWidth: 488, borderRadius: '28px', p: { xs: 3, sm: 4 } }}>
        <Stack spacing={2} alignItems="flex-start">
          <Typography variant="body2" color="text.secondary">{siteName} · 文件分享</Typography>
          {!state && <CircularProgress size={28} aria-label="正在打开分享链接" />}
          {state?.error === 'unavailable' && <Typography component="h1" variant="h5">链接不可用</Typography>}
          {state?.error === 'locked' && (
            <Stack component="form" spacing={2} sx={{ width: '100%' }} onSubmit={(event) => {
              event.preventDefault();
              if (password && !unlocking) void unlock();
            }}>
              <Typography component="h1" variant="h5">此分享需要密码</Typography>
              <TextField label="分享密码" type="password" autoComplete="current-password" autoFocus
                value={password} disabled={unlocking} onChange={(event) => setPassword(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 128 } }} />
              {unlockError && <Alert severity="error">{unlockError}</Alert>}
              <Button type="submit" variant="contained" disabled={!password || unlocking}>打开分享</Button>
            </Stack>
          )}
          {state?.error === 'connection' && (
            <>
              <Alert severity="error">暂时无法读取分享链接。</Alert>
              <Button onClick={() => { setState(null); setRevision((value) => value + 1); }}>重试</Button>
            </>
          )}
          {file && (
            <>
              <EntryIcon kind={kind} size={44} />
              <Typography component="h1" variant="h5" sx={{ maxWidth: '100%', overflowWrap: 'anywhere' }}>{file.name}</Typography>
              <Typography variant="body2" color="text.secondary">{formatBytes(file.size)}</Typography>
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', pt: 1 }}>
                <Button variant="contained" startIcon={<DownloadRoundedIcon />} href={download} download>下载</Button>
                {isPreviewable(kind, file.name) && <Button variant="outlined" startIcon={<PreviewRoundedIcon />} onClick={() => setPreview(true)}>预览</Button>}
              </Stack>
              <PreviewDialog
                file={preview ? file : null}
                links={{ inline: `${download}?inline=1`, download, copy: shareUrl(id) }}
                onClose={() => setPreview(false)}
              />
            </>
          )}
        </Stack>
      </Paper>
    </Box>
  );
}
