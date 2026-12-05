import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { Button, Card, CardContent, Stack } from '@mui/material';
import type { ReactNode } from 'react';
import ErrorAlert from '../../components/ui/ErrorAlert';
import LoadingState from '../../components/ui/LoadingState';
import { mdRadius, mdSurface } from '../../theme';
import PageContainer from '../../components/ui/PageContainer';
import PageHeader from '../../components/ui/PageHeader';

interface ActivityLayoutProps {
  title: string;
  subtitle: string;
  loading: boolean;
  error: boolean;
  older?: () => void;
  newer?: () => void;
  refresh: () => void;
  actions?: ReactNode;
  children: ReactNode;
}

/** Shared shell for the shares and publish-job activity pages. */
export const activityRecordSx = {
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'stretch',
  gap: 1.5,
  p: { xs: 1.5, sm: 2 },
  minWidth: 0,
  bgcolor: mdSurface.card,
  borderRadius: mdRadius.control,
} as const;

export const activityMetaSx = {
  display: 'flex',
  flexWrap: 'wrap',
  columnGap: 2,
  rowGap: 0.5,
  color: 'text.secondary',
  typography: 'body2',
  overflowWrap: 'anywhere',
} as const;

export const activityHeadingSx = {
  display: 'flex',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  flexWrap: 'wrap',
  columnGap: 2,
  rowGap: 0.5,
} as const;

export default function ActivityLayout({ title, subtitle, loading, error, older, newer, refresh, actions, children }: ActivityLayoutProps) {
  return (
    <PageContainer maxWidth={980}>
      <PageHeader
        title={title}
        subtitle={subtitle}
        actions={
          <>
            <Button startIcon={<RefreshRoundedIcon />} onClick={refresh}>
              刷新
            </Button>
            {actions}
          </>
        }
      />

      <Card component="section" aria-label={title}>
        <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
          {error && <ErrorAlert sx={{ mb: 2 }}>读取失败，请刷新后重试。</ErrorAlert>}
          {loading ? <LoadingState py={4} size={26} label="正在加载" /> : children}
          {(older || newer) && (
            <Stack direction="row" spacing={1} sx={{ mt: 2.5 }}>
              {newer && (
                <Button variant="outlined" onClick={newer}>
                  上一页
                </Button>
              )}
              {older && (
                <Button variant="outlined" onClick={older}>
                  下一页
                </Button>
              )}
            </Stack>
          )}
        </CardContent>
      </Card>
    </PageContainer>
  );
}
