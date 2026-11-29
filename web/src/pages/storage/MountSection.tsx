import AddRoundedIcon from '@mui/icons-material/AddRounded';
import StorageOutlinedIcon from '@mui/icons-material/StorageOutlined';
import { Box, Button, Divider, Stack, Typography } from '@mui/material';
import EmptyState from '../../components/ui/EmptyState';
import SectionCard from '../../components/ui/SectionCard';
import StatusChip from '../../components/ui/StatusChip';
import type { Space } from '../../types';
import { type Mount, mono } from './useStorageAdmin';

interface MountSectionProps {
  space: Space;
  title: string;
  mounts: Mount[];
  hasCompatibleBackend: boolean;
  busy: boolean;
  backendName: (id: string) => string;
  onAdd: () => void;
  onImport: (mount: Mount) => void;
  onEdit: (mount: Mount) => void;
  onUnmount: (mount: Mount) => void;
  onRestore: (mount: Mount) => void;
}

/** Mount list for one space, including import, edit, unmount, and restore actions. */
export default function MountSection({
  space,
  title,
  mounts,
  hasCompatibleBackend,
  busy,
  backendName,
  onAdd,
  onImport,
  onEdit,
  onUnmount,
  onRestore,
}: MountSectionProps) {
  return (
    <SectionCard
      title={title}
      icon={<StorageOutlinedIcon color="primary" />}
      padding="compact"
      headerSx={{ mb: 1.5 }}
      actions={
        <Button size="small" variant="outlined" startIcon={<AddRoundedIcon />} disabled={!hasCompatibleBackend} onClick={onAdd}>
          添加挂载
        </Button>
      }
    >
      {!mounts.length && (
        <EmptyState
          compact
          icon={<StorageOutlinedIcon />}
          title={hasCompatibleBackend ? '还没有挂载。' : '还没有可用的存储后端。'}
          description={hasCompatibleBackend ? '点击右上角「添加挂载」把存储接入这个空间。' : '请先添加一个兼容该空间的存储后端。'}
        />
      )}
      <Stack divider={<Divider flexItem />} spacing={1.5}>
        {mounts.map((mount) => (
          <Stack key={mount.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { xs: 'flex-start', sm: 'center' } }}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: 'wrap', alignItems: 'center' }}>
                <Typography sx={{ fontWeight: 600 }}>{mount.name === '/' ? '/' : `/${mount.name}`}</Typography>
                <StatusChip label={backendName(mount.backendId)} />
                {!mount.writable && <StatusChip label="只读" tone="warning" variant="outlined" />}
                {!mount.enabled && <StatusChip label="已卸载" />}
              </Stack>
              <Typography variant="caption" color="text.secondary" sx={mono}>
                根前缀 {mount.rootPrefix || '（桶根）'}
              </Typography>
            </Box>
            <Stack direction="row" spacing={1}>
              {space === 'private' && mount.kind === 'r2' && mount.enabled && (
                <Button size="small" onClick={() => onImport(mount)}>
                  导入文件
                </Button>
              )}
              <Button size="small" onClick={() => onEdit(mount)}>
                编辑
              </Button>
              {mount.enabled ? (
                <Button size="small" color="warning" onClick={() => onUnmount(mount)}>
                  卸载
                </Button>
              ) : (
                <Button size="small" color="success" disabled={busy} onClick={() => onRestore(mount)}>
                  恢复
                </Button>
              )}
            </Stack>
          </Stack>
        ))}
      </Stack>
    </SectionCard>
  );
}
