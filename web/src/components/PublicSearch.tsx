import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, List, ListItem, Stack, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import type { FileEntry } from '../types';
import { browseUrl, formatBytes, parentPath } from '../util';
import Breadcrumbs from './Breadcrumbs';
import PreviewDialog from './PreviewDialog';

type Match = FileEntry & { path: string };
type Result = { files: Match[]; complete: boolean };

export default function PublicSearch({ path, query }: { path: string; query: string }) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<Match | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const queryString = new URLSearchParams({ path, q: query });
        const next = await api<Result>(`/api/search?${queryString}`, { signal: controller.signal });
        if (!controller.signal.aborted) setResult(next);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(cause instanceof ApiError && cause.status === 429 ? '搜索过于频繁，请稍后重试。' : '搜索失败，请重试。');
        }
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, query, retry]);

  return (
    <Box component="section" sx={{ m: { xs: 0, md: 2 }, p: { xs: 2, sm: 3 }, borderRadius: { md: '28px' },
      bgcolor: 'var(--md-sys-color-surface-container-low)' }}>
      <Stack spacing={2}>
        <Breadcrumbs path={path} space="public" />
        <Typography component="h1" variant="h5" sx={{ overflowWrap: 'anywhere' }}>搜索「{query}」</Typography>
        {!result && !error && <CircularProgress size={24} aria-label="正在搜索公开文件" />}
        {error && <Alert severity="error" action={<Button onClick={() => { setError(''); setRetry((value) => value + 1); }}>重试</Button>}>{error}</Alert>}
        {result && !result.complete && <Alert severity="info">已达到搜索上限，结果可能不完整。可进入较小的目录重新搜索。</Alert>}
        {result && <Typography role="status" color="text.secondary">
          {result.files.length ? `找到 ${result.files.length} 个文件` : '未找到匹配文件'}
        </Typography>}
        {result && result.files.length > 0 && <List disablePadding aria-label="搜索结果">
          {result.files.map((file) => (
            <ListItem key={file.path} divider disableGutters sx={{ gap: 1, flexWrap: 'wrap' }}>
              <Box sx={{ flex: '1 1 180px', minWidth: 0 }}>
                <Button onClick={() => setPreview(file)} sx={{ justifyContent: 'start', textAlign: 'left', px: 0,
                  maxWidth: '100%', overflowWrap: 'anywhere' }}>{file.name}</Button>
                <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                  /{file.path} · {formatBytes(file.size)}
                </Typography>
              </Box>
              <Button component={Link} to={browseUrl(parentPath(file.path))} size="small">打开所在目录</Button>
            </ListItem>
          ))}
        </List>}
      </Stack>
      <PreviewDialog file={preview} path={preview ? parentPath(preview.path) : ''} onClose={() => setPreview(null)} />
    </Box>
  );
}
