import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import GroupOutlinedIcon from '@mui/icons-material/GroupOutlined';
import StorageOutlinedIcon from '@mui/icons-material/StorageOutlined';
import { Tab, Tabs } from '@mui/material';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { hasPermission, useSession } from '../session';
import { mdRadius, mdSurface } from '../theme';
import PageContainer from './ui/PageContainer';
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
    <PageContainer>
      <PageHeader title={title} subtitle={subtitle} actions={actions} />

      <Tabs
        value={currentTab}
        variant="scrollable"
        scrollButtons="auto"
        aria-label="管理后台导航"
        sx={{ borderRadius: mdRadius.control, bgcolor: mdSurface.pane, px: { xs: 0.5, sm: 1 } }}
      >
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

      {children}
    </PageContainer>
  );
}
