import StarOutlineRoundedIcon from '@mui/icons-material/StarOutlineRounded';
import StarRoundedIcon from '@mui/icons-material/StarRounded';
import { IconButton, Tooltip } from '@mui/material';
import { useEffect, useState } from 'react';
import { ApiError, api, postJson } from '../api';
import type { FolderShortcuts, Space } from '../types';

export default function FavoriteFolderButton({ space, path, onError }: { space: Space; path: string; onError: (message: string) => void }) {
  const [folders, setFolders] = useState<FolderShortcuts['favorites']>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    api<FolderShortcuts>('/api/folder-shortcuts', { signal: controller.signal }).then(
      ({ favorites }) => setFolders(favorites),
      () => {
        if (!controller.signal.aborted) setFolders([]);
      },
    );
    return () => controller.abort();
  }, []);

  const favorite = folders?.some((item) => item.path === path && item.space === space) ?? false;
  const toggle = async () => {
    setBusy(true);
    try {
      await postJson('/api/folder-shortcuts', { space, path, action: favorite ? 'unfavorite' : 'favorite' });
      setFolders((current) =>
        favorite ? current?.filter((item) => item.path !== path || item.space !== space) : [...(current ?? []), { space, path }],
      );
    } catch (cause) {
      onError(cause instanceof ApiError && cause.code === 'FAVORITE_LIMIT' ? cause.message : '暂时无法更新收藏，请重试。');
    } finally {
      setBusy(false);
    }
  };

  const label = favorite ? '取消收藏此目录' : '收藏此目录';
  return (
    <Tooltip title={label}>
      <span>
        <IconButton aria-label={label} aria-pressed={favorite} disabled={!folders || busy} onClick={() => void toggle()} size="small">
          {favorite ? <StarRoundedIcon fontSize="small" color="primary" /> : <StarOutlineRoundedIcon fontSize="small" />}
        </IconButton>
      </span>
    </Tooltip>
  );
}
