import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import GroupRoundedIcon from '@mui/icons-material/GroupRounded';
import PublicRoundedIcon from '@mui/icons-material/PublicRounded';
import StorageRoundedIcon from '@mui/icons-material/StorageRounded';
import { Box, Button, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { adminApi, storageApi } from '../api';
import AdminShell from '../components/AdminShell';
import SectionCard from '../components/ui/SectionCard';
import { hasPermission, useSession } from '../session';
import { formatBytes } from '../util';

export default function AdminPage() {
  const { session } = useSession();
  const canAccounts = hasPermission(session, 'accounts:manage');
  const canStorage = hasPermission(session, 'storage:manage');
  const [userStats, setUserStats] = useState<{ accounts: number; activeInvites: number; bytes: number } | null>(null);
  const [storageStats, setStorageStats] = useState<{ backends: number; mounts: number; activeMounts: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (canAccounts) {
      Promise.all([adminApi.accounts(), adminApi.invites()])
        .then(([accountData, inviteData]) => {
          if (cancelled) return;
          const now = Date.now();
          setUserStats({
            accounts: accountData.accounts.length,
            activeInvites: inviteData.invites.filter((inv) => !inv.usedAt && !inv.revokedAt && inv.expiresAt > now).length,
            bytes: accountData.accounts.reduce((sum, acc) => sum + acc.usage.bytes, 0),
          });
        })
        .catch(() => undefined);
    }
    if (canStorage) {
      storageApi
        .snapshot()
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

  const cardSx = {
    display: 'flex',
    '& .MuiCardContent-root': { display: 'flex', flexDirection: 'column', gap: 2, width: '100%' },
  } as const;

  return (
    <AdminShell title="管理控制台" subtitle="管理账号权限、邀请链接、存储后端与空间挂载。">
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {canAccounts && (
          <SectionCard title="账号与邀请" icon={<GroupRoundedIcon color="primary" />} sx={cardSx}>
            <Typography variant="body2" color="text.secondary">
              创建一次性邀请链接，禁用账号、调整角色、重置密码或协助成员整理私有空间。
            </Typography>
            {userStats && (
              <Typography variant="caption" color="text.secondary" className="md-tabular">
                {userStats.accounts} 个账号、{userStats.activeInvites} 条可用邀请，私有已用 {formatBytes(userStats.bytes)}
              </Typography>
            )}
            <Button component={Link} to="/admin/users" variant="tonal" sx={{ mt: 'auto', alignSelf: 'flex-start' }}>
              管理账号
            </Button>
          </SectionCard>
        )}

        {canStorage && (
          <SectionCard title="存储与挂载" icon={<StorageRoundedIcon color="primary" />} sx={cardSx}>
            <Typography variant="body2" color="text.secondary">
              配置 R2 或 S3 后端，管理挂载前缀、只读策略和对象导入。
            </Typography>
            {storageStats && (
              <Typography variant="caption" color="text.secondary" className="md-tabular">
                {storageStats.backends} 个后端，{storageStats.activeMounts}/{storageStats.mounts} 个挂载启用中
              </Typography>
            )}
            <Button component={Link} to="/admin/storage" variant="tonal" sx={{ mt: 'auto', alignSelf: 'flex-start' }}>
              管理存储
            </Button>
          </SectionCard>
        )}

        <SectionCard title="我的空间" icon={<FolderRoundedIcon color="primary" />} sx={cardSx}>
          <Typography variant="body2" color="text.secondary">
            管理自己的私有文件，或通过侧栏「查看其他账号空间」切换到成员目录。
          </Typography>
          <Button component={Link} to="/private" variant="outlined" sx={{ mt: 'auto', alignSelf: 'flex-start' }}>
            打开我的空间
          </Button>
        </SectionCard>

        <SectionCard title="公开区与发布" icon={<PublicRoundedIcon color="primary" />} sx={cardSx}>
          <Typography variant="body2" color="text.secondary">
            浏览可供访客下载的文件，或查看私有文件复制到公开区的发布任务。
          </Typography>
          <Stack direction="row" spacing={1} useFlexGap sx={{ mt: 'auto', flexWrap: 'wrap' }}>
            <Button component={Link} to="/" variant="outlined">
              浏览公开区
            </Button>
            <Button component={Link} to="/publish" variant="outlined">
              发布任务
            </Button>
          </Stack>
        </SectionCard>
      </Box>
    </AdminShell>
  );
}
