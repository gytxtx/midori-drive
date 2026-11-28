import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, List, ListItem, Stack, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { api, postJson } from '../api';
import type { FolderShortcut, FolderShortcuts } from '../types';
import { browseUrl } from '../util';

export default function FolderShortcutsPage() {
  const [folders, setFolders] = useState<FolderShortcuts>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api<FolderShortcuts>('/api/folder-shortcuts', { signal: controller.signal })
      .then(setFolders, () => { if (!controller.signal.aborted) setError('暂时无法读取目录。'); });
    return () => controller.abort();
  }, [retry]);

  const update = async (action: 'unfavorite' | 'clear-recent', folder: FolderShortcut = { space: 'public', path: '' }) => {
    setBusy(true);
    setError('');
    try {
      await postJson('/api/folder-shortcuts', { action, ...folder });
      setFolders((current) => current && (action === 'unfavorite'
        ? { ...current, favorites: current.favorites.filter(({ path, space }) => path !== folder.path || space !== folder.space) }
        : { ...current, recent: [] }));
    } catch {
      setError('暂时无法更新目录，请重试。');
    } finally {
      setBusy(false);
    }
  };

  const list = (items: FolderShortcut[], editable = false) => (
    <List disablePadding>
      {items.map((folder) => (
        <ListItem disableGutters divider key={`${folder.space}:${folder.path}`} sx={{ gap: 1, justifyContent: 'space-between' }}>
          <Button component={Link} to={browseUrl(folder.path, folder.space)} sx={{ textAlign: 'left', overflowWrap: 'anywhere', minWidth: 0 }}>
            {folder.space === 'private' ? '私有区' : '公开区'} /{folder.path}
          </Button>
          {editable && <Button size="small" sx={{ flexShrink: 0 }} disabled={busy}
            onClick={() => void update('unfavorite', folder)}>取消收藏</Button>}
        </ListItem>
      ))}
    </List>
  );

  return (
    <Stack component="section" spacing={2} sx={{
      m: { xs: 0, md: 2 },
      p: { xs: 2, sm: 3 },
      pb: { xs: 'calc(84px + env(safe-area-inset-bottom))', md: 3 },
      bgcolor: 'var(--md-sys-color-surface-container-low)',
      borderRadius: { md: '28px' },
    }}>
      <Typography variant="h5" component="h1">收藏与最近目录</Typography>
      {error && <Alert severity="error" action={!folders && <Button onClick={() => { setError(''); setRetry((value) => value + 1); }}>重试</Button>}>{error}</Alert>}
      {!folders && !error && <CircularProgress size={24} aria-label="正在读取收藏" />}
      {folders && (
        <>
          <Box>
            <Typography component="h2" variant="h6">收藏</Typography>
            {folders.favorites.length ? list(folders.favorites, true) : <Typography color="text.secondary">还没有收藏的目录。</Typography>}
          </Box>
          <Box>
            <Stack direction="row" spacing={2} alignItems="center">
              <Typography component="h2" variant="h6">最近目录</Typography>
              {folders.recent.length > 0 && <Button size="small" disabled={busy} onClick={() => void update('clear-recent')}>清除记录</Button>}
            </Stack>
            {folders.recent.length ? list(folders.recent) : <Typography color="text.secondary">还没有最近访问的目录。</Typography>}
          </Box>
        </>
      )}
    </Stack>
  );
}
