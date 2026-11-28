import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import { Button, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import StatusChip from '../../components/ui/StatusChip';
import type { AccountSummary } from '../../types';
import { formatDate } from '../../util';
import { formatUsage } from './useAccountsAdmin';

export interface AccountActionsProps {
  account: AccountSummary;
  busy: string | null;
  onOpenSpace: (account: AccountSummary) => void;
  onQuota: (account: AccountSummary) => void;
  onResetPassword: (account: AccountSummary) => void;
  onRole: (account: AccountSummary) => void;
  onClearPasskeys: (account: AccountSummary) => void;
  onToggleStatus: (account: AccountSummary) => void;
}

/** Row-level account action buttons shared by the desktop table and the mobile list. */
export function AccountActions({
  account,
  busy,
  onOpenSpace,
  onQuota,
  onResetPassword,
  onRole,
  onClearPasskeys,
  onToggleStatus,
}: AccountActionsProps) {
  return (
    <Stack direction="row" spacing={0.5} justifyContent={{ xs: 'flex-start', md: 'flex-end' }} useFlexGap sx={{ flexWrap: 'wrap' }}>
      <Button size="small" startIcon={<OpenInNewRoundedIcon />} onClick={() => onOpenSpace(account)}>
        空间
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => onQuota(account)}>
        设置限额
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => onResetPassword(account)}>
        重置密码
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => onRole(account)}>
        设为{account.role === 'administrator' ? '成员' : '管理员'}
      </Button>
      <Button size="small" disabled={busy !== null} onClick={() => onClearPasskeys(account)}>
        清除密钥
      </Button>
      <Button
        size="small"
        color={account.status === 'active' ? 'error' : 'primary'}
        disabled={busy !== null}
        onClick={() => onToggleStatus(account)}
      >
        {account.status === 'active' ? '禁用' : '启用'}
      </Button>
    </Stack>
  );
}

interface AccountsTableProps extends Omit<AccountActionsProps, 'account'> {
  accounts: AccountSummary[];
  currentId?: string;
}

/** Desktop account table; hidden below the md breakpoint in favour of AccountsMobileList. */
export default function AccountsTable({ accounts, currentId, ...actions }: AccountsTableProps) {
  return (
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
                  {account.id === currentId ? '（当前账号）' : ''}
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
              <TableCell align="right">
                <AccountActions account={account} {...actions} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
