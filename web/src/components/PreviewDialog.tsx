import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import EntryIcon from './EntryIcon';
import { useAccountScope } from '../account-scope';
import { fileExtension, fileKind, fileUrl, formatBytes, formatDate, joinPath } from '../util';
import { csvPreview, readPreviewText } from '../preview-text';
import type { FileEntry, Space } from '../types';

interface Props {
  file: (Pick<FileEntry, 'name' | 'size' | 'contentType'> & { modified?: string }) | null;
  path?: string;
  space?: Space;
  links?: { inline: string; download: string; copy: string };
  actions?: ReactNode;
  navigation?: { previous?: () => void; next?: () => void };
  onClose: () => void;
}

export default function PreviewDialog({ file, path = '', space = 'public', links, actions, navigation, onClose }: Props) {
  const accountId = useAccountScope();
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [tableView, setTableView] = useState(true);

  const fullPath = file ? joinPath(path, file.name) : '';
  const kind = file ? fileKind(file.name, file.contentType) : 'other';
  const isCsv = file && fileExtension(file.name) === 'csv';
  const imageUnsupported = kind === 'image' && ['heic', 'heif'].includes(fileExtension(file?.name ?? ''));
  const table = useMemo(() => isCsv && tableView && text !== null ? csvPreview(text) : null, [isCsv, tableView, text]);
  const inlineUrl = links?.inline ?? (fullPath ? fileUrl(fullPath, true, space, accountId) : '');
  const downloadUrl = links?.download ?? (fullPath ? fileUrl(fullPath, false, space, accountId) : '');
  const copyUrl = links?.copy ?? (space === 'public' ? downloadUrl : '');

  useEffect(() => {
    setText(null);
    setError(null);
    setCopied(false);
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
        if (!response.ok) throw new Error('无法读取文件内容');
        const body = await readPreviewText(response);
        if (!controller.signal.aborted) setText(body);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [file, kind, inlineUrl]);

  const markdownHtml = useMemo(() => {
    if (kind !== 'markdown' || !text) return '';
    const rendered = marked.parse(text, { async: false }) as string;
    return DOMPurify.sanitize(rendered, { USE_PROFILES: { html: true } });
  }, [kind, text]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${copyUrl}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const body = (() => {
    if (!file) return null;
    if (kind === 'image' && !imageUnsupported) {
      return (
        <Box
          component="img"
          src={inlineUrl}
          alt={file.name}
          sx={{ display: 'block', maxWidth: '100%', maxHeight: '72vh', mx: 'auto', borderRadius: 2 }}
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
          sx={{ display: 'block', width: '100%', maxHeight: '72vh', bgcolor: 'black', borderRadius: 2 }}
        />
      );
    }
    if (kind === 'audio') {
      return (
        <Box sx={{ py: 4, px: 1 }}>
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
          sx={{ width: '100%', height: '72vh', border: 0, borderRadius: 2, bgcolor: '#fff' }}
        />
      );
    }
    if (kind === 'text' || kind === 'markdown') {
      if (loading) {
        return (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
            <CircularProgress size={28} />
          </Box>
        );
      }
      if (error) return <Alert severity="warning">{error}</Alert>;
      if (kind === 'markdown') {
        return <Box className="md-body" dangerouslySetInnerHTML={{ __html: markdownHtml }} />;
      }
      if (table) {
        return (
          <>
            {!table.complete && <Alert severity="info">表格预览最多显示 200 行、30 列。</Alert>}
            <Box sx={{ maxHeight: '70vh', overflow: 'auto' }}>
              <Box component="table" aria-label="CSV 表格" sx={{
                borderCollapse: 'collapse', '& td': { border: '1px solid', borderColor: 'divider', px: 1, py: 0.5,
                  minWidth: 80, maxWidth: 360, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' },
              }}>
                <tbody>{table.rows.map((row, index) => (
                  <tr key={index}>{row.map((cell, column) => <td key={column}>{cell}</td>)}</tr>
                ))}</tbody>
              </Box>
            </Box>
          </>
        );
      }
      return (
        <Box
          component="pre"
          sx={{
            m: 0,
            p: 2,
            borderRadius: 2,
            bgcolor: 'var(--md-sys-color-surface-container-highest)',
            fontSize: 13,
            lineHeight: 1.65,
            overflow: 'auto',
            maxHeight: '70vh',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
          }}
        >
          {text}
        </Box>
      );
    }
    return (
      <Box sx={{ textAlign: 'center', py: 6 }}>
        <EntryIcon kind={kind} size={56} />
        <Typography sx={{ mt: 2 }} color="text.secondary">
          此类型无法在线预览，请下载后查看
        </Typography>
      </Box>
    );
  })();

  return (
    <Dialog open={Boolean(file)} onClose={onClose} fullWidth maxWidth="md" fullScreen={fullScreen} aria-labelledby="preview-title">
      <DialogTitle component="div" sx={{ display: 'flex', alignItems: 'center', gap: 1.5, pr: 8, pb: 2 }}>
        <EntryIcon kind={kind} size={36} />
        <Box sx={{ minWidth: 0 }}>
          <Typography id="preview-title" component="h2" variant="h6" noWrap title={file?.name}>
            {file?.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {formatBytes(file?.size)}
            {file?.modified ? ` · ${formatDate(file.modified)}` : ''}
          </Typography>
        </Box>
      </DialogTitle>
      <IconButton onClick={onClose} aria-label="关闭预览" sx={{ position: 'absolute', right: 12, top: 12 }}>
        <CloseRoundedIcon />
      </IconButton>
      <DialogContent sx={{ bgcolor: 'var(--md-sys-color-surface-container-lowest)', mx: { xs: 1.5, sm: 2 }, p: { xs: 1.5, sm: 2 }, borderRadius: '16px', '&:first-of-type': { pt: { xs: 1.5, sm: 2 } } }}>
        {body}
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.5, gap: 1, flexWrap: 'wrap' }}>
        {navigation && (
          <Box role="group" aria-label="切换预览">
            <Button onClick={navigation.previous} disabled={!navigation.previous}>上一项</Button>
            <Button onClick={navigation.next} disabled={!navigation.next}>下一项</Button>
          </Box>
        )}
        {isCsv && text !== null && <Button onClick={() => setTableView((current) => !current)}>{tableView ? '查看原文' : '查看表格'}</Button>}
        {copyUrl && (
          <Button startIcon={<ContentCopyRoundedIcon />} onClick={copyLink}>
            {copied ? '已复制' : '复制链接'}
          </Button>
        )}
        {actions}
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>关闭</Button>
        <Button variant="contained" startIcon={<DownloadRoundedIcon />} href={downloadUrl} download>
          下载
        </Button>
      </DialogActions>
    </Dialog>
  );
}
