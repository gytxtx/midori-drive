import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Divider,
  LinearProgress,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { type ReactNode, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, deleteJson, postJson } from '../api';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import EmptyState from '../components/ui/EmptyState';
import PageHeader from '../components/ui/PageHeader';
import StatusChip, { type StatusTone } from '../components/ui/StatusChip';
import type { PublishJob, Share } from '../types';
import { browseUrl, fileUrl, formatBytes, formatDate, parentPath, shareUrl } from '../util';

const shareStatus: Record<Share['status'], { label: string; tone: StatusTone }> = {
  active: { label: '有效', tone: 'success' },
  expired: { label: '已到期', tone: 'neutral' },
  revoked: { label: '已撤销', tone: 'neutral' },
  invalid: { label: '文件已删除或覆盖', tone: 'warning' },
};

const jobStatus: Record<PublishJob['status'], { label: string; tone: StatusTone }> = {
  queued: { label: '排队中', tone: 'primary' },
  copying: { label: '复制中', tone: 'primary' },
  completed: { label: '发布完成', tone: 'success' },
  failed: { label: '发布失败', tone: 'error' },
};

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

function ActivityLayout({
  title,
  subtitle,
  loading,
  error,
  older,
  newer,
  refresh,
  children,
}: {
  title: string;
  subtitle: string;
  loading: boolean;
  error: boolean;
  older?: () => void;
  newer?: () => void;
  refresh: () => void;
  children: ReactNode;
}) {
  return (
    <Box
      sx={{
        maxWidth: 980,
        mx: 'auto',
        px: { xs: 2, md: 3 },
        pt: { xs: 1.5, md: 2.5 },
        pb: { xs: 'calc(88px + env(safe-area-inset-bottom))', md: 5 },
      }}
    >
      <Stack spacing={2.5}>
        <PageHeader
          title={title}
          subtitle={subtitle}
          actions={
            <Button startIcon={<RefreshRoundedIcon />} onClick={refresh}>
              刷新
            </Button>
          }
        />

        <Card component="section" aria-label={title}>
          <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
            {error && (
              <Alert severity="error" sx={{ mb: 2 }}>
                读取失败，请刷新后重试。
              </Alert>
            )}
            {loading ? (
              <Box sx={{ py: 4, display: 'grid', placeItems: 'center' }}>
                <CircularProgress size={26} aria-label="正在加载" />
              </Box>
            ) : (
              children
            )}
            {(older || newer) && (
              <Stack direction="row" spacing={1} sx={{ mt: 2.5 }}>
                {newer && (
                  <Button variant="outlined" onClick={newer}>
                    上一页
                  </Button>
                )}
                {older && (
                  <Button variant="outlined" onClick={older}>
                    下一页
                  </Button>
                )}
              </Stack>
            )}
          </CardContent>
        </Card>
      </Stack>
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
    <ActivityLayout
      title="我的分享"
      subtitle="管理你创建的免登录外链，查看访问次数并随时撤销。"
      loading={!page && !records.error}
      error={records.error}
      older={page?.cursor ? records.older : undefined}
      newer={records.hasNewer ? records.newer : undefined}
      refresh={records.refresh}
    >
      {notice && (
        <Alert severity={notice.error ? 'error' : 'success'} onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice.message}
        </Alert>
      )}
      {manualUrl && (
        <TextField
          fullWidth
          label="手动复制分享链接"
          value={manualUrl}
          slotProps={{ input: { readOnly: true } }}
          onFocus={(event) => event.target.select()}
          sx={{ mb: 2 }}
        />
      )}
      {page?.shares.length === 0 ? (
        <EmptyState
          icon={<ShareOutlinedIcon />}
          title="还没有创建过文件分享"
          description="在私有空间中打开或右键点击文件，即可生成分享链接。"
        />
      ) : (
        <Stack component="ul" divider={<Divider flexItem />} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {page?.shares.map((share) => {
            const status = share.status === 'active' && share.expiresAt <= Date.now() ? 'expired' : share.status;
            const statusInfo = shareStatus[status];
            return (
              <Stack key={share.id} component="li" spacing={1} sx={{ py: 2, minWidth: 0 }}>
                <Stack direction="row" spacing={1.5} alignItems="flex-start" justifyContent="space-between">
                  <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere', minWidth: 0, fontWeight: 600 }}>
                    {share.path}
                  </Typography>
                  <StatusChip label={statusInfo.label} tone={statusInfo.tone} />
                </Stack>
                <Typography variant="body2" color="text.secondary" className="md-tabular">
                  创建者：{share.owner || share.createdBy || '—'}，创建于 {formatDate(share.createdAt)}，到期于{' '}
                  {formatDate(share.expiresAt)}，已打开 {share.views} 次{share.passwordProtected && '（已设密码）'}
                </Typography>
                {status === 'active' && (
                  <Stack direction="row" spacing={1}>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<ContentCopyRoundedIcon fontSize="small" />}
                      onClick={() => void copy(share.id)}
                    >
                      复制链接
                    </Button>
                    <Button size="small" color="error" onClick={() => setPending(share)}>
                      撤销
                    </Button>
                  </Stack>
                )}
              </Stack>
            );
          })}
        </Stack>
      )}

      <ConfirmDialog
        open={pending !== null}
        title="撤销分享链接？"
        description="撤销后，持有这条链接的人无法继续访问文件。"
        confirmLabel="确认撤销"
        danger
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => void revoke()}
      />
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
    <ActivityLayout
      title="发布任务"
      subtitle="查看私有文件复制到公开区的后台任务进度与结果。"
      loading={!page && !records.error}
      error={records.error}
      older={page?.cursor ? records.older : undefined}
      newer={records.hasNewer ? records.newer : undefined}
      refresh={records.refresh}
    >
      {notice && (
        <Alert severity={notice.error ? 'error' : 'success'} onClose={() => setNotice(null)} sx={{ mb: 2 }}>
          {notice.message}
        </Alert>
      )}
      {manualUrl && (
        <TextField
          fullWidth
          label="手动复制公开直链"
          value={manualUrl}
          slotProps={{ input: { readOnly: true } }}
          onFocus={(event) => event.target.select()}
          sx={{ mb: 2 }}
        />
      )}
      {page?.jobs.length === 0 ? (
        <EmptyState
          icon={<PublishRoundedIcon />}
          title="还没有发布任务"
          description="将私有文件发布到公开区时，后台复制任务会显示在这里。"
        />
      ) : (
        <Stack component="ul" divider={<Divider flexItem />} sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {page?.jobs.map((job) => {
            const active = job.status === 'queued' || job.status === 'copying';
            const progress = job.size > 0 ? Math.min(100, (job.copied / job.size) * 100) : 0;
            const statusInfo = jobStatus[job.status];
            return (
              <Stack key={job.id} component="li" spacing={1} sx={{ py: 2, minWidth: 0 }}>
                <Stack direction="row" spacing={1.5} alignItems="flex-start" justifyContent="space-between">
                  <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere', minWidth: 0, fontWeight: 600 }}>
                    /{job.destination}
                  </Typography>
                  <StatusChip label={statusInfo.label} tone={statusInfo.tone} />
                </Stack>
                <Typography variant="body2" color="text.secondary" className="md-tabular" sx={{ overflowWrap: 'anywhere' }}>
                  来源 /{job.source}，创建于 {formatDate(job.createdAt)}
                </Typography>
                {active && (
                  <>
                    <LinearProgress variant="determinate" value={progress} aria-label="发布进度" />
                    <Typography variant="caption" color="text.secondary" className="md-tabular">
                      {formatBytes(job.copied)} / {formatBytes(job.size)}
                    </Typography>
                  </>
                )}
                {job.error && (
                  <Typography variant="body2" color="error">
                    {jobError[job.error]}
                  </Typography>
                )}
                {job.status === 'completed' && (
                  <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<ContentCopyRoundedIcon fontSize="small" />}
                      onClick={() => void copy(job.destination)}
                    >
                      复制公开直链
                    </Button>
                    <Button
                      size="small"
                      variant="outlined"
                      startIcon={<DownloadRoundedIcon fontSize="small" />}
                      component="a"
                      href={fileUrl(job.destination)}
                      download
                    >
                      下载公开文件
                    </Button>
                  </Stack>
                )}
                {job.error === 'COPY_FAILED' && (
                  <Box>
                    <Button size="small" variant="outlined" disabled={pending !== null} onClick={() => void retry(job.id)}>
                      重试
                    </Button>
                  </Box>
                )}
                {job.error && job.error !== 'COPY_FAILED' && (
                  <Box>
                    <Button size="small" component={Link} to={browseUrl(parentPath(job.source), 'private')}>
                      返回私有目录
                    </Button>
                  </Box>
                )}
              </Stack>
            );
          })}
        </Stack>
      )}
    </ActivityLayout>
  );
}
