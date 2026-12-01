import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import { Alert, Button, List, ListItem, Stack, Typography } from '@mui/material';
import { useState } from 'react';
import { apiRoutes } from '../../../../shared/api';
import { sharingApi } from '../../api';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import CopyField from '../../components/ui/CopyField';
import EmptyState from '../../components/ui/EmptyState';
import StatusChip, { type StatusTone } from '../../components/ui/StatusChip';
import { useCopyToClipboard } from '../../hooks/useCopyToClipboard';
import type { Share, SharePage } from '../../types';
import { formatDate, shareUrl } from '../../util';
import ActivityLayout from './ActivityLayout';
import { useRecordPage } from './useRecordPage';

const shareStatus: Record<Share['status'], { label: string; tone: StatusTone }> = {
  active: { label: '有效', tone: 'success' },
  expired: { label: '已到期', tone: 'neutral' },
  revoked: { label: '已撤销', tone: 'neutral' },
  invalid: { label: '文件已删除或覆盖', tone: 'warning' },
};

export default function SharesPage() {
  const records = useRecordPage<SharePage>(apiRoutes.shares);
  const { copy } = useCopyToClipboard();
  const [pending, setPending] = useState<Share | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; message: string } | null>(null);
  const [manualUrl, setManualUrl] = useState('');
  const { page } = records;

  const copyShare = async (id: string) => {
    const url = new URL(shareUrl(id), window.location.origin).href;
    if (await copy(url)) {
      setNotice({ error: false, message: '分享链接已复制。' });
      setManualUrl('');
    } else {
      setManualUrl(url);
    }
  };

  const revoke = async () => {
    if (!pending) return;
    setBusy(true);
    setNotice(null);
    try {
      await sharingApi.remove(pending.id);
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
      {manualUrl && <CopyField label="手动复制分享链接" value={manualUrl} showCopyButton={false} sx={{ mb: 2 }} />}
      {page?.shares.length === 0 ? (
        <EmptyState
          icon={<ShareOutlinedIcon />}
          title="还没有创建过文件分享"
          description="在私有空间中打开或右键点击文件，即可生成分享链接。"
        />
      ) : (
        <List disablePadding sx={{ m: 0, p: 0 }}>
          {page?.shares.map((share, index) => {
            const status = share.status === 'active' && share.expiresAt <= Date.now() ? 'expired' : share.status;
            const statusInfo =
              status === 'invalid' && share.kind === 'directory' ? { ...shareStatus.invalid, label: '文件夹不可用' } : shareStatus[status];
            const canRevoke = status === 'active' || (share.kind === 'directory' && status === 'invalid');
            return (
              <ListItem
                key={share.id}
                divider={page ? index < page.shares.length - 1 : false}
                sx={{ display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 1, py: 2, minWidth: 0 }}
              >
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'flex-start', justifyContent: 'space-between' }}>
                  <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere', minWidth: 0, fontWeight: 600 }}>
                    {share.path}
                  </Typography>
                  <StatusChip label={statusInfo.label} tone={statusInfo.tone} />
                </Stack>
                <Typography variant="body2" color="text.secondary" className="md-tabular">
                  {share.kind === 'directory' && '文件夹 · '}创建者：{share.owner || share.createdBy || '—'}，创建于{' '}
                  {formatDate(share.createdAt)}，到期于 {formatDate(share.expiresAt)}，已打开 {share.views} 次
                  {share.passwordProtected && '（已设密码）'}
                </Typography>
                {canRevoke && (
                  <Stack direction="row" spacing={1}>
                    {status === 'active' && (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<ContentCopyRoundedIcon fontSize="small" />}
                        onClick={() => void copyShare(share.id)}
                      >
                        复制链接
                      </Button>
                    )}
                    <Button size="small" color="error" onClick={() => setPending(share)}>
                      撤销
                    </Button>
                  </Stack>
                )}
              </ListItem>
            );
          })}
        </List>
      )}

      <ConfirmDialog
        open={pending !== null}
        title="撤销分享链接？"
        description="撤销后，分享入口会关闭。已签发的直链可能在到期前仍有效。"
        confirmLabel="确认撤销"
        danger
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => void revoke()}
      />
    </ActivityLayout>
  );
}
