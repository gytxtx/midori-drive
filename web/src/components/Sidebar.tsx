import { useEffect, useState } from 'react';
import { Box, IconButton, Typography } from '@mui/material';
import CloudQueueRoundedIcon from '@mui/icons-material/CloudQueueRounded';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import PersonRoundedIcon from '@mui/icons-material/PersonRounded';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import StarOutlineRoundedIcon from '@mui/icons-material/StarOutlineRounded';
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { hasPermission, useSession } from '../session';
import { useConfig } from '../config';
import type { AccountSummary, Stats } from '../types';
import { formatBytes } from '../util';

interface Props {
  total: Stats | null;
  privateTotal?: Stats | null;
  onNavigate?: () => void;
  onClose?: () => void;
}

const navSx = (active: boolean) => ({
  display: 'flex',
  alignItems: 'center',
  gap: 1.5,
  height: 48,
  px: 2.5,
  borderRadius: 999,
  textDecoration: 'none',
  fontSize: '0.875rem',
  fontWeight: 500,
  color: active ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface-variant)',
  bgcolor: active ? 'var(--md-sys-color-secondary-container)' : 'transparent',
  transition: 'background-color 160ms ease, color 160ms ease',
  '&:hover': {
    bgcolor: active
      ? 'color-mix(in srgb, var(--md-sys-color-on-secondary-container) 8%, var(--md-sys-color-secondary-container))'
      : 'var(--md-sys-color-surface-container-high)',
  },
  '&:focus-visible': {
    outline: '2px solid var(--md-sys-color-primary)',
    outlineOffset: 2,
  },
});

