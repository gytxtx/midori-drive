import CloudQueueRoundedIcon from '@mui/icons-material/CloudQueueRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import LinkOffRoundedIcon from '@mui/icons-material/LinkOffRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PreviewRoundedIcon from '@mui/icons-material/PreviewRounded';
import { Alert, Box, Button, Card, CardContent, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiRoutes, type ShareLanding } from '../../../shared/api';
import { ApiError, api, sharingApi } from '../api';
import DirectoryShareView from '../components/DirectoryShareView';
import EntryIcon from '../components/EntryIcon';
import PreviewDialog from '../components/PreviewDialog';
import EmptyState from '../components/ui/EmptyState';
import ErrorAlert from '../components/ui/ErrorAlert';
import LoadingState from '../components/ui/LoadingState';
import { useConfig } from '../config';
import { errorMessage, shareUnlockErrorMessages } from '../errors';
import { mdRadius } from '../theme';
import { fileKind, formatBytes, isPreviewable, shareContentUrl, shareUrl } from '../util';

export default function SharePage() {
  const { id = '' } = useParams();
  return <ShareContent key={id} id={id} />;
}

function ShareContent({ id }: { id: string }) {
  const { siteName } = useConfig();
  const [response, setResponse] = useState<{ revision: number; landing?: ShareLanding; error?: 'unavailable' | 'connection' | 'locked' }>();
  const [revision, setRevision] = useState(0);
  const [preview, setPreview] = useState(false);
  const [password, setPassword] = useState('');
  const [unlockError, setUnlockError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const state = response?.revision === revision ? response : undefined;
  const endpoint = apiRoutes.share(id);

  useEffect(() => {
    const controller = new AbortController();
    api<ShareLanding>(endpoint, { signal: controller.signal })
      .then((landing) => {
        if (!controller.signal.aborted) setResponse({ revision, landing });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          if (error instanceof ApiError && error.code === 'SHARE_PASSWORD_REQUIRED') setResponse({ revision, error: 'locked' });
          else setResponse({ revision, error: error instanceof ApiError && error.status === 404 ? 'unavailable' : 'connection' });
        }
      });
    return () => controller.abort();
  }, [endpoint, revision]);

  const unlock = async () => {
    setUnlocking(true);
    setUnlockError('');
    try {
      await sharingApi.unlock(id, password);
      setPassword('');
      setRevision((value) => value + 1);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) setResponse({ revision, error: 'unavailable' });
      else setUnlockError(errorMessage(error, '暂时无法验证密码，请重试。', shareUnlockErrorMessages));
    } finally {
      setUnlocking(false);
    }
  };

  const handleDirectoryLocked = useCallback(() => setResponse({ revision, error: 'locked' }), [revision]);
  const landing = state?.landing;
  const file = landing && 'file' in landing ? landing.file : undefined;
  const directory = landing && 'directory' in landing ? landing.directory : undefined;
  const kind = file ? fileKind(file.name, file.contentType) : 'other';
  const download = shareContentUrl(id);

  return (
    <Box
      component="main"
      id="main-content"
      sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2.5, bgcolor: 'var(--md-app-bg)' }}
    >
      <Card sx={{ width: '100%', maxWidth: directory ? 640 : 496, borderRadius: mdRadius.panel }}>
        <CardContent sx={{ p: { xs: 3, sm: 4 }, '&:last-child': { pb: { xs: 3, sm: 4 } } }}>
          <Stack spacing={2.5}>
            <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
              <Box
                sx={{
                  width: 34,
                  height: 34,
                  borderRadius: mdRadius.badge,
                  display: 'grid',
                  placeItems: 'center',
                  bgcolor: 'var(--md-sys-color-primary-container)',
                  color: 'var(--md-sys-color-on-primary-container)',
                }}
              >
                <CloudQueueRoundedIcon sx={{ fontSize: 20 }} />
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ fontWeight: 500 }}>
                {siteName} {directory ? '目录分享' : '文件分享'}
              </Typography>
            </Stack>

            {!state && <LoadingState layout="inline" py={4} size={24} label="正在打开分享链接" text="正在读取分享信息…" />}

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
                <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                  <Box
                    sx={{
                      width: 44,
                      height: 44,
                      borderRadius: mdRadius.control,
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
              <ErrorAlert retryPlacement="below" onRetry={() => setRevision((value) => value + 1)}>
                暂时无法读取分享链接。
              </ErrorAlert>
            )}

            {directory && <DirectoryShareView id={id} name={directory.name} onLocked={handleDirectoryLocked} />}

            {file && (
              <Stack spacing={2} sx={{ alignItems: 'flex-start' }}>
                <Box
                  sx={{
                    width: '100%',
                    p: 2.5,
                    borderRadius: mdRadius.tile,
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
