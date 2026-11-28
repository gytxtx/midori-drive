import CloudQueueRoundedIcon from '@mui/icons-material/CloudQueueRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import LinkOffRoundedIcon from '@mui/icons-material/LinkOffRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PreviewRoundedIcon from '@mui/icons-material/PreviewRounded';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError, api, postJson } from '../api';
import EntryIcon from '../components/EntryIcon';
import PreviewDialog from '../components/PreviewDialog';
import EmptyState from '../components/ui/EmptyState';
import { useConfig } from '../config';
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
      <Card sx={{ width: '100%', maxWidth: 496, borderRadius: '28px', bgcolor: 'var(--md-sys-color-surface-container-low)' }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 }, '&:last-child': { pb: { xs: 3, sm: 4 } } }}>
          <Stack spacing={2.5}>
            <Stack direction="row" spacing={1.25} alignItems="center">
              <Box
                sx={{
                  width: 34,
                  height: 34,
                  borderRadius: '10px',
                  display: 'grid',
                  placeItems: 'center',
                  bgcolor: 'var(--md-sys-color-primary-container)',
                  color: 'var(--md-sys-color-on-primary-container)',
                }}
              >
                <CloudQueueRoundedIcon sx={{ fontSize: 20 }} />
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>
                {siteName} 文件分享
              </Typography>
            </Stack>

            {!state && (
              <Box sx={{ py: 4, display: 'flex', alignItems: 'center', gap: 1.5 }}>
                <CircularProgress size={24} aria-label="正在打开分享链接" />
                <Typography variant="body2" color="text.secondary">
                  正在读取分享信息…
                </Typography>
              </Box>
            )}

            {state?.error === 'unavailable' && (
              <EmptyState
                icon={<LinkOffRoundedIcon />}
                title="分享链接不可用"
                description="该链接可能已过期、被撤销，或原文件已被移除。"
                actions={
                  <Button component={Link} to="/" variant="outlined">
                    前往公开区
                  </Button>
                }
              />
            )}

            {state?.error === 'locked' && (
              <Stack
                component="form"
                spacing={2}
                sx={{ width: '100%' }}
                onSubmit={(event) => {
                  event.preventDefault();
                  if (password && !unlocking) void unlock();
                }}
              >
                <Stack direction="row" spacing={1.25} alignItems="center">
                  <Box
                    sx={{
                      width: 44,
                      height: 44,
                      borderRadius: '14px',
                      display: 'grid',
                      placeItems: 'center',
                      bgcolor: 'var(--md-sys-color-secondary-container)',
                      color: 'var(--md-sys-color-on-secondary-container)',
                    }}
                  >
                    <LockOutlinedIcon />
                  </Box>
                  <Box>
                    <Typography component="h1" variant="h6">
                      此分享受密码保护
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      请输入分享密码以查看并下载文件
                    </Typography>
                  </Box>
                </Stack>
                <TextField
                  label="分享密码"
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  value={password}
                  disabled={unlocking}
                  onChange={(event) => setPassword(event.target.value)}
                  slotProps={{ htmlInput: { maxLength: 128 } }}
                  fullWidth
                />
                {unlockError && <Alert severity="error">{unlockError}</Alert>}
                <Button type="submit" variant="contained" disabled={!password || unlocking} sx={{ minHeight: 44 }}>
                  {unlocking ? '正在验证…' : '解锁分享'}
                </Button>
              </Stack>
            )}

            {state?.error === 'connection' && (
              <Stack spacing={2} alignItems="flex-start">
                <Alert severity="error" sx={{ width: '100%' }}>
                  暂时无法读取分享链接。
                </Alert>
                <Button
                  variant="outlined"
                  onClick={() => {
                    setState(null);
                    setRevision((value) => value + 1);
                  }}
                >
                  重试
                </Button>
              </Stack>
            )}

            {file && (
              <Stack spacing={2} alignItems="flex-start">
                <Box
                  sx={{
                    width: '100%',
                    p: 2.5,
                    borderRadius: '20px',
                    bgcolor: 'var(--md-sys-color-surface-container)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 2,
                  }}
                >
                  <EntryIcon kind={kind} size={44} />
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography component="h1" variant="h6" sx={{ overflowWrap: 'anywhere' }}>
                      {file.name}
                    </Typography>
                    <Typography variant="body2" color="text.secondary" className="md-tabular" sx={{ mt: 0.25 }}>
                      {formatBytes(file.size)}
                    </Typography>
                  </Box>
                </Box>

                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', width: '100%' }}>
                  <Button variant="contained" startIcon={<DownloadRoundedIcon />} href={download} download sx={{ minHeight: 44, px: 3 }}>
                    下载文件
                  </Button>
                  {isPreviewable(kind, file.name) && (
                    <Button
                      variant="outlined"
                      startIcon={<PreviewRoundedIcon />}
                      onClick={() => setPreview(true)}
                      sx={{ minHeight: 44, px: 2.5 }}
                    >
                      在线预览
                    </Button>
                  )}
                </Stack>

                <PreviewDialog
                  file={preview ? file : null}
                  links={{ inline: `${download}?inline=1`, download, copy: shareUrl(id) }}
                  onClose={() => setPreview(false)}
                />
              </Stack>
            )}
          </Stack>
        </CardContent>
      </Card>
    </Box>
  );
}
