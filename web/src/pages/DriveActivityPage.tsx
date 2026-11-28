import { useEffect, useState, type ReactNode } from 'react';
import { Alert, Box, Button, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Divider, LinearProgress, Paper, Stack, TextField, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { api, deleteJson, postJson } from '../api';
import type { PublishJob, Share } from '../types';
import { browseUrl, fileUrl, formatBytes, formatDate, parentPath, shareUrl } from '../util';

const shareStatus = { active: '有效', expired: '已到期', revoked: '已撤销', invalid: '文件已删除或覆盖' };
const jobStatus = { queued: '排队中', copying: '复制中', completed: '发布完成', failed: '发布失败' };
const jobError = {
  SOURCE_CHANGED: '源文件已删除或覆盖，请重新选择文件。',
  DESTINATION_CHANGED: '公开位置已变更，请重新选择并确认发布。',
  COPY_FAILED: '复制未完成，可以重试。',
};
type SharePage = { shares: Share[]; cursor: number | null };
type PublishPage = { jobs: PublishJob[]; cursor: number | null };
const hasPending = (page: PublishPage) => page.jobs.some(({ status }) => status === 'queued' || status === 'copying');

function useRecordPage<T extends { cursor: number | null }>(endpoint: string, keepPolling?: (page: T) => boolean) {
  const [trail, setTrail] = useState<number[]>([]);
  const [result, setResult] = useState<{ before: number | null; page: T }>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const before = trail.at(-1) ?? null;
  const page = result?.before === before ? result.page : undefined;

  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    const load = async () => {
      try {
        const next = await api<T>(before === null ? endpoint : `${endpoint}?before=${before}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setResult({ before, page: next });
        setError(false);
        if (keepPolling?.(next)) timer = window.setTimeout(load, 1800);
      } catch {
        if (controller.signal.aborted) return;
        setError(true);
      }
    };
    void load();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [before, endpoint, keepPolling, revision]);

  const refresh = () => {
    setError(false);
    setRevision((value) => value + 1);
  };
  const older = () => {
    const cursor = page?.cursor;
    if (!cursor) return;
    setError(false);
    setTrail((previous) => [...previous, cursor]);
  };
  const newer = () => {
    setError(false);
    setTrail((previous) => previous.slice(0, -1));
  };

  return { page, error, refresh, older, newer, hasNewer: before !== null };
}

function ActivityLayout({ title, loading, error, older, newer, refresh, children }: {
  title: string;
  loading: boolean;
  error: boolean;
  older?: () => void;
  newer?: () => void;
  refresh: () => void;
  children: ReactNode;
}) {
  return (
    <Box sx={{ maxWidth: 980, mx: 'auto', px: { xs: 2, md: 4 }, pt: 2, pb: { xs: 12, md: 4 } }}>
      <Paper component="section" elevation={0} aria-label={title} sx={{ borderRadius: '28px', p: { xs: 2.5, md: 4 } }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 2 }}>
          <Typography component="h1" variant="h5">{title}</Typography>
          <Button onClick={refresh}>刷新</Button>
        </Stack>
        {error && <Alert severity="error" sx={{ mb: 2 }}>读取失败，请刷新后重试。</Alert>}
        {loading ? <CircularProgress size={24} aria-label="正在加载" /> : children}
        {(older || newer) && (
          <Stack direction="row" spacing={1} sx={{ mt: 2 }}>
            {newer && <Button onClick={newer}>上一页</Button>}
            {older && <Button onClick={older}>下一页</Button>}
          </Stack>
        )}
      </Paper>
    </Box>
  );
}

export function SharesPage() {
  const records = useRecordPage<SharePage>('/api/shares');
  const [pending, setPending] = useState<Share | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const { page } = records;

  const copy = async (id: string) => {
    const url = new URL(shareUrl(id), window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setNotice({ error: false, message: '分享链接已复制。' });
      setManualUrl('');
    } catch {
      setManualUrl(url);
    }
  };
  const revoke = async () => {
    if (!pending) return;
    setBusy(true);
    setNotice(null);
    try {
      await deleteJson('/api/shares', { id: pending.id });
      setPending(null);
      setManualUrl('');
      setNotice({ error: false, message: '分享链接已撤销。' });
      records.refresh();
    } catch {
      setPending(null);
      setNotice({ error: true, message: '撤销失败，请重试。' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ActivityLayout title="我的分享" loading={!page && !records.error} error={records.error}
      older={page?.cursor ? records.older : undefined} newer={records.hasNewer ? records.newer : undefined} refresh={records.refresh}>
      {notice && <Alert severity={notice.error ? 'error' : 'success'} onClose={() => setNotice(null)} sx={{ mb: 2 }}>{notice.message}</Alert>}
      {manualUrl && <TextField fullWidth label="手动复制分享链接" value={manualUrl} slotProps={{ input: { readOnly: true } }}
        onFocus={(event) => event.target.select()} sx={{ mb: 2 }} />}
      {page?.shares.length === 0 && <Typography color="text.secondary">还没有创建过文件分享。</Typography>}
      <Stack component="ul" divider={<Divider flexItem />} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {page?.shares.map((share) => {
          const status = share.status === 'active' && share.expiresAt <= Date.now() ? 'expired' : share.status;
          return (
            <Stack key={share.id} component="li" spacing={1} sx={{ py: 2, minWidth: 0 }}>
              <Stack direction="row" spacing={1.5} alignItems="flex-start" justifyContent="space-between">
                <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>{share.path}</Typography>
                <Chip size="small" label={shareStatus[status]} color={status === 'active' ? 'success' : 'default'} />
              </Stack>
              <Typography variant="body2" color="text.secondary">
                创建者 {share.owner || share.createdBy || '—'} · 创建于 {formatDate(share.createdAt)} · 到期于 {formatDate(share.expiresAt)} · 打开 {share.views} 次{share.passwordProtected && ' · 密码保护'}
              </Typography>
              {status === 'active' && (
                <Stack direction="row" spacing={1}>
                  <Button size="small" onClick={() => void copy(share.id)}>复制链接</Button>
                  <Button size="small" color="error" onClick={() => setPending(share)}>撤销</Button>
                </Stack>
              )}
            </Stack>
          );
        })}
      </Stack>
      <Dialog open={pending !== null} onClose={() => !busy && setPending(null)} aria-labelledby="revoke-title">
        <DialogTitle id="revoke-title">撤销分享链接？</DialogTitle>
        <DialogContent><DialogContentText>撤销后，持有这条链接的人无法继续访问文件。</DialogContentText></DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)} disabled={busy}>取消</Button>
          <Button color="error" variant="contained" disabled={busy} onClick={() => void revoke()}>确认撤销</Button>
        </DialogActions>
      </Dialog>
    </ActivityLayout>
  );
}

export function PublishJobsPage() {
  const records = useRecordPage<PublishPage>('/api/publish', hasPending);
  const [pending, setPending] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const { page } = records;

  const retry = async (id: string) => {
    setPending(id);
    setNotice(null);
    try {
      await postJson('/api/publish/retry', { id });
      records.refresh();
    } catch {
      setNotice({ error: true, message: '任务未能重新加入队列，请刷新后重试。' });
    } finally {
      setPending(null);
    }
  };
  const copy = async (path: string) => {
    const url = new URL(fileUrl(path), window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setNotice({ error: false, message: '公开直链已复制。' });
      setManualUrl('');
    } catch {
      setManualUrl(url);
    }
  };

  return (
    <ActivityLayout title="发布任务" loading={!page && !records.error} error={records.error}
      older={page?.cursor ? records.older : undefined} newer={records.hasNewer ? records.newer : undefined} refresh={records.refresh}>
      {notice && <Alert severity={notice.error ? 'error' : 'success'} onClose={() => setNotice(null)} sx={{ mb: 2 }}>{notice.message}</Alert>}
      {manualUrl && <TextField fullWidth label="手动复制公开直链" value={manualUrl} slotProps={{ input: { readOnly: true } }}
        onFocus={(event) => event.target.select()} sx={{ mb: 2 }} />}
      {page?.jobs.length === 0 && <Typography color="text.secondary">发布任务会显示在这里。</Typography>}
      <Stack component="ul" divider={<Divider flexItem />} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {page?.jobs.map((job) => {
          const active = job.status === 'queued' || job.status === 'copying';
          const progress = job.size > 0 ? Math.min(100, job.copied / job.size * 100) : 0;
          return (
            <Stack key={job.id} component="li" spacing={1} sx={{ py: 2, minWidth: 0 }}>
              <Stack direction="row" spacing={1.5} alignItems="flex-start" justifyContent="space-between">
                <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>/{job.destination}</Typography>
                <Chip size="small" label={jobStatus[job.status]} color={job.status === 'completed' ? 'success' : 'default'} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                来源 /{job.source} · {formatDate(job.createdAt)}
              </Typography>
              {active && (
                <>
                  <LinearProgress variant="determinate" value={progress} aria-label="发布进度" />
                  <Typography variant="caption" color="text.secondary">{formatBytes(job.copied)} / {formatBytes(job.size)}</Typography>
                </>
              )}
              {job.error && <Typography variant="body2" color="error">{jobError[job.error]}</Typography>}
              {job.status === 'completed' && (
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                  <Button size="small" onClick={() => void copy(job.destination)}>复制公开直链</Button>
                  <Button size="small" component="a" href={fileUrl(job.destination)} download>下载公开文件</Button>
                </Stack>
              )}
              {job.error === 'COPY_FAILED' && <Box><Button size="small" disabled={pending !== null} onClick={() => void retry(job.id)}>重试</Button></Box>}
              {job.error && job.error !== 'COPY_FAILED' && (
                <Box><Button size="small" component={Link} to={browseUrl(parentPath(job.source), 'private')}>返回私有目录</Button></Box>
              )}
            </Stack>
          );
        })}
      </Stack>
    </ActivityLayout>
  );
}
