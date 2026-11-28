import { useEffect, useMemo, useState } from 'react';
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
import { fileKind, fileUrl, formatBytes, formatDate, joinPath } from '../util';
import type { FileEntry } from '../types';

interface Props {
  file: FileEntry | null;
  path: string;
  onClose: () => void;
}

export default function PreviewDialog({ file, path, onClose }: Props) {
  const theme = useTheme();
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const fullPath = file ? joinPath(path, file.name) : '';
  const kind = file ? fileKind(file.name, file.contentType) : 'other';
  const inlineUrl = fullPath ? fileUrl(fullPath, true) : '';
  const downloadUrl = fullPath ? fileUrl(fullPath, false) : '';

  useEffect(() => {
    setText(null);
    setError(null);
    setCopied(false);
    if (!file || (kind !== 'text' && kind !== 'markdown')) return;
    let cancelled = false;
    setLoading(true);
    fetch(inlineUrl, { credentials: 'same-origin' })
      .then(async (response) => {
        if (!response.ok) throw new Error('无法读取文件内容');
        const body = await response.text();
        if (body.length > 1024 * 1024) throw new Error('文件超过 1 MB，请下载后查看');
        if (!cancelled) setText(body);
      })
      .catch((err: Error) => {
        if (!cancelled) setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file, kind, inlineUrl]);

  const markdownHtml = useMemo(() => {
    if (kind !== 'markdown' || !text) return '';
    const rendered = marked.parse(text, { async: false }) as string;
    return DOMPurify.sanitize(rendered, { USE_PROFILES: { html: true } });
  }, [kind, text]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${downloadUrl}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const body = (() => {
    if (!file) return null;
    if (kind === 'image') {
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
    <Dialog open={Boolean(file)} onClose={onClose} fullWidth maxWidth="md" fullScreen={fullScreen}>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.5, pr: 7 }}>
        <EntryIcon kind={kind} size={36} />
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="h6" noWrap title={file?.name}>
            {file?.name}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {formatBytes(file?.size)}
            {file?.modified ? ` · ${formatDate(file.modified)}` : ''}
          </Typography>
        </Box>
      </DialogTitle>
      <IconButton onClick={onClose} aria-label="关闭" sx={{ position: 'absolute', right: 8, top: 8 }}>
        <CloseRoundedIcon />
      </IconButton>
      <DialogContent dividers sx={{ borderColor: 'divider', p: { xs: 1.5, sm: 2 } }}>
        {body}
      </DialogContent>
      <DialogActions sx={{ px: 2, py: 1.5, gap: 1, flexWrap: 'wrap' }}>
        <Button startIcon={<ContentCopyRoundedIcon />} onClick={copyLink}>
          {copied ? '已复制' : '复制链接'}
        </Button>
        <Box sx={{ flex: 1 }} />
        <Button onClick={onClose}>关闭</Button>
        <Button variant="contained" startIcon={<DownloadRoundedIcon />} href={downloadUrl} download>
          下载
        </Button>
      </DialogActions>
    </Dialog>
  );
}
