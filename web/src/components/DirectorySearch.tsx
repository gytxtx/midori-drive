import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import { Alert, Box, Button, CircularProgress, List, ListItem, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { errorMessage } from '../errors';
import type { FileEntry, Space } from '../types';
import { browseUrl, driveApi, fileKind, fileUrl, formatBytes, parentPath, withAccount } from '../util';
import Breadcrumbs from './Breadcrumbs';
import EntryIcon from './EntryIcon';
import PreviewDialog from './PreviewDialog';
import EmptyState from './ui/EmptyState';

type Match = FileEntry & { path: string };
type Result = { files: Match[]; complete: boolean; cursor?: string | null; unavailable?: boolean };

/** Recursive file search view rendered when TopBar search query is non-empty. */
export default function DirectorySearch({
  path,
  query,
  space,
  accountId,
}: {
  path: string;
  query: string;
  space: Space;
  accountId?: string;
}) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState<string>();
  const [preview, setPreview] = useState<Match | null>(null);
  const [retry, setRetry] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const request = useRef<AbortController>();
  const params = new URLSearchParams({ path, q: query });
  const url = withAccount(`${driveApi(space, 'search')}?${params}`, accountId);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    const timer = window.setTimeout(async () => {
      try {
        const next = await api<Result>(url, { signal: controller.signal });
        if (!controller.signal.aborted) setResult(next);
      } catch (cause) {
        if (!controller.signal.aborted) setError(errorMessage(cause, '搜索失败，请重试。'));
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, retry]);

  async function loadMore() {
    const controller = request.current;
    if (!result?.cursor || !controller || loadingMore) return;
    setError(undefined);
    setLoadingMore(true);
    try {
      const next = await api<Result>(`${url}&cursor=${encodeURIComponent(result.cursor)}`, { signal: controller.signal });
      if (!controller.signal.aborted) {
        const files = new Map(result.files.map((file) => [file.path, file]));
        for (const file of next.files) files.set(file.path, file);
        setResult({ ...next, files: [...files.values()] });
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(errorMessage(cause, '无法加载更多结果，请重试。'));
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  return (
    <Box
      component="section"
      aria-labelledby="search-results-title"
      sx={{
        m: { xs: 0, md: 2 },
        p: { xs: 2, sm: 3 },
        pb: { xs: 'calc(88px + env(safe-area-inset-bottom))', md: 3 },
        borderRadius: { md: '28px' },
        bgcolor: 'var(--md-sys-color-surface-container-low)',
        border: { md: '1px solid var(--md-sys-color-outline-variant)' },
      }}
    >
      <Stack spacing={2}>
        <Breadcrumbs path={path} space={space} accountId={accountId} />
        <Box>
          <Typography id="search-results-title" component="h1" variant="h5" sx={{ overflowWrap: 'anywhere' }}>
            搜索「{query}」
          </Typography>
          <Typography color="text.secondary" variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
            {path
              ? `在「${path}」及其子目录中搜索文件名`
              : `在${space === 'public' ? '公开区' : '当前私有空间'}的所有可访问挂载中搜索文件名`}
          </Typography>
        </Box>

        {!result && !error && (
          <Box sx={{ py: 4, display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <CircularProgress size={22} aria-label="正在搜索文件" />
            <Typography variant="body2" color="text.secondary">
              正在搜索…
            </Typography>
          </Box>
        )}

        {error && (
          <Alert
            severity="error"
            action={
              !result && (
                <Button
                  color="inherit"
                  size="small"
                  onClick={() => {
                    setError(undefined);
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

        {result && !result.complete && space === 'public' && (
          <Alert severity="info">
            {result.unavailable ? '部分挂载暂时无法搜索，结果可能不完整。' : '已达到搜索上限，结果可能不完整。'}
            可进入较小的目录重新搜索。
          </Alert>
        )}

        {result && result.files.length === 0 && (
          <EmptyState
            icon={<SearchOffRoundedIcon />}
            title={result.complete ? '未找到匹配文件' : '已搜索范围内暂无匹配'}
            description="尝试更换关键词，或缩小搜索目录范围。"
          />
        )}

        {result && result.files.length > 0 && (
          <>
            <Typography role="status" color="text.secondary" variant="body2" className="md-tabular">
              找到 {result.files.length} 个文件
            </Typography>
            <List disablePadding aria-label="搜索结果">
              {result.files.map((file) => (
                <ListItem key={file.path} divider disableGutters sx={{ columnGap: 1.5, rowGap: 1, flexWrap: 'wrap', py: 1.25 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flex: { xs: '1 0 100%', sm: '1 1 240px' }, minWidth: 0 }}>
                    <EntryIcon kind={fileKind(file.name, file.contentType)} size={26} />
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Button
                        onClick={() => setPreview(file)}
                        sx={{
                          justifyContent: 'start',
                          textAlign: 'left',
                          px: 0,
                          minHeight: 28,
                          maxWidth: '100%',
                          overflowWrap: 'anywhere',
                        }}
                      >
                        {file.name}
                      </Button>
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        className="md-tabular"
                        display="block"
                        sx={{ overflowWrap: 'anywhere' }}
                      >
                        /{file.path}（{formatBytes(file.size)}）
                      </Typography>
                    </Box>
                  </Box>
                  <Stack direction="row" spacing={1}>
                    <Button
                      component={Link}
                      to={browseUrl(parentPath(file.path), space, accountId)}
                      size="small"
                      variant="outlined"
                      startIcon={<FolderOpenOutlinedIcon fontSize="small" />}
                    >
                      所在目录
                    </Button>
                    <Button
                      component="a"
                      href={fileUrl(file.path, false, space, accountId)}
                      size="small"
                      variant="outlined"
                      startIcon={<DownloadRoundedIcon fontSize="small" />}
                    >
                      下载
                    </Button>
                  </Stack>
                </ListItem>
              ))}
            </List>
          </>
        )}

        {result?.cursor && (
          <Box>
            <Button variant="outlined" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? '正在加载…' : '加载更多结果'}
            </Button>
          </Box>
        )}
      </Stack>

      <PreviewDialog file={preview} path={preview ? parentPath(preview.path) : ''} space={space} onClose={() => setPreview(null)} />
    </Box>
  );
}
