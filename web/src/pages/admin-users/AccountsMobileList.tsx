import { List, ListItem, Stack, Typography } from '@mui/material';
import StatusChip from '../../components/ui/StatusChip';
import type { AccountSummary } from '../../types';
import { formatDate } from '../../util';
import { AccountActions, type AccountActionsProps } from './AccountsTable';
import { formatUsage } from './useAccountsAdmin';

interface AccountsMobileListProps extends Omit<AccountActionsProps, 'account'> {
  accounts: AccountSummary[];
}

/** Compact account rows shown below the md breakpoint. */
export default function AccountsMobileList({ accounts, ...actions }: AccountsMobileListProps) {
  return (
    <List disablePadding sx={{ mt: 2, display: { xs: 'block', md: 'none' } }}>
      {accounts.map((account, index) => (
        <ListItem
          key={account.id}
          divider={index < accounts.length - 1}
          sx={{ display: 'block', py: 0.5, mb: index < accounts.length - 1 ? 1.5 : 0 }}
        >
          <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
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
          <Typography variant="caption" color="text.secondary" className="md-tabular" sx={{ display: 'block', mt: 0.5, mb: 1 }}>
            {account.displayName || '未设置显示名'}，用量 {formatUsage(account)}（{account.usage.files} 个文件），最近登录：
            {account.lastLoginAt ? formatDate(account.lastLoginAt) : '从未登录'}
          </Typography>
          <AccountActions account={account} {...actions} />
        </ListItem>
      ))}
    </List>
  );
}
