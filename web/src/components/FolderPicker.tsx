import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import { Box, Button, List, ListItemButton, ListItemIcon, ListItemText, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccountScope } from '../account-scope';
import { api } from '../api';
import { mdRadius, mdSurface } from '../theme';
import type { ListResponse, Space } from '../types';
import { driveApi, joinPath, parentPath, withAccount } from '../util';
import EmptyState from './ui/EmptyState';
import LoadingState from './ui/LoadingState';

export default function FolderPicker({
  space,
  folder,
  onChange,
  disabled,
}: {
  space: Space;
  folder: string;
  onChange: (folder: string) => void;
  disabled?: boolean;
}) {
  const [page, setPage] = useState<{ folder: string; names: string[]; cursor: string | null }>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [failedCursor, setFailedCursor] = useState<string>();
  const request = useRef<AbortController | undefined>(undefined);
  const accountId = useAccountScope();

  const load = useCallback(
    async (target: string, cursor?: string) => {
      request.current?.abort();
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      setFailed(false);
      try {
        const query = new URLSearchParams({ path: target });
        if (cursor) query.set('cursor', cursor);
        const response = await api<ListResponse>(withAccount(`${driveApi(space, 'entries')}?${query}`, accountId), {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const names = response.entries.flatMap((entry) => (entry.type === 'folder' ? [entry.name] : []));
        setPage((previous) => ({
          folder: target,
          names: cursor && previous?.folder === target ? [...previous.names, ...names] : names,
          cursor: response.cursor,
        }));
      } catch {
        if (!controller.signal.aborted) {
          setFailed(true);
          setFailedCursor(cursor);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    },
    [space, accountId],
  );

  useEffect(() => {
    void load(folder);
    return () => request.current?.abort();
  }, [folder, load]);

  const shown = page?.folder === folder ? page : undefined;
  return (
    <Box>
      <Typography variant="subtitle2" sx={{ overflowWrap: 'anywhere' }}>
        {space === 'public' ? '公开目录' : '目标目录'} /{folder}
      </Typography>
      {folder && (
        <Button onClick={() => onChange(parentPath(folder))} disabled={disabled}>
          上一级
        </Button>
      )}
      <List
        dense
        disablePadding
        aria-label="子目录"
        sx={{
          maxHeight: 220,
          overflow: 'auto',
          mt: 1,
          borderRadius: mdRadius.control,
          bgcolor: mdSurface.card,
          '& .MuiListItemButton-root': {
            borderRadius: mdRadius.badge,
            '@media (pointer: coarse)': { minHeight: 44 },
            mx: 0.5,
            my: 0.25,
          },
        }}
      >
        {shown?.names.map((name) => (
          <ListItemButton key={name} disabled={disabled} onClick={() => onChange(joinPath(folder, name))}>
            <ListItemIcon sx={{ minWidth: 32, color: 'var(--md-sys-color-primary)' }}>
              <FolderOutlinedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText primary={name} sx={{ overflowWrap: 'anywhere' }} />
          </ListItemButton>
        ))}
        {!loading && !failed && shown && shown.names.length === 0 && !shown.cursor && (
          <Box component="li" sx={{ listStyle: 'none' }}>
            <EmptyState compact icon={<FolderOutlinedIcon />} title="当前目录下没有子文件夹" />
          </Box>
        )}
        {!loading && !failed && shown && shown.names.length === 0 && shown.cursor && (
          <Box component="li" sx={{ listStyle: 'none' }}>
            <EmptyState compact icon={<FolderOutlinedIcon />} title="本页没有子文件夹，继续加载可查看其余目录。" />
          </Box>
        )}
      </List>
      {loading && <LoadingState layout="bare" size={20} label="正在读取子目录" mt={1} />}
      {!loading && !failed && shown?.cursor && (
        <Button disabled={disabled} onClick={() => void load(folder, shown.cursor!)}>
          加载更多目录
        </Button>
      )}
      {failed && (
        <Button disabled={disabled} color="error" onClick={() => void load(folder, failedCursor)}>
          重新读取目录
        </Button>
      )}
    </Box>
  );
}