export default function Sidebar({ total, privateTotal, onNavigate, onClose }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { session } = useSession();
  const { siteName } = useConfig();
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const onFiles = pathname === '/' || pathname.startsWith('/browse');
  const onPrivate = pathname === '/private' || pathname.startsWith('/private/');
  const onAdmin = pathname.startsWith('/admin');
  const onAccount = pathname === '/account';
  const selectedAccount = onPrivate ? (params.get('account') ?? '') : '';
  const canManageAccounts = hasPermission(session, 'accounts:manage');
  const canManageStorage = hasPermission(session, 'storage:manage');
  const canManage = canManageAccounts || canManageStorage;

  useEffect(() => {
    if (!canManageAccounts) return;
    let cancelled = false;
    api<{ accounts: AccountSummary[] }>('/api/admin/accounts')
      .then((data) => { if (!cancelled) setAccounts(data.accounts); })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [canManageAccounts]);

  const switchAccount = (accountId: string) => {
    onNavigate?.();
    navigate(accountId ? `/private?account=${encodeURIComponent(accountId)}` : '/private');
  };

  const usage = session.authenticated ? privateTotal : total;
  const usageLabel = session.authenticated ? '我的空间' : '公开区存储';

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      {onClose && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 0.5 }}>
          <IconButton onClick={onClose} aria-label="关闭导航">
            <CloseRoundedIcon />
          </IconButton>
        </Box>
      )}

      <Box
        component={RouterLink}
        to="/"
        onClick={onNavigate}
        aria-label={`${siteName}首页`}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          height: 56,
          px: 2,
          mb: 2,
          borderRadius: 999,
          textDecoration: 'none',
          color: 'inherit',
          transition: 'background-color 160ms ease',
          '&:hover': { bgcolor: 'var(--md-sys-color-surface-container-high)' },
        }}
      >
        <Box
          sx={{
            width: 40,
            height: 40,
            borderRadius: '12px',
            display: 'grid',
            placeItems: 'center',
            bgcolor: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            flexShrink: 0,
          }}
        >
          <CloudQueueRoundedIcon sx={{ fontSize: 26 }} />
        </Box>
        <Typography component="span" variant="h6" sx={{ fontSize: '1.25rem', fontWeight: 500 }} noWrap>
          {siteName}
        </Typography>
      </Box>

      <Box component="nav" aria-label="主导航" sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        <Box component={RouterLink} to="/" onClick={onNavigate} aria-current={onFiles ? 'page' : undefined} sx={navSx(onFiles)}>
          {onFiles ? <FolderRoundedIcon sx={{ fontSize: 22 }} /> : <FolderOutlinedIcon sx={{ fontSize: 22 }} />}
          <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            公开区
          </Box>
        </Box>

        {canManageAccounts && (
          <Box sx={{ px: 1, pt: 0.5, pb: 0.25 }}>
            <Typography component="label" htmlFor="account-switcher" variant="caption" color="text.secondary" sx={{ display: 'block', px: 1.5, mb: 0.5 }}>
              查看账号空间
            </Typography>
            <Box
              id="account-switcher"
              component="select"
              value={selectedAccount}
              onChange={(event) => switchAccount(event.target.value)}
              aria-label="查看账号空间"
              sx={{
                width: '100%',
                height: 40,
                px: 1.5,
                borderRadius: '12px',
                border: '1px solid var(--md-sys-color-outline-variant)',
                bgcolor: 'var(--md-sys-color-surface-container)',
                color: 'var(--md-sys-color-on-surface)',
                font: 'inherit',
                fontSize: '0.875rem',
              }}
            >
              <option value="">我的空间</option>
              {accounts.filter((account) => account.id !== session.id).map((account) => (
                <option key={account.id} value={account.id}>
                  {account.displayName || account.username}{account.status === 'disabled' ? '（已禁用）' : ''}
                </option>
              ))}
            </Box>
          </Box>
        )}

        {hasPermission(session, 'private:read') && (
          <Box component={RouterLink} to="/private" onClick={onNavigate} aria-current={onPrivate ? 'page' : undefined} sx={navSx(onPrivate)}>
            <LockOutlinedIcon sx={{ fontSize: 22 }} /> 我的空间
          </Box>
        )}
        {hasPermission(session, 'shortcuts:manage') && (
          <Box component={RouterLink} to="/shortcuts" onClick={onNavigate} aria-current={pathname === '/shortcuts' ? 'page' : undefined} sx={navSx(pathname === '/shortcuts')}>
            <StarOutlineRoundedIcon sx={{ fontSize: 22 }} /> 收藏与最近目录
          </Box>
        )}
        {hasPermission(session, 'shares:manage') && (
          <Box component={RouterLink} to="/shares" onClick={onNavigate} aria-current={pathname === '/shares' ? 'page' : undefined} sx={navSx(pathname === '/shares')}>
            <ShareOutlinedIcon sx={{ fontSize: 22 }} /> 我的分享
          </Box>
        )}
        {hasPermission(session, 'publish:manage') && (
          <Box component={RouterLink} to="/publish" onClick={onNavigate} aria-current={pathname === '/publish' ? 'page' : undefined} sx={navSx(pathname === '/publish')}>
            <PublishRoundedIcon sx={{ fontSize: 22 }} /> 发布任务
          </Box>
        )}
        {canManage && (
          <Box component={RouterLink} to="/admin" onClick={onNavigate} aria-current={onAdmin ? 'page' : undefined} sx={navSx(onAdmin)}>
            {onAdmin ? <SettingsRoundedIcon sx={{ fontSize: 22 }} /> : <SettingsOutlinedIcon sx={{ fontSize: 22 }} />}
            <Box component="span" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              管理
            </Box>
          </Box>
        )}
        <Box
          component={RouterLink}
          to={session.authenticated ? '/account' : '/login'}
          onClick={onNavigate}
          aria-current={onAccount ? 'page' : undefined}
          sx={navSx(onAccount)}
        >
          {onAccount ? <PersonRoundedIcon sx={{ fontSize: 22 }} /> : <PersonOutlineRoundedIcon sx={{ fontSize: 22 }} />}
          {session.authenticated ? '账号' : '登录'}
        </Box>
      </Box>

      <Box sx={{ mt: 'auto', pt: 2, pb: 1 }}>
        <Box sx={{ p: 2, borderRadius: '24px', bgcolor: 'var(--md-sys-color-surface-container)' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.25 }}>
            <CloudQueueRoundedIcon sx={{ fontSize: 18, color: 'var(--md-sys-color-primary)' }} />
            <Typography component="span" variant="caption" sx={{ fontWeight: 600, letterSpacing: 0.2 }}>
              {usageLabel}
            </Typography>
          </Box>
          <Typography component="p" sx={{ fontSize: '1.25rem', fontWeight: 500, lineHeight: 1.2, wordBreak: 'break-word' }}>
            {usage ? formatBytes(usage.bytes) : '统计中…'}
          </Typography>
          <Typography component="p" variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
            {usage
              ? `${usage.files} 个文件 · ${usage.folders} 个文件夹${usage.complete ? '' : '（部分）'}`
              : '正在读取存储用量'}
          </Typography>
        </Box>
        <Typography component="p" variant="caption" color="text.secondary" sx={{ mt: 1.5, textAlign: 'center', letterSpacing: 0.2 }}>
          {siteName} · Cloudflare R2
        </Typography>
      </Box>
    </Box>
  );
}
