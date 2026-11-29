import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  LinearProgress,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../api';
import { errorMessage } from '../../errors';
import { useSession } from '../../session';
import type { AccountSummary } from '../../types';

type Counts = { imported: number; existing: number; skipped: number };
type ImportPage = Counts & { cursor: string | null };

export default function ImportFilesDialog({
  mount,
  onClose,
}: {
  mount: { id: string; name: string; rootPrefix: string };
  onClose: () => void;
}) {
  const { session } = useSession();
  const [accounts, setAccounts] = useState<AccountSummary[]>();
  const [accountId, setAccountId] = useState(session.id ?? '');
  const [cursor, setCursor] = useState<string | null>(null);
  const [counts, setCounts] = useState<Counts>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const activeImport = useRef<AbortController | undefined>(undefined);
  const account = accounts?.find(({ id }) => id === accountId);

  useEffect(() => {
    const controller = new AbortController();
    api<{ accounts: AccountSummary[] }>('/api/admin/accounts', { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setAccounts(result.accounts);
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(errorMessage(cause, '无法加载账号。'));
      });
    return () => {
      controller.abort();
      activeImport.current?.abort();
    };
  }, []);

  const run = async () => {
    const controller = new AbortController();
    activeImport.current = controller;
    setBusy(true);
    setError('');
    let next = cursor;
    let changed = false;
    try {
      do {
        const page = await api<ImportPage>(`/api/admin/storage/mounts/${mount.id}/import`, {
          method: 'POST',
          body: JSON.stringify({ accountId, cursor: next }),
          signal: controller.signal,
        });
        changed ||= page.imported > 0;
        if (controller.signal.aborted) return;
        setCounts((previous) => ({
          imported: (previous?.imported ?? 0) + page.imported,
          existing: (previous?.existing ?? 0) + page.existing,
          skipped: (previous?.skipped ?? 0) + page.skipped,
        }));
        next = page.cursor;
        setCursor(next);
      } while (next);
      setDone(true);
    } catch (cause) {
      if (!controller.signal.aborted) {
        if (cause instanceof ApiError && cause.code === 'BAD_CURSOR') {
          setCursor(null);
          setCounts(undefined);
          setError('扫描位置已失效，请重新开始导入。');
        } else {
          setError(errorMessage(cause, '导入中断，请重试。'));
        }
      }
    } finally {
      if (changed) window.dispatchEvent(new Event('md-stats-changed'));
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <Dialog open onClose={onClose} aria-labelledby="import-files-title" fullWidth maxWidth="sm">
      <DialogTitle id="import-files-title">导入私有文件</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <DialogContentText>
            将桶中已有的文件索引到所选账号的 {mount.name === '/' ? '私有空间根目录' : `/${mount.name}`}。导入会保留桶内文件和已有目录记录。
          </DialogContentText>
          {accounts ? (
            <TextField
              select
              label="目标账号"
              value={account?.id ?? ''}
              onChange={(event) => {
                setAccountId(event.target.value);
                setError('');
              }}
              disabled={busy || Boolean(cursor) || done}
            >
              {accounts.map(({ id, username, displayName, status }) => (
                <MenuItem key={id} value={id}>
                  {displayName ? `${displayName}（${username}）` : username}
                  {status === 'disabled' ? '（已禁用）' : ''}
                </MenuItem>
              ))}
            </TextField>
          ) : (
            !error && <LinearProgress aria-label="正在加载账号" />
          )}
          {account && (
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
              扫描前缀{' '}
              <code>
                {mount.rootPrefix}
                {encodeURIComponent(account.username)}/
              </code>
            </Typography>
          )}
          {busy && <LinearProgress aria-label="正在扫描并导入" />}
          {counts && (
            <Typography variant="body2" role="status">
              {done ? '导入完成。' : ''}已导入 {counts.imported} 个，已索引 {counts.existing} 个，跳过 {counts.skipped} 个。
            </Typography>
          )}
          {busy && (
            <Typography variant="caption" color="text.secondary">
              关闭窗口会停止后续扫描，已导入的记录会保留。
            </Typography>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>关闭</Button>
        {!done && (
          <Button variant="contained" disabled={!account || busy} onClick={() => void run()}>
            {cursor ? '继续导入' : '开始导入'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
