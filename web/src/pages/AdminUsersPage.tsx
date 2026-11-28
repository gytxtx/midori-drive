import GroupAddRoundedIcon from '@mui/icons-material/GroupAddRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, deleteJson, postJson } from '../api';
import AdminShell from '../components/AdminShell';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import StatusChip, { type StatusTone } from '../components/ui/StatusChip';
import { errorMessage } from '../errors';
import { useSession } from '../session';
import type { AccountSummary, Invite } from '../types';
import { formatBytes, formatDate } from '../util';

type Pending = { kind: 'disable' | 'enable' | 'clear-passkeys' | 'role'; account: AccountSummary } | null;

const BYTES_PER_MIB = 1024 ** 2;

function formatUsage(account: AccountSummary): string {
  const limit = account.quotaBytes === null ? '不限额' : formatBytes(account.quotaBytes);
  return `${formatBytes(account.usage.bytes)} / ${limit}`;
}

export default function AdminUsersPage() {
  const { session } = useSession();
  const navigate = useNavigate();
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending>(null);
  const [quotaEdit, setQuotaEdit] = useState<{ account: AccountSummary; value: string; error?: string } | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [tempPassword, setTempPassword] = useState<{ username: string; password: string } | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const data = await api<{ accounts: AccountSummary[]; invites: Invite[] }>('/api/admin/accounts');
      setAccounts(data.accounts);
      setInvites(data.invites);
    } catch (cause) {
      setError(errorMessage(cause, '读取账号失败'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const createInvite = async () => {
    setBusy('invite');
    setError(null);
    setNotice(null);
    try {
      const invite = await postJson<Invite>('/api/admin/invites', {});
      if (invite.code) {
        const link = `${window.location.origin}/join?code=${encodeURIComponent(invite.code)}`;
        setInviteLink(link);
        try {
          await navigator.clipboard.writeText(link);
          setNotice('邀请链接已创建并复制到剪贴板。');
        } catch {
          setNotice('邀请链接已创建，请手动复制。');
        }
      }
      await load();
    } catch (cause) {
      setError(errorMessage(cause, '创建邀请失败'));
    } finally {
      setBusy(null);
    }
  };

  const revokeInvite = async (id: string) => {
    setBusy(`invite-${id}`);
    setError(null);
    try {
      await deleteJson(`/api/admin/invites/${encodeURIComponent(id)}`);
      await load();
      setNotice('邀请链接已撤销。');
    } catch (cause) {
      setError(errorMessage(cause, '撤销邀请失败'));
    } finally {
      setBusy(null);
    }
  };

  const act = async (account: AccountSummary, kind: 'disable' | 'enable' | 'clear-passkeys' | 'role') => {
    setBusy(`${kind}-${account.id}`);
    setError(null);
    setNotice(null);
    try {
      if (kind === 'role') {
        await postJson(`/api/admin/accounts/${encodeURIComponent(account.id)}/role`, {
          role: account.role === 'administrator' ? 'member' : 'administrator',
        });
        setNotice(account.role === 'administrator' ? '已降级为成员。' : '已提升为管理员。');
      } else {
        await postJson(`/api/admin/accounts/${encodeURIComponent(account.id)}/${kind}`);
        setNotice(kind === 'disable' ? '账号已禁用。' : kind === 'enable' ? '账号已启用。' : '已清除该账号的通行密钥。');
      }
      setPending(null);
      await load();
    } catch (cause) {
      setError(errorMessage(cause, '操作失败'));
    } finally {
      setBusy(null);
    }
  };

  const resetPassword = async (account: AccountSummary) => {
    setBusy(`reset-${account.id}`);
    setError(null);
    setNotice(null);
    try {
      const result = await postJson<{ password: string; username?: string }>(
        `/api/admin/accounts/${encodeURIComponent(account.id)}/reset-password`,
      );
      setTempPassword({ username: account.username, password: result.password });
      await load();
    } catch (cause) {
      setError(errorMessage(cause, '重置密码失败'));
    } finally {
      setBusy(null);
    }
  };

  const saveQuota = async () => {
    if (!quotaEdit || busy !== null) return;
    const { account, value } = quotaEdit;
    const input = value.trim();
    const quotaBytes = input ? Number(input) * BYTES_PER_MIB : null;
    if (quotaBytes !== null && (!Number.isSafeInteger(quotaBytes) || quotaBytes < 0)) {
      setQuotaEdit({ ...quotaEdit, error: '请输入可换算为非负整数字节的 MiB 数值。' });
      return;
    }
    setBusy(`quota-${account.id}`);
    setError(null);
    setNotice(null);
    try {
      const saved = await postJson<{ quotaBytes: number | null }>(`/api/admin/accounts/${encodeURIComponent(account.id)}/quota`, {
        quotaBytes,
      });
      setAccounts((current) => current.map((row) => (row.id === account.id ? { ...row, quotaBytes: saved.quotaBytes } : row)));
      setQuotaEdit(null);
      setNotice(`已更新「${account.username}」的容量限额。`);
    } catch (cause) {
      setQuotaEdit({ ...quotaEdit, error: errorMessage(cause, '保存容量限额失败。') });
    } finally {
      setBusy(null);
    }
  };

  const inviteStatus = (invite: Invite): { label: string; tone: StatusTone } => {
    if (invite.usedAt) return { label: '已使用', tone: 'neutral' };
    if (invite.revokedAt) return { label: '已撤销', tone: 'neutral' };
    if (invite.expiresAt <= Date.now()) return { label: '已过期', tone: 'neutral' };
    return { label: '可用', tone: 'success' };
  };

  const renderActions = (account: AccountSummary) => (
    <Stack direction="row" spacing={0.5} justifyContent={{ xs: 'flex-start', md: 'flex-end' }} useFlexGap sx={{ flexWrap: 'wrap' }}>
      <Button
        size="small"
        startIcon={<OpenInNewRoundedIcon />}
        onClick={() => navigate(`/private?account=${encodeURIComponent(account.id)}`)}
      >
        空间
      </Button>
      <Button
        size="small"
        disabled={busy !== null}
        onClick={() => setQuotaEdit({ account, value: account.quotaBytes === null ? '' : String(account.quotaBytes / BYTES_PER_MIB) })}
      >
        设置限额
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => void resetPassword(account)}>
        重置密码
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => setPending({ kind: 'role', account })}>
        设为{account.role === 'administrator' ? '成员' : '管理员'}
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => setPending({ kind: 'clear-passkeys', account })}>
        清除密钥
      </Button>
      <Button
        size="small"
        color={account.status === 'active' ? 'error' : 'primary'}
        disabled={busy !== null}
        onClick={() => setPending({ kind: account.status === 'active' ? 'disable' : 'enable', account })}
      >
        {account.status === 'active' ? '禁用' : '启用'}
      </Button>
    </Stack>
  );

  return (
    <AdminShell
      title="账号与邀请"
      subtitle="每个账号拥有独立的私有空间；管理员可以进入任意账号的空间帮助整理文件。"
      actions={
        <Button variant="contained" startIcon={<GroupAddRoundedIcon />} onClick={() => void createInvite()} disabled={busy !== null}>
          {busy === 'invite' ? '正在创建…' : '创建邀请链接'}
        </Button>
      }
    >
      {error && (
        <Alert severity="error" onClose={() => setError(null)}>
          {error}
        </Alert>
      )}
      {notice && (
        <Alert severity="success" onClose={() => setNotice(null)}>
          {notice}
        </Alert>
      )}

      <Card component="section">
        <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
          <Typography component="h2" variant="h6">
            成员账号
          </Typography>
          <Typography variant="body2" color="text.secondary" className="md-tabular" sx={{ mt: 0.5 }}>
            共 {accounts.length} 个账号。
          </Typography>
          {loading ? (
            <CircularProgress size={24} sx={{ mt: 2 }} aria-label="正在读取账号" />
          ) : (
            <>
              <TableContainer sx={{ mt: 2, display: { xs: 'none', md: 'block' } }}>
                <Table size="small" aria-label="账号列表">
                  <TableHead>
                    <TableRow>
                      <TableCell>用户名 / 显示名</TableCell>
                      <TableCell>角色</TableCell>
                      <TableCell>状态</TableCell>
                      <TableCell>用量 / 限额</TableCell>
                      <TableCell>最近登录</TableCell>
                      <TableCell align="right">操作</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {accounts.map((account) => (
                      <TableRow key={account.id} hover>
                        <TableCell>
                          <Typography variant="body2" sx={{ fontWeight: 600 }}>
                            {account.username}
                          </Typography>
                          <Typography variant="caption" color="text.secondary">
                            {account.displayName || '—'}
                            {account.id === session.id ? '（当前账号）' : ''}
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <StatusChip
                            label={account.role === 'administrator' ? '管理员' : '成员'}
                            tone={account.role === 'administrator' ? 'primary' : 'neutral'}
                          />
                        </TableCell>
                        <TableCell>
                          <StatusChip
                            label={account.status === 'active' ? '正常' : '已禁用'}
                            tone={account.status === 'active' ? 'success' : 'neutral'}
                          />
                        </TableCell>
                        <TableCell>
                          <Typography variant="body2" className="md-tabular">
                            {formatUsage(account)}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" className="md-tabular">
                            {account.usage.files} 个文件
                          </Typography>
                        </TableCell>
                        <TableCell>
                          <Typography variant="caption" className="md-tabular">
                            {account.lastLoginAt ? formatDate(account.lastLoginAt) : '从未登录'}
                          </Typography>
                        </TableCell>
                        <TableCell align="right">{renderActions(account)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>

              <Stack divider={<Divider flexItem />} spacing={1.5} sx={{ mt: 2, display: { xs: 'flex', md: 'none' } }}>
                {accounts.map((account) => (
                  <Box key={account.id} sx={{ py: 0.5 }}>
                    <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap' }}>
                      <Typography variant="subtitle2">{account.username}</Typography>
                      <StatusChip
                        label={account.role === 'administrator' ? '管理员' : '成员'}
                        tone={account.role === 'administrator' ? 'primary' : 'neutral'}
                      />
                      <StatusChip
                        label={account.status === 'active' ? '正常' : '已禁用'}
                        tone={account.status === 'active' ? 'success' : 'neutral'}
                      />
                    </Stack>
                    <Typography variant="caption" color="text.secondary" className="md-tabular" display="block" sx={{ mt: 0.5, mb: 1 }}>
                      {account.displayName || '未设置显示名'}，用量 {formatUsage(account)}（{account.usage.files} 个文件），最近登录：
                      {account.lastLoginAt ? formatDate(account.lastLoginAt) : '从未登录'}
                    </Typography>
                    {renderActions(account)}
                  </Box>
                ))}
              </Stack>
            </>
          )}
        </CardContent>
      </Card>

      <Card component="section">
        <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
          <Typography component="h2" variant="h6">
            邀请链接
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            一次性使用，7 天有效。创建后可随时撤销。
          </Typography>
          {invites.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              还没有创建邀请链接。
            </Typography>
          ) : (
            <Stack divider={<Divider flexItem />} sx={{ mt: 1 }}>
              {invites.map((invite) => {
                const status = inviteStatus(invite);
                return (
                  <Box key={invite.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1.25, flexWrap: 'wrap' }}>
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography variant="body2" className="md-tabular" sx={{ overflowWrap: 'anywhere' }}>
                        创建于 {formatDate(invite.createdAt)}，到期于 {formatDate(invite.expiresAt)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {invite.usedBy
                          ? `已被账号 ${accounts.find((account) => account.id === invite.usedBy)?.username ?? invite.usedBy} 使用`
                          : '尚未使用'}
                      </Typography>
                    </Box>
                    <StatusChip label={status.label} tone={status.tone} />
                    {!invite.usedAt && !invite.revokedAt && invite.expiresAt > Date.now() && (
                      <Button size="small" color="error" disabled={busy !== null} onClick={() => void revokeInvite(invite.id)}>
                        撤销
                      </Button>
                    )}
                  </Box>
                );
              })}
            </Stack>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={pending !== null}
        title={
          pending?.kind === 'disable'
            ? '禁用账号'
            : pending?.kind === 'enable'
              ? '启用账号'
              : pending?.kind === 'role'
                ? '调整角色'
                : '清除通行密钥'
        }
        description={
          pending?.kind === 'disable'
            ? `禁用「${pending.account.username}」后，该账号无法登录，已有会话会立即失效，分享链接也会暂停。文件会保留。`
            : pending?.kind === 'enable'
              ? `重新启用「${pending.account.username}」后可以继续登录。`
              : pending?.kind === 'role'
                ? `确定要把「${pending.account.username}」设为${pending.account.role === 'administrator' ? '成员' : '管理员'}吗？`
                : pending
                  ? `确定要清除「${pending.account.username}」的全部通行密钥吗？该账号之后只能用密码登录。`
                  : ''
        }
        danger={pending?.kind === 'disable' || pending?.kind === 'clear-passkeys'}
        busy={busy !== null}
        onClose={() => setPending(null)}
        onConfirm={() => pending && void act(pending.account, pending.kind)}
      />

      <Dialog
        open={quotaEdit !== null}
        onClose={() => {
          if (busy === null) setQuotaEdit(null);
        }}
        aria-labelledby="account-quota-title"
        fullWidth
        maxWidth="xs"
      >
        <Box
          component="form"
          onSubmit={(event) => {
            event.preventDefault();
            void saveQuota();
          }}
        >
          <DialogTitle id="account-quota-title">设置容量限额</DialogTitle>
          <DialogContent>
            <DialogContentText sx={{ mb: 2 }}>
              「{quotaEdit?.account.username}」的私有空间已用 {formatBytes(quotaEdit?.account.usage.bytes)}。
            </DialogContentText>
            <TextField
              id="account-quota-size"
              autoFocus
              fullWidth
              label="容量限额（MiB）"
              value={quotaEdit?.value ?? ''}
              onChange={(event) => {
                if (quotaEdit) setQuotaEdit({ account: quotaEdit.account, value: event.target.value });
              }}
              slotProps={{ htmlInput: { inputMode: 'decimal' } }}
              disabled={busy !== null}
              error={Boolean(quotaEdit?.error)}
              helperText={quotaEdit?.error ?? '留空表示不限额。填写 0 将禁止增加用量。'}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setQuotaEdit(null)} disabled={busy !== null}>
              取消
            </Button>
            <Button type="submit" variant="contained" disabled={busy !== null}>
              保存
            </Button>
          </DialogActions>
        </Box>
      </Dialog>

      <Dialog open={Boolean(inviteLink)} onClose={() => setInviteLink(null)} fullWidth maxWidth="sm">
        <DialogTitle>邀请链接已创建</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 1.5 }}>把下面的链接发给对方。链接只能使用一次，7 天后过期。</DialogContentText>
          <TextField
            fullWidth
            value={inviteLink ?? ''}
            slotProps={{ input: { readOnly: true } }}
            onFocus={(event) => event.target.select()}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setInviteLink(null)}>关闭</Button>
          <Button
            variant="contained"
            onClick={() => {
              if (inviteLink) void navigator.clipboard.writeText(inviteLink);
            }}
          >
            复制链接
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={Boolean(tempPassword)} onClose={() => setTempPassword(null)} fullWidth maxWidth="sm">
        <DialogTitle>临时密码</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 1.5 }}>
            请把临时密码交给「{tempPassword?.username}」。对方登录后会被要求立即修改密码；该账号此前的会话已全部退出。
          </DialogContentText>
          <TextField
            fullWidth
            value={tempPassword?.password ?? ''}
            slotProps={{ input: { readOnly: true } }}
            onFocus={(event) => event.target.select()}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setTempPassword(null)}>关闭</Button>
          <Button
            variant="contained"
            onClick={() => {
              if (tempPassword) void navigator.clipboard.writeText(tempPassword.password);
            }}
          >
            复制密码
          </Button>
        </DialogActions>
      </Dialog>
    </AdminShell>
  );
}
