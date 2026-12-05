import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import TableChartOutlinedIcon from '@mui/icons-material/TableChartOutlined';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogContent,
  IconButton,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { type ReactNode, useEffect, useId, useMemo, useState } from 'react';
import { useAccountScope } from '../account-scope';
import { ApiError } from '../api';
import { errorMessage } from '../errors';
import { useCopyToClipboard } from '../hooks/useCopyToClipboard';
import { csvPreview, readPreviewText } from '../preview-text';
import { mdFloatingShadow, mdRadius, mdSafeArea, mdSurface } from '../theme';
import type { FileEntry, Space } from '../types';
import { fileExtension, fileKind, fileUrl, formatBytes, formatDate, joinPath } from '../util';
import EntryIcon from './EntryIcon';
import LoadingState from './ui/LoadingState';

const PREVIEW_FAILED = '预览加载失败，请检查网络后重试';

/** Response-level failure carrying the server error code so `errorMessage()` can translate it. */
async function previewResponseError(response: Response): Promise<ApiError> {
  let code = `HTTP_${response.status}`;
  try {
    const payload = (await response.json()) as { error?: string };
    if (payload.error) code = payload.error;
  } catch {
    /* non-JSON error body: keep the status-based code */
  }
  return new ApiError(response.status, code);
}

/** Body read failure whose message is already user-facing Chinese. */
class PreviewBodyError extends Error {}

interface Props {
  file: (Pick<FileEntry, 'name' | 'size' | 'contentType'> & { modified?: string }) | null;
  path?: string;
  space?: Space;
  links?: { inline: string; download: string; copy: string };
  actions?: ReactNode;
  navigation?: { previous?: () => void; next?: () => void };
  onClose: () => void;
}

