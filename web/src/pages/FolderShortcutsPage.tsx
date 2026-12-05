import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import HistoryRoundedIcon from '@mui/icons-material/HistoryRounded';
import StarBorderRoundedIcon from '@mui/icons-material/StarBorderRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import { Button, IconButton, Link, List, ListItem, Stack, Tooltip, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import { shortcutsApi } from '../api';
import EmptyState from '../components/ui/EmptyState';
import ErrorAlert from '../components/ui/ErrorAlert';
import LoadingState from '../components/ui/LoadingState';
import PageContainer from '../components/ui/PageContainer';
import PageHeader from '../components/ui/PageHeader';
import SectionCard from '../components/ui/SectionCard';
import StatusChip from '../components/ui/StatusChip';
import { mdRadius, mdSurface } from '../theme';
import type { FolderShortcut, FolderShortcuts } from '../types';
import { browseUrl } from '../util';

export default function FolderShortcutsPage() {
  const [folders, setFolders] = useState<FolderShortcuts>();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ attempt: number; message: string }>();
  const [attempt, setAttempt] = useState(0);
  const error = failure?.attempt === attempt ? failure.message : undefined;

  useEffect(() => {
    const controller = new AbortController();
    shortcutsApi.list(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setFolders(value);
      },
      () => {
        if (!controller.signal.aborted) setFailure({ attempt, message: '暂时无法读取目录。' });
      },
    );
    return () => controller.abort();
  }, [attempt]);

  const update = async (action: 'unfavorite' | 'clear-recent', folder: FolderShortcut = { space: 'public', path: '' }) => {
    setBusy(true);
    setFailure(undefined);
    try {
      if (action === 'unfavorite') await shortcutsApi.unfavorite(folder);
      else await shortcutsApi.clearRecent();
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
      setFailure({ attempt, message: '暂时无法更新目录，请重试。' });
    } finally {
      setBusy(false);
    }
  };

  const renderRows = (items: FolderShortcut[], editable = false) => (
    <List disablePadding sx={{ mt: 2, display: 'grid', gap: 1 }}>
      {items.map((folder) => (
        <ListItem
          key={`${folder.space}:${folder.path}`}
          sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1, minWidth: 0, borderRadius: mdRadius.control, bgcolor: mdSurface.card }}
        >
          <FolderRoundedIcon color="primary" fontSize="small" />
          <Link
            component={RouterLink}
            to={browseUrl(folder.path, folder.space)}
            sx={{
              flex: 1,
              minWidth: 0,
              minHeight: 44,
              display: 'flex',
              alignItems: 'center',
              textDecoration: 'none',
              color: 'inherit',
              '&:hover': { textDecoration: 'underline' },
            }}
          >
            <Typography variant="body2" sx={{ fontWeight: 500, overflowWrap: 'anywhere' }}>
              {folder.path ? `/${folder.path}` : '根目录'}
            </Typography>
          </Link>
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
        </ListItem>
      ))}
    </List>
  );

  return (
    <PageContainer maxWidth={960}>
      <PageHeader title="收藏与最近目录" subtitle="快速回到常访问的公开或私有目录。" />

      {error && <ErrorAlert onRetry={!folders ? () => setAttempt((value) => value + 1) : undefined}>{error}</ErrorAlert>}

      {!folders && !error && <LoadingState py={4} size={26} label="正在读取收藏" />}

      {folders && (
        <Stack spacing={2}>
          <SectionCard title="收藏目录" icon={<StarBorderRoundedIcon color="primary" />} padding="compact">
            {folders.favorites.length ? (
              renderRows(folders.favorites, true)
            ) : (
              <EmptyState icon={<StarBorderRoundedIcon />} title="还没有收藏的目录" description="在目录页点击路径旁的星标即可加入收藏。" />
            )}
          </SectionCard>

          <SectionCard
            title="最近访问"
            icon={<HistoryRoundedIcon color="primary" />}
            padding="compact"
            actions={
              folders.recent.length > 0 && (
                <Button
                  size="small"
                  startIcon={<DeleteSweepOutlinedIcon fontSize="small" />}
                  disabled={busy}
                  onClick={() => void update('clear-recent')}
                >
                  清除记录
                </Button>
              )
            }
          >
            {folders.recent.length ? (
              renderRows(folders.recent)
            ) : (
              <EmptyState icon={<HistoryRoundedIcon />} title="还没有最近访问记录" description="浏览目录后，这里会保留近期打开过的路径。" />
            )}
          </SectionCard>
        </Stack>
      )}
    </PageContainer>
  );
}
