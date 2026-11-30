import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import { Button, List, ListItem, ListItemButton, ListItemText, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { apiRoutes, type SharedDirectoryPage } from '../../../shared/api';
import { ApiError, api } from '../api';
import { fileKind, formatBytes, joinPath, parentPath, shareContentUrl } from '../util';
import EntryIcon from './EntryIcon';
import EmptyState from './ui/EmptyState';
import ErrorAlert from './ui/ErrorAlert';
import LoadingState from './ui/LoadingState';

export default function DirectoryShareView({ id, name, onLocked }: { id: string; name: string; onLocked: () => void }) {
  const [path, setPath] = useState('');
  const [trail, setTrail] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const cursor = trail.at(-1);
  const query = new URLSearchParams({ path, ...(cursor && { cursor }) });
  const endpoint = `${apiRoutes.shareEntries(id)}?${query}`;
  const [result, setResult] = useState<{ endpoint: string; revision: number; page?: SharedDirectoryPage; error?: string }>();
  const state = result?.endpoint === endpoint && result.revision === revision ? result : undefined;

  useEffect(() => {
    const controller = new AbortController();
    api<SharedDirectoryPage>(endpoint, { signal: controller.signal }).then(
      (page) => {
        if (!controller.signal.aborted) setResult({ endpoint, revision, page });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.code === 'SHARE_PASSWORD_REQUIRED') {
          onLocked();
          return;
        }
        const message = error instanceof ApiError && error.status === 404 ? '该目录或分享链接已不可用。' : '暂时无法读取目录。';
        setResult({ endpoint, revision, error: message });
      },
    );
    return () => controller.abort();
  }, [endpoint, onLocked, revision]);

  const goTo = (next: string) => {
    setPath(next);
    setTrail([]);
  };
  const page = state?.page;
  const nextCursor = page?.cursor;
  return (
    <Stack spacing={1.5}>
      <Typography component="h1" variant="h6" sx={{ overflowWrap: 'anywhere' }}>
        {name}
      </Typography>
      {path && (
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
          <Button startIcon={<ArrowUpwardRoundedIcon />} onClick={() => goTo(parentPath(path))}>
            上一级
          </Button>
          <Typography variant="body2" color="text.secondary" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            {path}
          </Typography>
        </Stack>
      )}
      {!state && <LoadingState layout="inline" label="正在读取目录" />}
      {state?.error && <ErrorAlert onRetry={() => setRevision((value) => value + 1)}>{state.error}</ErrorAlert>}
      {page &&
        (page.entries.length ? (
          <List disablePadding aria-label="分享目录内容">
            {page.entries.map((entry, index) => {
              const child = joinPath(path, entry.name);
              return (
                <ListItem key={`${entry.type}:${entry.name}`} disablePadding divider={index < page.entries.length - 1}>
                  {entry.type === 'folder' ? (
                    <ListItemButton onClick={() => goTo(child)} aria-label={`打开文件夹 ${entry.name}`} sx={{ gap: 1, px: 1 }}>
                      <EntryIcon kind="folder" size={24} />
                      <ListItemText primary={entry.name} sx={{ overflowWrap: 'anywhere' }} />
                    </ListItemButton>
                  ) : (
                    <Stack direction="row" spacing={1} sx={{ width: '100%', minWidth: 0, alignItems: 'center', px: 1 }}>
                      <EntryIcon kind={fileKind(entry.name)} size={24} />
                      <ListItemText primary={entry.name} secondary={formatBytes(entry.size)} sx={{ overflowWrap: 'anywhere' }} />
                      <Button
                        startIcon={<DownloadRoundedIcon />}
                        href={shareContentUrl(id, child)}
                        download
                        aria-label={`下载 ${entry.name}`}
                      >
                        下载
                      </Button>
                    </Stack>
                  )}
                </ListItem>
              );
            })}
          </List>
        ) : (
          <EmptyState icon={<FolderOutlinedIcon />} title="这个文件夹是空的" />
        ))}
      {(trail.length > 0 || nextCursor) && (
        <Stack direction="row" spacing={1}>
          {trail.length > 0 && <Button onClick={() => setTrail((previous) => previous.slice(0, -1))}>上一页</Button>}
          {nextCursor && <Button onClick={() => setTrail((previous) => [...previous, nextCursor])}>下一页</Button>}
        </Stack>
      )}
    </Stack>
  );
}
