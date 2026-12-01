import AddRoundedIcon from '@mui/icons-material/AddRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { Alert, Button } from '@mui/material';
import { useState } from 'react';
import { storageApi } from '../api';
import AdminShell from '../components/AdminShell';
import ImportFilesDialog from '../components/storage/ImportFilesDialog';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import LoadingState from '../components/ui/LoadingState';
import type { Space } from '../types';
import BackendDialog from './storage/BackendDialog';
import BackendSection from './storage/BackendSection';
import DownloadSettingsSection from './storage/DownloadSettingsSection';
import MountDialog from './storage/MountDialog';
import MountSection from './storage/MountSection';
import { type Backend, type Mount, supportsSpace, useStorageAdmin } from './storage/useStorageAdmin';

export default function StoragePage() {
  const { snapshot, loading, notice, setNotice, busy, load, act } = useStorageAdmin();
  const [backendDialog, setBackendDialog] = useState<{ open: boolean; backend?: Backend }>({ open: false });
  const [importMount, setImportMount] = useState<Mount>();
  const [confirmTarget, setConfirmTarget] = useState<{ kind: 'backend'; item: Backend } | { kind: 'mount'; item: Mount } | null>(null);
  const [mountDialog, setMountDialog] = useState<{ open: boolean; space: Space; mount?: Mount }>({ open: false, space: 'public' });

  const backendName = (id: string) => snapshot?.backends.find((backend) => backend.id === id)?.name ?? id;

  const renderMountSection = (space: Space, title: string) => (
    <MountSection
      space={space}
      title={title}
      mounts={snapshot?.mounts.filter((mount) => mount.space === space) ?? []}
      hasCompatibleBackend={snapshot?.backends.some(({ kind, config }) => supportsSpace(kind, config.binding, space)) ?? false}
      busy={busy}
      backendName={backendName}
      onAdd={() => setMountDialog({ open: true, space })}
      onImport={setImportMount}
      onEdit={(mount) => setMountDialog({ open: true, space, mount })}
      onUnmount={(item) => setConfirmTarget({ kind: 'mount', item })}
      onRestore={(mount) => void act(() => storageApi.restoreMount(mount.id), '存储位置已恢复。')}
    />
  );

  return (
    <AdminShell
      title="存储与挂载"
      subtitle="管理存储后端与空间挂载。S3 凭证经 AES-GCM 加密保存，界面永远不会回显密钥。"
      actions={
        <>
          <Button startIcon={<RefreshRoundedIcon />} onClick={() => void load()}>
            刷新
          </Button>
          <Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setBackendDialog({ open: true })}>
            添加后端
          </Button>
        </>
      }
    >
      {notice && (
        <Alert severity={notice.severity} onClose={() => setNotice(null)}>
          {notice.text}
        </Alert>
      )}

      {loading ? (
        <LoadingState minHeight={240} size={40} label="正在加载存储配置" />
      ) : (
        <>
          <BackendSection
            backends={snapshot?.backends ?? []}
            busy={busy}
            onTest={(backend) => void act(() => storageApi.testBackend(backend.id), '连接成功。')}
            onEdit={(backend) => setBackendDialog({ open: true, backend })}
            onDelete={(item) => setConfirmTarget({ kind: 'backend', item })}
          />

          {renderMountSection('public', '公开区挂载')}
          {renderMountSection('private', '私有区挂载')}
        </>
      )}

      <DownloadSettingsSection />

      <BackendDialog
        open={backendDialog.open}
        backend={backendDialog.backend}
        onClose={() => setBackendDialog({ open: false })}
        onSaved={async () => {
          setBackendDialog({ open: false });
          await load();
        }}
      />
      <MountDialog
        open={mountDialog.open}
        space={mountDialog.space}
        mount={mountDialog.mount}
        backends={snapshot?.backends ?? []}
        onClose={() => setMountDialog({ open: false, space: mountDialog.space })}
        onSaved={async () => {
          setMountDialog({ open: false, space: mountDialog.space });
          await load();
        }}
      />
      {importMount && <ImportFilesDialog mount={importMount} onClose={() => setImportMount(undefined)} />}

      <ConfirmDialog
        open={confirmTarget !== null}
        title={
          confirmTarget?.kind === 'backend' ? `删除存储后端「${confirmTarget.item.name}」` : `卸载挂载「${confirmTarget?.item.name ?? ''}」`
        }
        description={
          confirmTarget?.kind === 'backend'
            ? '已卸载挂载的记录和私有目录索引会一并移除，桶内对象不会被删除；删除后无法在应用内恢复。'
            : '卸载后网盘会停止提供此挂载的文件。已签发的直链可能在到期前仍有效。数据会保留，可恢复挂载。'
        }
        confirmLabel={confirmTarget?.kind === 'backend' ? '确认删除' : '确认卸载'}
        danger
        busy={busy}
        onClose={() => setConfirmTarget(null)}
        onConfirm={() => {
          if (!confirmTarget) return;
          if (confirmTarget.kind === 'backend') {
            void act(
              () => storageApi.deleteBackend(confirmTarget.item.id),
              '存储后端已删除。',
              () => setConfirmTarget(null),
            );
          } else {
            void act(
              () => storageApi.deleteMount(confirmTarget.item.id),
              '存储位置已卸载。',
              () => setConfirmTarget(null),
            );
          }
        }}
      />
    </AdminShell>
  );
}
