import GroupAddRoundedIcon from '@mui/icons-material/GroupAddRounded';
import { Alert, Button, Typography } from '@mui/material';
import { useNavigate } from 'react-router-dom';
import AdminShell from '../components/AdminShell';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import LoadingState from '../components/ui/LoadingState';
import SectionCard from '../components/ui/SectionCard';
import { useSession } from '../session';
import type { AccountSummary } from '../types';
import AccountsMobileList from './admin-users/AccountsMobileList';
import AccountsTable from './admin-users/AccountsTable';
import CopySecretDialog from './admin-users/CopySecretDialog';
import InvitesSection from './admin-users/InvitesSection';
import QuotaDialog from './admin-users/QuotaDialog';
import { BYTES_PER_MIB, useAccountsAdmin } from './admin-users/useAccountsAdmin';

export default function AdminUsersPage() {
  const { session } = useSession();
  const navigate = useNavigate();
  const admin = useAccountsAdmin();
  const { pending, setPending, quotaEdit, setQuotaEdit } = admin;

  const openQuota = (account: AccountSummary) =>
    setQuotaEdit({ account, value: account.quotaBytes === null ? '' : String(account.quotaBytes / BYTES_PER_MIB) });

  const accountActions = {
    busy: admin.busy,
    onOpenSpace: (account: AccountSummary) => navigate(`/private?account=${encodeURIComponent(account.id)}`),
    onQuota: openQuota,
    onResetPassword: (account: AccountSummary) => void admin.resetPassword(account),
    onRole: (account: AccountSummary) => setPending({ kind: 'role', account }),
    onClearPasskeys: (account: AccountSummary) => setPending({ kind: 'clear-passkeys', account }),
    onToggleStatus: (account: AccountSummary) => setPending({ kind: account.status === 'active' ? 'disable' : 'enable', account }),
  };

  return (
    <AdminShell
      title="账号与邀请"
      subtitle="每个账号拥有独立的私有空间；管理员可以进入任意账号的空间帮助整理文件。"
      actions={
        <Button
          variant="contained"
          startIcon={<GroupAddRoundedIcon />}
          onClick={() => void admin.createInvite()}
          disabled={admin.busy !== null}
        >
          {admin.busy === 'invite' ? '正在创建…' : '创建邀请链接'}
        </Button>
      }
    >
      {admin.error && (
        <Alert severity="error" onClose={() => admin.setError(null)}>
          {admin.error}
        </Alert>
      )}
      {admin.notice && (
        <Alert severity="success" onClose={() => admin.setNotice(null)}>
          {admin.notice}
        </Alert>
      )}

      <SectionCard title="成员账号" padding="compact">
        <Typography variant="body2" color="text.secondary" className="md-tabular" sx={{ mt: 0.5 }}>
          共 {admin.accounts.length} 个账号。
        </Typography>
        {admin.loading ? (
          <LoadingState layout="bare" size={24} mt={2} label="正在读取账号" />
        ) : (
          <>
            <AccountsTable accounts={admin.accounts} currentId={session.id} {...accountActions} />
            <AccountsMobileList accounts={admin.accounts} {...accountActions} />
          </>
        )}
      </SectionCard>

      <InvitesSection invites={admin.invites} accounts={admin.accounts} busy={admin.busy} onRevoke={(id) => void admin.revokeInvite(id)} />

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
        busy={admin.busy !== null}
        onClose={() => setPending(null)}
        onConfirm={() => pending && void admin.act(pending.account, pending.kind)}
      />

      <QuotaDialog
        state={quotaEdit}
        busy={admin.busy}
        onChange={(value) => setQuotaEdit((current) => (current ? { account: current.account, value } : current))}
        onClose={() => setQuotaEdit(null)}
        onSave={() => void admin.saveQuota()}
      />

      <CopySecretDialog
        open={Boolean(admin.inviteLink)}
        title="邀请链接已创建"
        description="把下面的链接发给对方。链接只能使用一次，7 天后过期。"
        value={admin.inviteLink ?? ''}
        copyLabel="复制链接"
        onClose={() => admin.setInviteLink(null)}
      />

      <CopySecretDialog
        open={Boolean(admin.tempPassword)}
        title="临时密码"
        description={<>请把临时密码交给「{admin.tempPassword?.username}」。对方登录后会被要求立即修改密码；该账号此前的会话已全部退出。</>}
        value={admin.tempPassword?.password ?? ''}
        copyLabel="复制密码"
        onClose={() => admin.setTempPassword(null)}
      />
    </AdminShell>
  );
}
