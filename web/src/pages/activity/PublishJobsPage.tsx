import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import { Alert, Box, Button, LinearProgress, List, ListItem, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { postJson } from '../../api';
import CopyField from '../../components/ui/CopyField';
import EmptyState from '../../components/ui/EmptyState';
import StatusChip, { type StatusTone } from '../../components/ui/StatusChip';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import type { PublishJob } from '../../types';
import { browseUrl, fileUrl, formatBytes, formatDate, parentPath } from '../../util';
import ActivityLayout from './ActivityLayout';
import { useRecordPage } from './useRecordPage';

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

type PublishPage = { jobs: PublishJob[]; cursor: number | null };
const hasPending = (page: PublishPage) => page.jobs.some(({ status }) => status === 'queued' || status === 'copying');

export default function PublishJobsPage() {
  const records = useRecordPage<PublishPage>('/api/publish', hasPending);
  const { copy } = useCopyToClipboard();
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

  const copyLink = async (path: string) => {
    const url = new URL(fileUrl(path), window.location.origin).href;
    if (await copy(url)) {
      setNotice({ error: false, message: '公开直链已复制。' });
      setManualUrl('');
    } else {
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
      {manualUrl && <CopyField label="手动复制公开直链" value={manualUrl} showCopyButton={false} sx={{ mb: 2 }} />}
      {page?.jobs.length === 0 ? (
        <EmptyState
          icon={<PublishRoundedIcon />}
          title="还没有发布任务"
          description="将私有文件发布到公开区时，后台复制任务会显示在这里。"
        />
      ) : (
        <List disablePadding sx={{ m: 0, p: 0 }}>
          {page?.jobs.map((job, index) => {
            const active = job.status === 'queued' || job.status === 'copying';
            const progress = job.size > 0 ? Math.min(100, (job.copied / job.size) * 100) : 0;
            const statusInfo = jobStatus[job.status];
            return (
              <ListItem
                key={job.id}
                divider={page ? index < page.jobs.length - 1 : false}
                sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 1, py: 2, minWidth: 0 }}
              >
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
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
                      onClick={() => void copyLink(job.destination)}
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
              </ListItem>
            );
          })}
        </List>
      )}
    </ActivityLayout>
  );
}
