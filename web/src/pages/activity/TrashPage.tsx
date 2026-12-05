import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  List,
  ListItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { apiRoutes, TRASH_RETENTION_DAYS, type TrashItem, type TrashPage as TrashPageData } from '../../../../shared/api';
import { AccountScopeContext } from '../../account-scope';
import { trashApi } from '../../api';
import FolderPicker from '../../components/FolderPicker';
import ConfirmDialog from '../../components/ui/ConfirmDialog';
import EmptyState from '../../components/ui/EmptyState';
import { errorMessage } from '../../errors';
import { hasPermission, useSession } from '../../session';
import { formatBytes, formatDate, parentPath, withAccount } from '../../util';
import ActivityLayout, { activityMetaSx, activityRecordSx } from './ActivityLayout';
import { useRecordPage } from './useRecordPage';

export default function TrashPage() {
  const { session } = useSession();
  const [params] = useSearchParams();
  const accountId = hasPermission(session, 'accounts:manage') ? params.get('account') || undefined : undefined;
  return (
    <AccountScopeContext.Provider value={accountId}>
      <TrashActivity key={accountId ?? ''} accountId={accountId} />
    </AccountScopeContext.Provider>
  );
}

function TrashActivity({ accountId }: { accountId?: string }) {
  const records = useRecordPage<TrashPageData>(withAccount(apiRoutes.privateTrash, accountId));
  const { page } = records;
  const owner = accountId ? page?.owner : undefined;
  const [selected, setSelected] = useState<TrashItem | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState<{ error?: boolean; text: string }>();

  const changed = (text: string) => {
    setNotice({ text });
    records.refresh();
    window.dispatchEvent(new Event('md-stats-changed'));
  };
  const clear = async () => {
    setClearing(true);
    setNotice(undefined);
    try {
      const { pending } = await trashApi.clear(accountId);
      changed(pending ? `还有 ${pending} 个文件等待清理。` : '回收站已清空。');
    } catch (error) {
      setNotice({ error: true, text: errorMessage(error, '清空回收站失败，请重试。') });
    } finally {
      setClearing(false);
      setClearOpen(false);
    }
  };

  return (
    <ActivityLayout
      title="回收站"
      subtitle={`${owner ? `账号 ${owner}。` : ''}删除的私有文件保留 ${TRASH_RETENTION_DAYS} 天，清理前仍占用容量。`}
      loading={!page && !records.error}
      error={records.error}
      newer={records.hasNewer ? records.newer : undefined}
      older={page?.cursor ? records.older : undefined}
      refresh={records.refresh}
      actions={
        <Button
          color="error"
          disabled={!page || (!page.items.length && !page.purging && !records.hasNewer) || clearing}
          onClick={() => setClearOpen(true)}
        >
          清空回收站
        </Button>
      }
    >
      {notice && (
        <Alert severity={notice.error ? 'error' : 'success'} onClose={() => setNotice(undefined)} sx={{ mb: 2 }}>
          {notice.text}
        </Alert>
      )}
      {page && (
        <>
          <Typography variant="body2" color="text.secondary" className="md-tabular" sx={{ mb: 2 }}>
            回收站占用 {formatBytes(page.bytes)}
            {page.purging > 0 && `，${page.purging} 个文件等待清理`}
          </Typography>
          {page.items.length ? (
            <List disablePadding sx={{ display: 'grid', gap: 1 }}>
              {page.items.map((item) => (
                <ListItem key={item.id} sx={{ ...activityRecordSx, flexDirection: { xs: 'column', sm: 'row' } }}>
                  <Stack spacing={0.5} sx={{ minWidth: 0, flex: 1 }}>
                    <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere' }}>
                      {item.path}
                    </Typography>
                    <Box className="md-tabular" sx={activityMetaSx}>
                      <span>{formatBytes(item.size)}</span>
                      <span>删除于 {formatDate(item.deletedAt)}</span>
                      <span>到期于 {formatDate(item.expiresAt)}</span>
                    </Box>
                    {!item.canRestore && (
                      <Typography variant="body2" color="text.secondary">
                        恢复前请启用原存储位置并恢复原前缀和写入权限。
                      </Typography>
                    )}
                  </Stack>
                  <Button
                    size="small"
                    variant="tonal"
                    sx={{ alignSelf: 'flex-start' }}
                    aria-label={`恢复 ${item.path}`}
                    disabled={!item.canRestore || clearing}
                    onClick={() => setSelected(item)}
                  >
                    恢复
                  </Button>
                </ListItem>
              ))}
            </List>
          ) : (
            <EmptyState icon={<DeleteOutlineRoundedIcon />} title="没有待恢复的文件" />
          )}
        </>
      )}
      {selected && (
        <RestoreDialog
          item={selected}
          accountId={accountId}
          onClose={() => setSelected(null)}
          onRestored={(path) => {
            setSelected(null);
            changed(`已恢复到 ${path}`);
          }}
        />
      )}
      <ConfirmDialog
        open={clearOpen}
        title="清空回收站？"
        description={owner ? `账号 ${owner} 的回收站中的所有文件将永久删除。` : '回收站中的所有文件将永久删除。'}
        confirmLabel="永久清空"
        danger
        busy={clearing}
        onClose={() => setClearOpen(false)}
        onConfirm={() => void clear()}
      />
    </ActivityLayout>
  );
}

function RestoreDialog({
  item,
  accountId,
  onClose,
  onRestored,
}: {
  item: TrashItem;
  accountId?: string;
  onClose: () => void;
  onRestored: (path: string) => void;
}) {
  const titleId = useId();
  const originalFolder = parentPath(item.path);
  const originalName = item.path.slice(originalFolder ? originalFolder.length + 1 : 0);
  const [folder, setFolder] = useState(originalFolder);
  const [name, setName] = useState(originalName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const restore = async () => {
    setBusy(true);
    setError('');
    try {
      const result = await trashApi.restore(
        item.id,
        {
          ...(folder !== originalFolder && { folder }),
          ...(name !== originalName && { name }),
        },
        accountId,
      );
      onRestored(result.path);
    } catch (cause) {
      setError(errorMessage(cause, '恢复失败，请重试。'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
      slotProps={{ paper: { 'aria-busy': busy } }}
      onClose={() => !busy && onClose()}
    >
      <DialogTitle id={titleId}>恢复文件</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField label="文件名" value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
          <FolderPicker space="private" folder={folder} onChange={setFolder} disabled={busy} />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={onClose}>
          取消
        </Button>
        <Button variant="contained" loading={busy} disabled={busy || !name.trim()} onClick={() => void restore()}>
          恢复
        </Button>
      </DialogActions>
    </Dialog>
  );
}
