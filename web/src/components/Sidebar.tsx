import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CloudQueueRoundedIcon from '@mui/icons-material/CloudQueueRounded';
import CreateNewFolderOutlinedIcon from '@mui/icons-material/CreateNewFolderOutlined';
import DriveFolderUploadOutlinedIcon from '@mui/icons-material/DriveFolderUploadOutlined';
import FolderOutlinedIcon from '@mui/icons-material/FolderOutlined';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import PublishRoundedIcon from '@mui/icons-material/PublishRounded';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import StarOutlineRoundedIcon from '@mui/icons-material/StarOutlineRounded';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import {
  Box,
  Button,
  IconButton,
  LinearProgress,
  Link,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  Select,
  Tooltip,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useConfig } from '../config';
import { hasPermission, useSession } from '../session';
import { mdRadius, motionAllowed } from '../theme';
import type { AccountSummary, Stats } from '../types';
import { useUploadQueue } from '../upload-queue';
import { formatBytes } from '../util';

interface Props {
  total: Stats | null;
  privateTotal?: Stats | null;
  onNavigate?: () => void;
  onClose?: () => void;
}

const navLabelSx = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

const navSx = (active: boolean) => ({
  display: 'flex',
  alignItems: 'center',
  gap: 1.5,
  height: 44,
  px: 2,
  borderRadius: 999,
  textDecoration: 'none',
  color: active ? 'var(--md-sys-color-on-secondary-container)' : 'var(--md-sys-color-on-surface-variant)',
  bgcolor: active ? 'var(--md-sys-color-secondary-container)' : 'transparent',
  '& .MuiListItemIcon-root': { minWidth: 'auto', color: 'inherit' },
  '& .MuiListItemText-primary': {
    ...navLabelSx,
    fontSize: '0.875rem',
    lineHeight: 1.25,
    fontWeight: active ? 600 : 500,
  },
  [motionAllowed]: { transition: 'background-color 160ms ease, color 160ms ease' },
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

function SectionLabel({ children }: { children: string }) {
  return (
    <Typography variant="overline" color="text.secondary" sx={{ display: 'block', px: 2, pt: 1.5, pb: 0.5, letterSpacing: '0.06em' }}>
      {children}
    </Typography>
  );
}

/** Primary desktop sidebar and mobile drawer with '+ 新建' action, categorized nav, and usage summary. */
export default function Sidebar({ total, privateTotal, onNavigate, onClose }: Props) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { session } = useSession();
  const { siteName } = useConfig();
  const { activeTarget, openFilePicker, openFolderPicker } = useUploadQueue();
  const [accounts, setAccounts] = useState<AccountSummary[]>([]);
  const [newAnchor, setNewAnchor] = useState<HTMLElement | null>(null);

  const onFiles = pathname === '/' || pathname.startsWith('/browse');
  const onPrivate = pathname === '/private' || pathname.startsWith('/private/');
  const onAdmin = pathname.startsWith('/admin');
  const selectedAccount = onPrivate ? (params.get('account') ?? '') : '';
  const canManageAccounts = hasPermission(session, 'accounts:manage');
  const canManageStorage = hasPermission(session, 'storage:manage');
  const canManage = canManageAccounts || canManageStorage;
  const canUploadPrivate = hasPermission(session, 'private:upload');
  const hasActivityLinks =
    hasPermission(session, 'shortcuts:manage') || hasPermission(session, 'shares:manage') || hasPermission(session, 'publish:manage');

  useEffect(() => {
    if (!canManageAccounts) return;
    let cancelled = false;
    api<{ accounts: AccountSummary[] }>('/api/admin/accounts')
      .then((data) => {
        if (!cancelled) setAccounts(data.accounts);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [canManageAccounts]);

  const switchAccount = (accountId: string) => {
    onNavigate?.();
    navigate(accountId ? `/private?account=${encodeURIComponent(accountId)}` : '/private');
  };

  const canNewInBrowse = Boolean(activeTarget && (activeTarget.canUpload || activeTarget.canManage));
  const fallbackPrivateUpload = !activeTarget && canUploadPrivate;
  const canTriggerNew = canNewInBrowse || fallbackPrivateUpload;
  const uploadDestination = activeTarget
    ? { space: activeTarget.space, path: activeTarget.path, accountId: activeTarget.accountId }
    : { space: 'private' as const, path: '' };

  const usage = session.authenticated ? privateTotal : total;
  const usageLabel = session.authenticated ? '我的空间' : '公开区存储';
  const usageBytes = usage?.bytes ?? 0;
  const quotaBytes = session.authenticated ? (session.quotaBytes ?? null) : null;
  const hasQuota = quotaBytes !== null;
  const usageRatio = hasQuota ? (quotaBytes <= 0 ? (usageBytes > 0 ? 1 : 0) : Math.min(1, usageBytes / quotaBytes)) : 0;
  const usagePercent = hasQuota && usage ? Math.round(usageRatio * 100) : null;
  const usagePercentLabel = usagePercent === null ? null : usagePercent === 0 && usageBytes > 0 ? '<1%' : `${usagePercent}%`;
  const quotaWarning = usageRatio >= 0.9;
  const quotaCaption = hasQuota ? `限额 ${formatBytes(quotaBytes)}` : session.authenticated ? '未设置容量限额' : '公开区不限额';

  const closeMenu = () => setNewAnchor(null);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0, width: '100%' }}>
      {onClose && (
        <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 0.5 }}>
          <IconButton onClick={onClose} aria-label="关闭导航">
            <CloseRoundedIcon />
          </IconButton>
        </Box>
      )}

      <Link
        component={RouterLink}
        to="/"
        onClick={onNavigate}
        aria-label={`${siteName}首页`}
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1.5,
          height: 52,
          px: 1.5,
          mb: 1.5,
          borderRadius: 999,
          textDecoration: 'none',
          color: 'inherit',
          [motionAllowed]: { transition: 'background-color 160ms ease' },
          '&:hover': { bgcolor: 'var(--md-sys-color-surface-container-high)' },
        }}
      >
        <Box
          sx={{
            width: 38,
            height: 38,
            borderRadius: '13px',
            display: 'grid',
            placeItems: 'center',
            bgcolor: 'var(--md-sys-color-primary-container)',
            color: 'var(--md-sys-color-on-primary-container)',
            flexShrink: 0,
          }}
        >
          <CloudQueueRoundedIcon sx={{ fontSize: 23 }} />
        </Box>
        <Typography component="span" variant="h6" sx={{ fontSize: '1.15rem', fontWeight: 600, lineHeight: 1.2 }} noWrap>
          {siteName}
        </Typography>
      </Link>

      <Box sx={{ px: 0.5, mb: 1.5 }}>
        <Tooltip title={canTriggerNew ? '' : '当前目录只读或需要登录'}>
          <span>
            <Button
              fullWidth
              variant="contained"
              startIcon={<AddRoundedIcon />}
              disabled={!canTriggerNew}
              onClick={(event) => setNewAnchor(event.currentTarget)}
              sx={{
                justifyContent: 'flex-start',
                px: 2.25,
                height: 48,
                borderRadius: '18px',
                fontWeight: 600,
                bgcolor: 'var(--md-sys-color-primary-container)',
                color: 'var(--md-sys-color-on-primary-container)',
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.12)',
                '&:hover': {
                  bgcolor: 'color-mix(in srgb, var(--md-sys-color-on-primary-container) 8%, var(--md-sys-color-primary-container))',
                  boxShadow: '0 4px 12px rgba(0, 0, 0, 0.16)',
                },
                '&.Mui-disabled': {
                  bgcolor: 'var(--md-sys-color-surface-container-high)',
                  color: 'var(--md-sys-color-on-surface-variant)',
                  boxShadow: 'none',
                },
              }}
            >
              新建
            </Button>
          </span>
        </Tooltip>

        <Menu
          anchorEl={newAnchor}
          open={Boolean(newAnchor)}
          onClose={closeMenu}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
          slotProps={{ paper: { sx: { minWidth: 210, mt: 0.75 } } }}
        >
          {(!activeTarget || activeTarget.canUpload) && (
            <MenuItem
              onClick={() => {
                closeMenu();
                onNavigate?.();
                openFilePicker(uploadDestination);
              }}
            >
              <UploadFileOutlinedIcon fontSize="small" />
              {activeTarget ? '上传文件' : '上传文件到我的空间'}
            </MenuItem>
          )}
          {(!activeTarget || activeTarget.canUpload) && (
            <MenuItem
              onClick={() => {
                closeMenu();
                onNavigate?.();
                openFolderPicker(uploadDestination);
              }}
            >
              <DriveFolderUploadOutlinedIcon fontSize="small" />
              {activeTarget ? '上传文件夹' : '上传文件夹到我的空间'}
            </MenuItem>
          )}
          {activeTarget?.canManage && (
            <MenuItem
              onClick={() => {
                closeMenu();
                onNavigate?.();
                activeTarget.openMkdir();
              }}
            >
              <CreateNewFolderOutlinedIcon fontSize="small" />
              新建文件夹
            </MenuItem>
          )}
        </Menu>
      </Box>

      <Box
        component="nav"
        aria-label="主导航"
        sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, flex: 1, minHeight: 0, overflowY: 'auto' }}
      >
        <SectionLabel>空间</SectionLabel>
        <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
          <ListItemButton
            component={RouterLink}
            to="/"
            onClick={onNavigate}
            aria-current={onFiles ? 'page' : undefined}
            sx={navSx(onFiles)}
          >
            <ListItemIcon>
              {onFiles ? <FolderRoundedIcon sx={{ fontSize: 21 }} /> : <FolderOutlinedIcon sx={{ fontSize: 21 }} />}
            </ListItemIcon>
            <ListItemText primary="公开区" />
          </ListItemButton>

          {hasPermission(session, 'private:read') && (
            <ListItemButton
              component={RouterLink}
              to="/private"
              onClick={onNavigate}
              aria-current={onPrivate && !selectedAccount ? 'page' : undefined}
              sx={navSx(onPrivate && !selectedAccount)}
            >
              <ListItemIcon>
                {onPrivate ? <LockRoundedIcon sx={{ fontSize: 21 }} /> : <LockOutlinedIcon sx={{ fontSize: 21 }} />}
              </ListItemIcon>
              <ListItemText primary="我的空间" />
            </ListItemButton>
          )}
        </List>

        {canManageAccounts && accounts.some((account) => account.id !== session.id) && (
          <Box sx={{ px: 0.5, pt: 0.75, pb: 0.5 }}>
            <Select
              size="small"
              fullWidth
              displayEmpty
              value={selectedAccount}
              onChange={(event) => switchAccount(event.target.value)}
              inputProps={{ 'aria-label': '查看其他账号空间' }}
              sx={{
                borderRadius: mdRadius.control,
                bgcolor: 'var(--md-sys-color-surface-container)',
                fontSize: '0.8125rem',
                '& .MuiSelect-select': { py: 1 },
              }}
            >
              <MenuItem value="">切换其他账号空间…</MenuItem>
              {accounts
                .filter((account) => account.id !== session.id)
                .map((account) => (
                  <MenuItem key={account.id} value={account.id}>
                    {account.displayName || account.username}
                    {account.status === 'disabled' ? '（已禁用）' : ''}
                  </MenuItem>
                ))}
            </Select>
          </Box>
        )}

        {hasActivityLinks && (
          <>
            <SectionLabel>常用与活动</SectionLabel>
            <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
              {hasPermission(session, 'shortcuts:manage') && (
                <ListItemButton
                  component={RouterLink}
                  to="/shortcuts"
                  onClick={onNavigate}
                  aria-current={pathname === '/shortcuts' ? 'page' : undefined}
                  sx={navSx(pathname === '/shortcuts')}
                >
                  <ListItemIcon>
                    <StarOutlineRoundedIcon sx={{ fontSize: 21 }} />
                  </ListItemIcon>
                  <ListItemText primary="收藏与最近" />
                </ListItemButton>
              )}
              {hasPermission(session, 'shares:manage') && (
                <ListItemButton
                  component={RouterLink}
                  to="/shares"
                  onClick={onNavigate}
                  aria-current={pathname === '/shares' ? 'page' : undefined}
                  sx={navSx(pathname === '/shares')}
                >
                  <ListItemIcon>
                    <ShareOutlinedIcon sx={{ fontSize: 21 }} />
                  </ListItemIcon>
                  <ListItemText primary="我的分享" />
                </ListItemButton>
              )}
              {hasPermission(session, 'publish:manage') && (
                <ListItemButton
                  component={RouterLink}
                  to="/publish"
                  onClick={onNavigate}
                  aria-current={pathname === '/publish' ? 'page' : undefined}
                  sx={navSx(pathname === '/publish')}
                >
                  <ListItemIcon>
                    <PublishRoundedIcon sx={{ fontSize: 21 }} />
                  </ListItemIcon>
                  <ListItemText primary="发布任务" />
                </ListItemButton>
              )}
            </List>
          </>
        )}

        {canManage && (
          <>
            <SectionLabel>系统管理</SectionLabel>
            <List disablePadding sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
              <ListItemButton
                component={RouterLink}
                to={canManageAccounts ? '/admin' : '/admin/storage'}
                onClick={onNavigate}
                aria-current={onAdmin ? 'page' : undefined}
                sx={navSx(onAdmin)}
              >
                <ListItemIcon>
                  {onAdmin ? <SettingsRoundedIcon sx={{ fontSize: 21 }} /> : <SettingsOutlinedIcon sx={{ fontSize: 21 }} />}
                </ListItemIcon>
                <ListItemText primary="管理控制台" />
              </ListItemButton>
            </List>
          </>
        )}
      </Box>

      <Box sx={{ mt: 'auto', pt: 2, pb: 0.5 }}>
        <Box
          sx={{
            p: 2,
            borderRadius: '22px',
            bgcolor: 'var(--md-sys-color-surface-container)',
            border: '1px solid var(--md-sys-color-outline-variant)',
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, mb: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <CloudQueueRoundedIcon sx={{ fontSize: 17, color: 'var(--md-sys-color-primary)' }} />
              <Typography component="span" variant="caption" sx={{ fontWeight: 600, lineHeight: 1.2 }}>
                {usageLabel}
              </Typography>
            </Box>
            <Typography component="span" variant="caption" color="text.secondary" sx={{ lineHeight: 1.2 }}>
              {session.authenticated ? '私有' : '公开'}
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
            <Typography
              component="p"
              className="md-tabular"
              sx={{ fontSize: '1.25rem', fontWeight: 600, lineHeight: 1.2, wordBreak: 'break-word' }}
            >
              {usage ? formatBytes(usage.bytes) : '统计中…'}
            </Typography>
            <Typography
              component="span"
              variant="caption"
              color={quotaWarning ? 'error' : 'text.secondary'}
              className="md-tabular"
              sx={{ fontWeight: 600, flexShrink: 0 }}
            >
              {usagePercentLabel ?? ''}
            </Typography>
          </Box>
          {hasQuota && (
            <LinearProgress
              variant="determinate"
              value={usagePercent ?? 0}
              aria-label={`${usageLabel}容量使用`}
              aria-valuetext={
                usage ? `已用 ${formatBytes(usageBytes)}，限额 ${formatBytes(quotaBytes)}` : `限额 ${formatBytes(quotaBytes)}，正在统计用量`
              }
              sx={{
                mt: 1,
                height: 8,
                bgcolor: 'var(--md-sys-color-surface-container-high)',
                '& .MuiLinearProgress-bar': {
                  bgcolor: quotaWarning ? 'var(--md-sys-color-error)' : 'var(--md-sys-color-primary)',
                },
              }}
            />
          )}
          <Typography
            component="p"
            variant="caption"
            color={quotaWarning ? 'error' : 'text.secondary'}
            className="md-tabular"
            sx={{ display: 'block', mt: 0.75, fontWeight: 600 }}
          >
            {quotaCaption}
          </Typography>
          <Typography component="p" variant="caption" color="text.secondary" className="md-tabular" sx={{ display: 'block', mt: 0.25 }}>
            {usage ? `${usage.files} 个文件，${usage.folders} 个文件夹${usage.complete ? '' : '（部分）'}` : '正在读取存储用量'}
          </Typography>
        </Box>
      </Box>
    </Box>
  );
}
