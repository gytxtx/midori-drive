import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import GroupRoundedIcon from '@mui/icons-material/GroupRounded';
import PublicRoundedIcon from '@mui/icons-material/PublicRounded';
import StorageRoundedIcon from '@mui/icons-material/StorageRounded';
import { Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import AdminShell from '../components/AdminShell';
import { hasPermission, useSession } from '../session';
import { mdRadius } from '../theme';
import type { AccountSummary, Invite } from '../types';
import { formatBytes } from '../util';

interface StorageSnapshot {
  backends: { id: string }[];
  mounts: { id: string; enabled: boolean }[];
}

export default function AdminPage() {
  const { session } = useSession();
  const canAccounts = hasPermission(session, 'accounts:manage');
  const canStorage = hasPermission(session, 'storage:manage');
  const [userStats, setUserStats] = useState<{ accounts: number; activeInvites: number; bytes: number } | null>(null);
  const [storageStats, setStorageStats] = useState<{ backends: number; mounts: number; activeMounts: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (canAccounts) {
      api<{ accounts: AccountSummary[]; invites: Invite[] }>('/api/admin/accounts')
        .then((data) => {
          if (cancelled) return;
          const now = Date.now();
          setUserStats({
            accounts: data.accounts.length,
            activeInvites: data.invites.filter((inv) => !inv.usedAt && !inv.revokedAt && inv.expiresAt > now).length,
            bytes: data.accounts.reduce((sum, acc) => sum + acc.usage.bytes, 0),
          });
        })
        .catch(() => undefined);
    }
    if (canStorage) {
      api<StorageSnapshot>('/api/admin/storage')
        .then((data) => {
          if (cancelled) return;
          setStorageStats({
            backends: data.backends.length,
            mounts: data.mounts.length,
            activeMounts: data.mounts.filter((m) => m.enabled).length,
          });
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [canAccounts, canStorage]);

  return (
    <AdminShell title="管理控制台" subtitle="管理账号权限、邀请链接、存储后端与空间挂载。">
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {canAccounts && (
          <Card component="section">
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                <Box
                  sx={{
                    width: 40,
                    height: 40,
                    borderRadius: mdRadius.badge,
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: 'var(--md-sys-color-primary-container)',
                    color: 'var(--md-sys-color-on-primary-container)',
                  }}
                >
                  <GroupRoundedIcon />
                </Box>
                <Box sx={{ flex: 1 }}>
                  <Typography component="h2" variant="h6">
                    账号与邀请
                  </Typography>
                  <Typography variant="caption" color="text.secondary" className="md-tabular">
                    {userStats
                      ? `${userStats.accounts} 个账号，${userStats.activeInvites} 条可用邀请，私有已用 ${formatBytes(userStats.bytes)}`
                      : '创建邀请链接、管理成员角色与密码重置'}
                  </Typography>
                </Box>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                创建一次性邀请链接，禁用账号、调整角色、重置密码或进入任意成员的私有空间协助整理文件。
              </Typography>
              <Button component={Link} to="/admin/users" variant="contained" sx={{ mt: 2.5 }}>
                管理账号
              </Button>
            </CardContent>
          </Card>
        )}

        {canStorage && (
          <Card component="section">
            <CardContent sx={{ p: 3 }}>
              <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
                <Box
                  sx={{
                    width: 40,
                    height: 40,
                    borderRadius: mdRadius.badge,
                    display: 'grid',
                    placeItems: 'center',
                    bgcolor: 'var(--md-sys-color-secondary-container)',
                    color: 'var(--md-sys-color-on-secondary-container)',
                  }}
                >
                  <StorageRoundedIcon />
                </Box>
                <Box sx={{ flex: 1 }}>
                  <Typography component="h2" variant="h6">
                    存储与挂载
                  </Typography>
                  <Typography variant="caption" color="text.secondary" className="md-tabular">
                    {storageStats
                      ? `${storageStats.backends} 个后端，${storageStats.activeMounts}/${storageStats.mounts} 个挂载启用中`
                      : '配置 R2 原生绑定与 S3 兼容存储后端'}
                  </Typography>
                </Box>
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
                添加 R2 或 S3 兼容后端、管理公开区/私有区挂载前缀、设置只读策略、导入已有对象或卸载恢复。
              </Typography>
              <Button component={Link} to="/admin/storage" variant="contained" sx={{ mt: 2.5 }}>
                管理存储
              </Button>
            </CardContent>
          </Card>
        )}

        <Card component="section">
          <CardContent sx={{ p: 3 }}>
            <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
              <Box
                sx={{
                  width: 40,
                  height: 40,
                  borderRadius: mdRadius.badge,
                  display: 'grid',
                  placeItems: 'center',
                  bgcolor: 'var(--md-sys-color-surface-container-high)',
                }}
              >
                <FolderRoundedIcon color="primary" />
              </Box>
              <Typography component="h2" variant="h6">
                我的空间
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              进入自己的私有空间管理文件；如需查看其他成员的目录，可在左侧栏「切换其他账号空间」快速切换。
            </Typography>
            <Button component={Link} to="/private" variant="outlined" sx={{ mt: 2.5 }}>
              打开我的空间
            </Button>
          </CardContent>
        </Card>

        <Card component="section">
          <CardContent sx={{ p: 3 }}>
            <Stack direction="row" spacing={1.25} sx={{ alignItems: 'center' }}>
              <Box
                sx={{
                  width: 40,
                  height: 40,
                  borderRadius: mdRadius.badge,
                  display: 'grid',
                  placeItems: 'center',
                  bgcolor: 'var(--md-sys-color-surface-container-high)',
                }}
              >
                <PublicRoundedIcon color="primary" />
              </Box>
              <Typography component="h2" variant="h6">
                公开区与发布
              </Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              公开区对访客开放浏览与下载；私有文件可通过后台发布任务复制到公开区。
            </Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 2.5 }}>
              <Button component={Link} to="/" variant="outlined">
                浏览公开区
              </Button>
              <Button component={Link} to="/publish" variant="outlined">
                发布任务
              </Button>
            </Stack>
          </CardContent>
        </Card>
      </Box>
    </AdminShell>
  );
}
