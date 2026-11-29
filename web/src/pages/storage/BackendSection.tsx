import CloudQueueOutlinedIcon from '@mui/icons-material/CloudQueueOutlined';
import { Box, Button, Divider, Stack, Typography } from '@mui/material';
import SectionCard from '../../components/ui/SectionCard';
import StatusChip from '../../components/ui/StatusChip';
import { type Backend, backendSummary, kindLabel, mono } from './useStorageAdmin';

interface BackendSectionProps {
  backends: Backend[];
  busy: boolean;
  onTest: (backend: Backend) => void;
  onEdit: (backend: Backend) => void;
  onDelete: (backend: Backend) => void;
}

/** Storage backend list with connection test, edit, and delete actions. */
export default function BackendSection({ backends, busy, onTest, onEdit, onDelete }: BackendSectionProps) {
  return (
    <SectionCard title="存储后端" icon={<CloudQueueOutlinedIcon color="primary" />} padding="compact" headerSx={{ mb: 1.5 }}>
      {!backends.length && (
        <Typography variant="body2" color="text.secondary">
          还没有存储后端。请先添加存储后端，再选择要挂载的空间。
        </Typography>
      )}
      <Stack divider={<Divider flexItem />} spacing={1.5}>
        {backends.map((backend) => (
          <Stack
            key={backend.id}
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1}
            sx={{ alignItems: { xs: 'flex-start', sm: 'center' } }}
          >
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
                <Typography sx={{ fontWeight: 600 }}>{backend.name}</Typography>
                <StatusChip label={kindLabel(backend.kind)} />
                {backend.kind === 's3' && (
                  <StatusChip
                    variant="outlined"
                    tone={backend.hasSecret ? 'success' : 'warning'}
                    label={backend.hasSecret ? '已保存凭证' : '缺少凭证'}
                  />
                )}
                {backend.mountCount > 0 && <StatusChip variant="outlined" label={`${backend.mountCount} 个挂载`} />}
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={mono}>
                {backendSummary(backend)}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1}>
              <Button size="small" disabled={busy} onClick={() => onTest(backend)}>
                测试连接
              </Button>
              <Button size="small" onClick={() => onEdit(backend)}>
                编辑
              </Button>
              <Button size="small" color="error" onClick={() => onDelete(backend)}>
                删除
              </Button>
            </Stack>
          </Stack>
        ))}
      </Stack>
    </SectionCard>
  );
}
