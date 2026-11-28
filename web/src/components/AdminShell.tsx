import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import StorageOutlinedIcon from '@mui/icons-material/StorageOutlined';
import { Box, Stack, Tab, Tabs } from '@mui/material';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { hasPermission, useSession } from '../session';
import PageHeader from './ui/PageHeader';

interface AdminShellProps {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/** Shared admin console shell with permission-gated M3 tabs keeping all existing routes directly reachable. */
export default function AdminShell({ title, subtitle, actions, children }: AdminShellProps) {
  const { pathname } = useLocation();
  const { session } = useSession();
  const canAccounts = hasPermission(session, 'accounts:manage');
  const canStorage = hasPermission(session, 'storage:manage');

  const currentTab = pathname.startsWith('/admin/users')
    ? '/admin/users'
    : pathname.startsWith('/admin/storage')
      ? '/admin/storage'
      : '/admin';

  return (
    <Box
      sx={{
        maxWidth: 1120,
        mx: 'auto',
        px: { xs: 2, md: 3 },
        pt: { xs: 1.5, md: 2.5 },
        pb: { xs: 'calc(88px + env(safe-area-inset-bottom))', md: 5 },
      }}
    >
      <Stack spacing={2.5}>
        <PageHeader title={title} subtitle={subtitle} actions={actions} />

        <Box sx={{ borderBottom: '1px solid var(--md-sys-color-outline-variant)' }}>
          <Tabs value={currentTab} variant="scrollable" scrollButtons="auto" aria-label="管理后台导航">
            <Tab
              value="/admin"
              label="概览"
              icon={<DashboardOutlinedIcon fontSize="small" />}
              iconPosition="start"
              component={Link}
              to="/admin"
            />
            {canAccounts && (
              <Tab
                value="/admin/users"
                label="账号与邀请"
                icon={<GroupOutlinedIcon fontSize="small" />}
                iconPosition="start"
                component={Link}
                to="/admin/users"
              />
            )}
            {canStorage && (
              <Tab
                value="/admin/storage"
                label="存储与挂载"
                icon={<StorageOutlinedIcon fontSize="small" />}
                iconPosition="start"
                component={Link}
                to="/admin/storage"
              />
            )}
          </Tabs>
        </Box>

        {children}
      </Stack>
    </Box>
  );
}