/** Immersive lightbox previewer with unified header bar, keyboard arrows, and edge navigation. */
export default function PreviewDialog({ file, path = '', space = 'public', links, actions, navigation, onClose }: Props) {
  const titleId = useId();
  const accountId = useAccountScope();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('md'));
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { copied, copy, reset: resetCopy } = useCopyToClipboard({ resetMs: 1800 });
  const [tableView, setTableView] = useState(true);

  const fullPath = file ? joinPath(path, file.name) : '';
  const kind = file ? fileKind(file.name, file.contentType) : 'other';
  const isCsv = Boolean(file && fileExtension(file.name) === 'csv');
  const imageUnsupported = kind === 'image' && ['heic', 'heif'].includes(fileExtension(file?.name ?? ''));
  const table = useMemo(() => (isCsv && tableView && text !== null ? csvPreview(text) : null), [isCsv, tableView, text]);
  const inlineUrl = links?.inline ?? (fullPath ? fileUrl(fullPath, true, space, accountId) : '');
  const downloadUrl = links?.download ?? (fullPath ? fileUrl(fullPath, false, space, accountId) : '');
  const copyUrl = links?.copy ?? (space === 'public' ? downloadUrl : '');

  useEffect(() => {
    setText(null);
    setError(null);
    resetCopy();
    if (!file || (kind !== 'text' && kind !== 'markdown')) {
      setLoading(false);
      return;
    }
    if (file.size > 1024 * 1024) {
      setLoading(false);
      setError('文件超过 1 MB，请下载后查看');
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    fetch(inlineUrl, { credentials: 'same-origin', signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw await previewResponseError(response);
        try {
          return await readPreviewText(response);
        } catch (err) {
          throw new PreviewBodyError(err instanceof Error && err.message ? err.message : PREVIEW_FAILED);
        }
      })
      .then((body) => {
        if (!controller.signal.aborted) setText(body);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        console.error('预览加载失败', err);
        if (err instanceof PreviewBodyError) setError(err.message || PREVIEW_FAILED);
        else if (err instanceof ApiError) setError(errorMessage(err, PREVIEW_FAILED));
        else setError(PREVIEW_FAILED);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [file, kind, inlineUrl, resetCopy]);

  useEffect(() => {
    if (!file || !navigation) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (event.key === 'ArrowLeft' && navigation.previous) {
        event.preventDefault();
        navigation.previous();
      } else if (event.key === 'ArrowRight' && navigation.next) {
        event.preventDefault();
        navigation.next();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, navigation]);

  const markdownHtml = useMemo(() => {
    if (kind !== 'markdown' || !text) return '';
    const rendered = marked.parse(text, { async: false }) as string;
    return DOMPurify.sanitize(rendered, { USE_PROFILES: { html: true } });
  }, [kind, text]);

  const copyLink = async () => {
    await copy(`${window.location.origin}${copyUrl}`);
  };

  const body = (() => {
    if (!file) return null;
    if (kind === 'image' && !imageUnsupported) {
      return (
        <Box
          component="img"
          src={inlineUrl}
          alt={file.name}
          sx={{
            display: 'block',
            maxWidth: '100%',
            maxHeight: fullScreen ? '100%' : 'calc(90dvh - 130px)',
            objectFit: 'contain',
            mx: 'auto',
            borderRadius: mdRadius.control,
          }}
        />
      );
    }
    if (kind === 'video') {
      return (
        <Box
          component="video"
          src={inlineUrl}
          controls
          playsInline
          preload="metadata"
          sx={{
            display: 'block',
            width: '100%',
            maxHeight: fullScreen ? '100%' : 'calc(90dvh - 130px)',
            objectFit: 'contain',
            bgcolor: 'var(--md-sys-color-scrim)',
            borderRadius: mdRadius.control,
          }}
        />
      );
    }
    if (kind === 'audio') {
      return (
        <Box
          sx={{ py: 6, px: 2, width: '100%', maxWidth: 520, mx: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}
        >
          <EntryIcon kind="audio" size={56} />
          <Typography variant="subtitle1" sx={{ mt: 1.5, mb: 3, overflowWrap: 'anywhere', textAlign: 'center', width: '100%' }}>
            {file.name}
          </Typography>
          <Box component="audio" src={inlineUrl} controls sx={{ width: '100%' }} />
        </Box>
      );
    }
    if (kind === 'pdf') {
      return (
        <Box
          component="iframe"
          src={inlineUrl}
          title={file.name}
          sx={{
            width: '100%',
            height: fullScreen ? '100%' : 'calc(90dvh - 120px)',
            border: 0,
            borderRadius: mdRadius.control,
            bgcolor: mdSurface.pane,
          }}
        />
      );
    }
    if (kind === 'text' || kind === 'markdown') {
      if (loading) {
        return <LoadingState py={8} size={30} label="正在加载" />;
      }
      if (error) return <Alert severity="warning">{error}</Alert>;
      if (kind === 'markdown') {
        return (
          <Box
            className="md-body"
            sx={{
              maxWidth: 840,
              width: '100%',
              minWidth: 0,
              mx: 'auto',
              px: { xs: 1, sm: 2 },
              py: 1,
              ...(fullScreen && { flex: 1, minHeight: 0, overflowY: 'auto' }),
              '& table': { display: 'block', maxWidth: '100%', overflowX: 'auto' },
              '& pre': { width: '100%', maxWidth: '100%', overflowX: 'auto' },
            }}
            dangerouslySetInnerHTML={{ __html: markdownHtml }}
          />
        );
      }
      if (table) {
        return (
          <Box sx={{ width: '100%', minWidth: 0, ...(fullScreen && { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }) }}>
            {!table.complete && (
              <Alert severity="info" sx={{ mb: 1.5 }}>
                表格预览最多显示 200 行、30 列。
              </Alert>
            )}
            <TableContainer
              sx={{
                ...(fullScreen ? { flex: 1, minHeight: 0, minWidth: 0, maxHeight: 'none' } : { maxHeight: 'calc(90dvh - 160px)' }),
                overflow: 'auto',
              }}
            >
              <Table
                aria-label="CSV 表格"
                sx={{
                  borderCollapse: 'collapse',
                  width: '100%',
                  typography: 'body2',
                }}
              >
                <TableBody>
                  {table.rows.map((row, index) => (
                    <TableRow key={index}>
                      {row.map((cell, column) => (
                        <TableCell
                          key={column}
                          sx={{
                            border: '1px solid',
                            borderColor: 'divider',
                            px: 1.25,
                            py: 0.75,
                            minWidth: 80,
                            maxWidth: 360,
                            whiteSpace: 'pre-wrap',
                            overflowWrap: 'anywhere',
                            fontSize: 'inherit',
                          }}
                        >
                          {cell}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
        );
      }
      return (
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 2.5,
            borderRadius: mdRadius.control,
            bgcolor: mdSurface.card,
            typography: 'body2',
            lineHeight: 1.65,
            overflow: 'auto',
            maxHeight: fullScreen ? '100%' : 'calc(90dvh - 140px)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {text}
        </Box>
      );
    }
    return (
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, py: 8 }}>
        <EntryIcon kind={kind} size={64} />
        <Typography color="text.secondary" sx={{ textAlign: 'center' }}>
          此类型无法在线预览，请下载后查看
        </Typography>
      </Box>
    );
  })();

  const edgeBtnSx = {
    position: 'absolute',
    top: '50%',
    transform: 'translateY(-50%)',
    zIndex: 4,
    width: 44,
    height: 44,
    bgcolor: mdSurface.elevated,
    boxShadow: mdFloatingShadow,
    '&:hover': { bgcolor: mdSurface.highest },
  } as const;

  return (
    <Dialog
      open={Boolean(file)}
      onClose={onClose}
      fullScreen={fullScreen}
      maxWidth={false}
      aria-labelledby={titleId}
      slotProps={{
        backdrop: { sx: { bgcolor: 'color-mix(in srgb, var(--md-sys-color-scrim) 72%, transparent)', backdropFilter: 'blur(4px)' } },
        paper: {
          'aria-busy': loading,
          sx: fullScreen
            ? { bgcolor: 'var(--md-sys-color-surface)' }
            : {
                width: 'min(1180px, 94vw)',
                height: 'min(840px, 90dvh)',
                maxWidth: 'none',
                borderRadius: mdRadius.panel,
                bgcolor: mdSurface.pane,
              },
        },
      }}
    >
      <Box
        component="header"
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          px: { xs: 1.5, sm: 2.5 },
          ...(fullScreen && { pl: `calc(12px + ${mdSafeArea.left})`, pr: `calc(12px + ${mdSafeArea.right})` }),
          pt: fullScreen ? `calc(12px + ${mdSafeArea.top})` : 1.5,
          pb: 1.5,
          bgcolor: mdSurface.card,
          flexWrap: 'wrap',
          flexShrink: 0,
        }}
      >
        <EntryIcon kind={kind} size={30} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id={titleId} component="h2" variant="subtitle1" noWrap title={file?.name} sx={{ fontWeight: 600 }}>
            {file?.name}
          </Typography>
          <Typography variant="caption" color="text.secondary" className="md-tabular">
            {formatBytes(file?.size)}
            {file?.modified ? `，${formatDate(file.modified)}` : ''}
          </Typography>
        </Box>

        <Box
          role="toolbar"
          aria-label="预览操作"
          className="md-hscroll"
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: 0.75,
            ...(fullScreen ? { order: 3, flexBasis: '100%', flexWrap: 'nowrap', overflowX: 'auto', pb: 0.5 } : { flexWrap: 'wrap' }),
            '& .MuiButton-root': { flexShrink: 0, ...(fullScreen && { minHeight: 44 }) },
          }}
        >
          {isCsv && text !== null && (
            <Button size="small" startIcon={<TableChartOutlinedIcon />} onClick={() => setTableView((current) => !current)}>
              {tableView ? '原文' : '表格'}
            </Button>
          )}
          {copyUrl && (
            <Button size="small" startIcon={<ContentCopyRoundedIcon />} onClick={copyLink}>
              {copied ? '已复制' : '复制链接'}
            </Button>
          )}
          {actions}
          {downloadUrl && (
            <Button size="small" variant="contained" startIcon={<DownloadRoundedIcon />} href={downloadUrl} download>
              下载
            </Button>
          )}
        </Box>
        <Tooltip title="关闭 (Esc)">
          <IconButton onClick={onClose} aria-label="关闭预览" size="small" sx={{ ...(fullScreen && { order: 2, width: 44, height: 44 }) }}>
            <CloseRoundedIcon />
          </IconButton>
        </Tooltip>
      </Box>

      <DialogContent
        sx={{
          position: 'relative',
          flex: 1,
          display: 'flex',
          alignItems: kind === 'text' || kind === 'markdown' || kind === 'pdf' ? 'flex-start' : 'center',
          justifyContent: 'center',
          overflowY: fullScreen ? 'hidden' : 'auto',
          p: { xs: 1.5, sm: 2.5 },
          ...(fullScreen && {
            pl: `calc(12px + ${mdSafeArea.left})`,
            pr: `calc(12px + ${mdSafeArea.right})`,
            pb: `calc(12px + ${mdSafeArea.bottom})`,
          }),
          bgcolor: mdSurface.canvas,
        }}
      >
        {navigation?.previous && (
          <Tooltip title="上一项 (←)">
            <IconButton
              onClick={navigation.previous}
              aria-label="上一项"
              sx={{ ...edgeBtnSx, left: fullScreen ? `calc(12px + ${mdSafeArea.left})` : 12 }}
            >
              <ChevronLeftRoundedIcon />
            </IconButton>
          </Tooltip>
        )}

        <Box
          sx={{
            width: '100%',
            ...(fullScreen && {
              height: '100%',
              minHeight: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: kind === 'text' || kind === 'markdown' || kind === 'pdf' ? 'flex-start' : 'center',
              overflowY: 'auto',
            }),
          }}
        >
          {body}
        </Box>

        {navigation?.next && (
          <Tooltip title="下一项 (→)">
            <IconButton
              onClick={navigation.next}
              aria-label="下一项"
              sx={{ ...edgeBtnSx, right: fullScreen ? `calc(12px + ${mdSafeArea.right})` : 12 }}
            >
              <ChevronRightRoundedIcon />
            </IconButton>
          </Tooltip>
        )}
      </DialogContent>
    </Dialog>
  );
}
