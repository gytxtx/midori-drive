import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import { Alert, Box, Button, List, ListItem, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { errorMessage } from '../errors';
import { mdPageBottomOffset, mdRadius, mdSafeArea, mdSurface } from '../theme';
import type { FileEntry, Space } from '../types';
import { browseUrl, driveApi, fileKind, fileUrl, formatBytes, parentPath, withAccount } from '../util';
import Breadcrumbs from './Breadcrumbs';
import EntryIcon from './EntryIcon';
import PreviewDialog from './PreviewDialog';
import EmptyState from './ui/EmptyState';
import ErrorAlert from './ui/ErrorAlert';
import LoadingState from './ui/LoadingState';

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
  const [failure, setFailure] = useState<{ attempt: number; message: string }>();
  const [preview, setPreview] = useState<Match | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const error = failure?.attempt === attempt ? failure.message : undefined;
  const request = useRef<AbortController | undefined>(undefined);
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
        if (!controller.signal.aborted) setFailure({ attempt, message: errorMessage(cause, '搜索失败，请重试。') });
      }
    }, 400);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, attempt]);

  async function loadMore() {
    const controller = request.current;
    if (!result?.cursor || !controller || loadingMore) return;
    setFailure(undefined);
    setLoadingMore(true);
    try {
      const next = await api<Result>(`${url}&cursor=${encodeURIComponent(result.cursor)}`, { signal: controller.signal });
      if (!controller.signal.aborted) {
        const files = new Map(result.files.map((file) => [file.path, file]));
        for (const file of next.files) files.set(file.path, file);
        setResult({ ...next, files: [...files.values()] });
      }
    } catch (cause) {
      if (!controller.signal.aborted) setFailure({ attempt, message: errorMessage(cause, '无法加载更多结果，请重试。') });
    } finally {
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  return (
    <Box sx={{ px: { xs: 0, md: 3 }, pt: { xs: 0, md: 1.5 }, pb: { xs: mdPageBottomOffset, md: 2.5 } }}>
      <Box
        component="section"
        aria-labelledby="search-results-title"
        sx={{
          p: { xs: 2, sm: 3 },
          pl: { xs: `max(16px, ${mdSafeArea.left})`, sm: `max(24px, ${mdSafeArea.left})` },
          pr: { xs: `max(16px, ${mdSafeArea.right})`, sm: `max(24px, ${mdSafeArea.right})` },
          minHeight: { xs: 'calc(100dvh - 148px)', md: 'calc(100dvh - 96px)' },
          borderRadius: { xs: 0, md: mdRadius.panel },
          bgcolor: mdSurface.pane,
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

          {!result && !error && <LoadingState layout="inline" py={4} size={22} label="正在搜索文件" text="正在搜索…" />}

          {error && <ErrorAlert onRetry={!result ? () => setAttempt((value) => value + 1) : undefined}>{error}</ErrorAlert>}

          {result && !result.complete && space === 'public' && (
            <Alert severity="info">
              {result.unavailable ? '部分挂载暂时无法搜索，结果可能不完整。' : '已显示本批扫描结果。'}
              {result.cursor ? '加载更多结果可继续扫描。' : '可进入较小的目录重新搜索。'}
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
                            minHeight: { xs: 44, md: 28 },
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
                          sx={{ display: 'block', overflowWrap: 'anywhere' }}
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
                        startIcon={<FolderOpenOutlinedIcon fontSize="small" />}
                      >
                        所在目录
                      </Button>
                      <Button
                        component="a"
                        href={fileUrl(file.path, false, space, accountId)}
                        size="small"
                        variant="tonal"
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
    </Box>
  );
}
