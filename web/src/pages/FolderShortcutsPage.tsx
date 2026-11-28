import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import { Alert, Box, Button, Card, CardContent, CircularProgress, Divider, IconButton, Stack, Tooltip, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, postJson } from '../api';
import EmptyState from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import StatusChip from '../components/ui/StatusChip';
import type { FolderShortcut, FolderShortcuts } from '../types';
import { browseUrl } from '../util';

export default function FolderShortcutsPage() {
  const [folders, setFolders] = useState<FolderShortcuts>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<FolderShortcuts>('/api/folder-shortcuts', { signal: controller.signal }).then(setFolders, () => {
      if (!controller.signal.aborted) setError('暂时无法读取目录。');
    });
    return () => controller.abort();
  }, [retry]);

  const update = async (action: 'unfavorite' | 'clear-recent', folder: FolderShortcut = { space: 'public', path: '' }) => {
    setBusy(true);
    setError('');
    try {
      await postJson('/api/folder-shortcuts', { action, ...folder });
      setFolders(
        (current) =>
          current &&
          (action === 'unfavorite'
            ? {
                ...current,
                favorites: current.favorites.filter(({ path, space }) => path !== folder.path || space !== folder.space),
              }
            : { ...current, recent: [] }),
      );
    } catch {
      setError('暂时无法更新目录，请重试。');
    } finally {
      setBusy(false);
    }
  };

  const renderRows = (items: FolderShortcut[], editable = false) => (
    <Stack divider={<Divider flexItem />} sx={{ mt: 1.5 }}>
      {items.map((folder) => (
        <Box key={`${folder.space}:${folder.path}`} sx={{ display: 'flex', alignItems: 'center', gap: 1.25, py: 1, minWidth: 0 }}>
          <FolderRoundedIcon sx={{ color: 'var(--md-sys-color-primary)', fontSize: 22, flexShrink: 0 }} />
          <Box
            component={Link}
            to={browseUrl(folder.path, folder.space)}
            sx={{
              flex: 1,
              minWidth: 0,
              textDecoration: 'none',
              color: 'inherit',
              '&:hover': { textDecoration: 'underline' },
            }}
          >
            <Typography variant="body2" fontWeight={500} sx={{ overflowWrap: 'anywhere' }}>
              {folder.path ? `/${folder.path}` : '根目录'}
            </Typography>
          </Box>
          <StatusChip
            label={folder.space === 'private' ? '我的空间' : '公开区'}
            tone={folder.space === 'private' ? 'primary' : 'neutral'}
          />
          {editable && (
            <Tooltip title="取消收藏">
              <IconButton size="small" disabled={busy} onClick={() => void update('unfavorite', folder)} aria-label="取消收藏">
                <StarRoundedIcon fontSize="small" color="primary" />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      ))}
    </Stack>
  );

  return (
    <Box
      sx={{
        maxWidth: 960,
        mx: 'auto',
        px: { xs: 2, md: 3 },
        pt: { xs: 1.5, md: 2.5 },
        pb: { xs: 'calc(88px + env(safe-area-inset-bottom))', md: 5 },
      }}
    >
      <Stack spacing={2.5}>
        <PageHeader title="收藏与最近目录" subtitle="快速回到常访问的公开或私有目录。" />

        {error && (
          <Alert
            severity="error"
            action={
              !folders && (
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    setError('');
                    setRetry((value) => value + 1);
                  }}
                >
                  重试
                </Button>
              )
            }
          >
            {error}
          </Alert>
        )}

        {!folders && !error && (
          <Box sx={{ py: 4, display: 'grid', placeItems: 'center' }}>
            <CircularProgress size={26} aria-label="正在读取收藏" />
          </Box>
        )}

        {folders && (
          <Stack spacing={2}>
            <Card component="section">
              <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
                <Stack direction="row" spacing={1} alignItems="center">
                  <StarBorderRoundedIcon color="primary" />
                  <Typography component="h2" variant="h6">
                    收藏目录
                  </Typography>
                </Stack>
                {folders.favorites.length ? (
                  renderRows(folders.favorites, true)
                ) : (
                  <EmptyState
                    icon={<StarBorderRoundedIcon />}
                    title="还没有收藏的目录"
                    description="在目录页点击路径旁的星标即可加入收藏。"
                  />
                )}
              </CardContent>
            </Card>

            <Card component="section">
              <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
                <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between">
                  <Stack direction="row" spacing={1} alignItems="center">
                    <HistoryRoundedIcon color="primary" />
                    <Typography component="h2" variant="h6">
                      最近访问
                    </Typography>
                  </Stack>
                  {folders.recent.length > 0 && (
                    <Button
                      size="small"
                      startIcon={<DeleteSweepOutlinedIcon fontSize="small" />}
                      disabled={busy}
                      onClick={() => void update('clear-recent')}
                    >
                      清除记录
                    </Button>
                  )}
                </Stack>
                {folders.recent.length ? (
                  renderRows(folders.recent)
                ) : (
                  <EmptyState
                    icon={<HistoryRoundedIcon />}
                    title="还没有最近访问记录"
                    description="浏览目录后，这里会保留近期打开过的路径。"
                  />
                )}
              </CardContent>
            </Card>
          </Stack>
        )}
      </Stack>
    </Box>
  );
}
