import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CloudQueueOutlinedIcon from '@mui/icons-material/CloudQueueOutlined';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import StorageOutlinedIcon from '@mui/icons-material/StorageOutlined';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormHelperText,
  FormLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';
import { api, deleteJson, postJson, putJson } from '../api';
import AdminShell from '../components/AdminShell';
import ImportFilesDialog from '../components/ImportFilesDialog';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import StatusChip from '../components/ui/StatusChip';
import { errorMessage } from '../errors';
import type { Space } from '../types';

type BackendKind = 'r2' | 's3';

type BackendConfig = {
  binding?: 'BUCKET' | 'PRIVATE_BUCKET';
  endpoint?: string;
  region?: string;
  bucket?: string;
  addressingMode?: 'path' | 'virtual-host';
  signPayload?: boolean;
};

type Backend = {
  id: string;
  kind: BackendKind;
  name: string;
  config: BackendConfig;
  hasSecret: boolean;
  mountCount: number;
};

type Mount = {
  id: string;
  kind: BackendKind;
  space: Space;
  name: string;
  backendId: string;
  rootPrefix: string;
  writable: boolean;
  enabled: boolean;
  sortOrder: number;
};

type Snapshot = { backends: Backend[]; mounts: Mount[] };

const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 };

function kindLabel(kind: BackendKind) {
  return kind === 'r2' ? 'R2 原生绑定' : 'S3 兼容';
}

function backendSummary(backend: Backend) {
  if (backend.kind === 'r2') return backend.config.binding ?? '未配置';
  return `${backend.config.endpoint ?? ''} / ${backend.config.bucket ?? ''}`;
}

function supportsSpace(kind: BackendKind, binding: BackendConfig['binding'], space: Space) {
  return kind === 's3' || binding === (space === 'public' ? 'BUCKET' : 'PRIVATE_BUCKET');
}

export default function StoragePage() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ severity: 'success' | 'error'; text: string } | null>(null);
  const [backendDialog, setBackendDialog] = useState<{ open: boolean; backend?: Backend }>({ open: false });
  const [importMount, setImportMount] = useState<Mount>();
  const [confirmTarget, setConfirmTarget] = useState<{ kind: 'backend'; item: Backend } | { kind: 'mount'; item: Mount } | null>(null);
  const [mountDialog, setMountDialog] = useState<{ open: boolean; space: Space; mount?: Mount }>({ open: false, space: 'public' });

  const load = async () => {
    try {
      setSnapshot(await api<Snapshot>('/api/admin/storage'));
    } catch (error) {
      setNotice({ severity: 'error', text: errorMessage(error, '无法加载存储配置。') });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const act = async (operation: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      const result = (await operation()) as { disabled?: boolean } | undefined;
      setNotice({
        severity: 'success',
        text: result?.disabled ? '已卸载，数据仍保留，可随时恢复。' : success,
      });
      setConfirmTarget(null);
      await load();
    } catch (error) {
      setNotice({ severity: 'error', text: errorMessage(error, '操作失败。') });
    } finally {
      setBusy(false);
    }
  };

  const backendName = (id: string) => snapshot?.backends.find((backend) => backend.id === id)?.name ?? id;

  const mountSection = (space: Space, title: string) => {
    const mounts = snapshot?.mounts.filter((mount) => mount.space === space) ?? [];
    const hasCompatibleBackend = snapshot?.backends.some(({ kind, config }) => supportsSpace(kind, config.binding, space));
    return (
      <Card component="section">
        <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
            <StorageOutlinedIcon color="primary" />
            <Typography component="h2" variant="h6">
              {title}
            </Typography>
            <Box sx={{ flex: 1 }} />
            <Button
              size="small"
              variant="outlined"
              startIcon={<AddRoundedIcon />}
              disabled={!hasCompatibleBackend}
              onClick={() => setMountDialog({ open: true, space })}
            >
              添加挂载
            </Button>
          </Stack>
          {!mounts.length && (
            <Typography variant="body2" color="text.secondary">
              还没有挂载。
            </Typography>
          )}
          <Stack divider={<Divider flexItem />} spacing={1.5}>
            {mounts.map((mount) => (
              <Stack key={mount.id} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ xs: 'flex-start', sm: 'center' }}>
                <Box sx={{ minWidth: 0, flex: 1 }}>
                  <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap' }}>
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
                    <Button size="small" onClick={() => setImportMount(mount)}>
                      导入文件
                    </Button>
                  )}
                  <Button size="small" onClick={() => setMountDialog({ open: true, space, mount })}>
                    编辑
                  </Button>
                  {mount.enabled ? (
                    <Button size="small" color="warning" onClick={() => setConfirmTarget({ kind: 'mount', item: mount })}>
                      卸载
                    </Button>
                  ) : (
                    <Button
                      size="small"
                      color="success"
                      disabled={busy}
                      onClick={() => void act(() => postJson(`/api/admin/storage/mounts/${mount.id}/restore`), '存储位置已恢复。')}
                    >
                      恢复
                    </Button>
                  )}
                </Stack>
              </Stack>
            ))}
          </Stack>
        </CardContent>
      </Card>
    );
  };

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
        <Box sx={{ display: 'grid', placeItems: 'center', minHeight: 240 }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          <Card component="section">
            <CardContent sx={{ p: { xs: 2.5, sm: 3 } }}>
              <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1.5 }}>
                <CloudQueueOutlinedIcon color="primary" />
                <Typography component="h2" variant="h6">
                  存储后端
                </Typography>
              </Stack>
              {!snapshot?.backends.length && (
                <Typography variant="body2" color="text.secondary">
                  还没有存储后端。请先添加存储后端，再选择要挂载的空间。
                </Typography>
              )}
              <Stack divider={<Divider flexItem />} spacing={1.5}>
                {snapshot?.backends.map((backend) => (
                  <Stack
                    key={backend.id}
                    direction={{ xs: 'column', sm: 'row' }}
                    spacing={1}
                    alignItems={{ xs: 'flex-start', sm: 'center' }}
                  >
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      <Stack direction="row" spacing={1} alignItems="center" useFlexGap sx={{ flexWrap: 'wrap' }}>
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
                      <Button
                        size="small"
                        disabled={busy}
                        onClick={() => void act(() => postJson(`/api/admin/storage/backends/${backend.id}/test`), '连接成功。')}
                      >
                        测试连接
                      </Button>
                      <Button size="small" onClick={() => setBackendDialog({ open: true, backend })}>
                        编辑
                      </Button>
                      <Button size="small" color="error" onClick={() => setConfirmTarget({ kind: 'backend', item: backend })}>
                        删除
                      </Button>
                    </Stack>
                  </Stack>
                ))}
              </Stack>
            </CardContent>
          </Card>

          {mountSection('public', '公开区挂载')}
          {mountSection('private', '私有区挂载')}
        </>
      )}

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
            : '分享与文件链接会立即失效，数据仍保留在存储后端，可随时恢复。'
        }
        confirmLabel={confirmTarget?.kind === 'backend' ? '确认删除' : '确认卸载'}
        danger
        busy={busy}
        onClose={() => setConfirmTarget(null)}
        onConfirm={() => {
          if (!confirmTarget) return;
          if (confirmTarget.kind === 'backend') {
            void act(() => deleteJson(`/api/admin/storage/backends/${confirmTarget.item.id}`), '存储后端已删除。');
          } else {
            void act(() => deleteJson(`/api/admin/storage/mounts/${confirmTarget.item.id}`), '存储位置已卸载。');
          }
        }}
      />
    </AdminShell>
  );
}

function BackendDialog({
  open,
  backend,
  onClose,
  onSaved,
}: {
  open: boolean;
  backend?: Backend;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [kind, setKind] = useState<BackendKind>('s3');
  const [name, setName] = useState('');
  const [binding, setBinding] = useState<'BUCKET' | 'PRIVATE_BUCKET'>('PRIVATE_BUCKET');
  const [endpoint, setEndpoint] = useState('');
  const [region, setRegion] = useState('auto');
  const [bucket, setBucket] = useState('');
  const [addressingMode, setAddressingMode] = useState<'path' | 'virtual-host'>('path');
  const [signPayload, setSignPayload] = useState(false);
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');
  const [mountSpace, setMountSpace] = useState<Space | 'none'>('none');
  const [mountName, setMountName] = useState('');
  const [rootPrefix, setRootPrefix] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setBusy(false);
    setAccessKeyId('');
    setSecretAccessKey('');
    setMountSpace('none');
    setMountName('');
    setRootPrefix('');
    if (backend) {
      setKind(backend.kind);
      setName(backend.name);
      setBinding(backend.config.binding ?? 'BUCKET');
      setEndpoint(backend.config.endpoint ?? '');
      setRegion(backend.config.region ?? 'auto');
      setBucket(backend.config.bucket ?? '');
      setAddressingMode(backend.config.addressingMode ?? 'path');
      setSignPayload(Boolean(backend.config.signPayload));
    } else {
      setKind('s3');
      setName('');
      setBinding('PRIVATE_BUCKET');
      setEndpoint('');
      setRegion('auto');
      setBucket('');
      setAddressingMode('path');
      setSignPayload(false);
    }
  }, [open, backend]);

  const save = async () => {
    setError('');
    const config: BackendConfig =
      kind === 'r2'
        ? { binding }
        : { endpoint: endpoint.trim(), region: region.trim(), bucket: bucket.trim(), addressingMode, signPayload };
    const payload: Record<string, unknown> = { kind, name, config };
    if (!backend && mountSpace !== 'none') {
      payload.mount = { space: mountSpace, name: mountName, rootPrefix };
    }
    if (kind === 's3' && (accessKeyId || secretAccessKey)) {
      if (!accessKeyId || !secretAccessKey) {
        setError('访问密钥需要成对填写。');
        return;
      }
      payload.credentials = { accessKeyId, secretAccessKey };
    }
    setBusy(true);
    try {
      if (backend) {
        await putJson(`/api/admin/storage/backends/${backend.id}`, payload);
      } else {
        await postJson('/api/admin/storage/backends', payload);
      }
      await onSaved();
    } catch (caught) {
      setError(errorMessage(caught, '保存失败。'));
    } finally {
      setBusy(false);
    }
  };

  const connectionLocked = Boolean(backend && backend.mountCount > 0);
  const lockText = '仍有挂载使用该后端，连接配置已锁定；请恢复并清空挂载，或删除整个后端后再修改。';

  const changeKind = (nextKind: BackendKind) => {
    setKind(nextKind);
    if (mountSpace !== 'none' && !supportsSpace(nextKind, binding, mountSpace)) setMountSpace('none');
  };

  const changeBinding = (nextBinding: 'BUCKET' | 'PRIVATE_BUCKET') => {
    setBinding(nextBinding);
    if (mountSpace !== 'none' && !supportsSpace(kind, nextBinding, mountSpace)) setMountSpace('none');
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{backend ? '编辑存储后端' : '添加存储后端'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            select
            label="类型"
            value={kind}
            onChange={(event) => changeKind(event.target.value as BackendKind)}
            disabled={Boolean(backend)}
          >
            <MenuItem value="r2">R2 原生绑定</MenuItem>
            <MenuItem value="s3">S3 兼容</MenuItem>
          </TextField>
          <TextField label="名称" value={name} onChange={(event) => setName(event.target.value)} />
          {connectionLocked && <Alert severity="info">{lockText}</Alert>}
          {kind === 'r2' ? (
            <TextField
              select
              label="绑定"
              value={binding}
              onChange={(event) => changeBinding(event.target.value as 'BUCKET' | 'PRIVATE_BUCKET')}
              disabled={connectionLocked}
              helperText={connectionLocked ? lockText : undefined}
            >
              <MenuItem value="BUCKET">BUCKET（公开区）</MenuItem>
              <MenuItem value="PRIVATE_BUCKET">PRIVATE_BUCKET（私有区）</MenuItem>
            </TextField>
          ) : (
            <>
              <TextField
                label="端点"
                value={endpoint}
                onChange={(event) => setEndpoint(event.target.value)}
                placeholder="https://s3.us-east-1.amazonaws.com"
                disabled={connectionLocked}
              />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <TextField
                  label="区域"
                  value={region}
                  onChange={(event) => setRegion(event.target.value)}
                  sx={{ flex: 1 }}
                  disabled={connectionLocked}
                />
                <TextField
                  label="桶"
                  value={bucket}
                  onChange={(event) => setBucket(event.target.value)}
                  sx={{ flex: 1 }}
                  disabled={connectionLocked}
                />
              </Stack>
              <TextField
                select
                label="寻址方式"
                value={addressingMode}
                onChange={(event) => setAddressingMode(event.target.value as 'path' | 'virtual-host')}
                disabled={connectionLocked}
              >
                <MenuItem value="path">path-style（MinIO / 多数兼容实现）</MenuItem>
                <MenuItem value="virtual-host">virtual-host（AWS S3 / R2）</MenuItem>
              </TextField>
              <FormControlLabel
                control={<Switch checked={signPayload} onChange={(event) => setSignPayload(event.target.checked)} />}
                label="签名请求体（供应商拒绝 UNSIGNED-PAYLOAD 时开启）"
              />
              <TextField
                label="Access Key ID"
                value={accessKeyId}
                onChange={(event) => setAccessKeyId(event.target.value)}
                placeholder={backend?.hasSecret ? '留空保持不变' : ''}
              />
              <TextField
                label="Secret Access Key"
                type="password"
                value={secretAccessKey}
                onChange={(event) => setSecretAccessKey(event.target.value)}
                placeholder={backend?.hasSecret ? '留空保持不变' : ''}
              />
              <Typography variant="caption" color="text.secondary">
                凭证以 AES-GCM 加密后写入 Durable Object，接口不会回显。
              </Typography>
            </>
          )}
          {!backend && (
            <FormControl>
              <FormLabel id="initial-mount-label">首次挂载</FormLabel>
              <RadioGroup
                aria-labelledby="initial-mount-label"
                aria-describedby="initial-mount-help"
                value={mountSpace}
                onChange={(_, value) => setMountSpace(value as Space | 'none')}
              >
                <FormControlLabel value="none" control={<Radio />} label="仅添加后端" />
                <FormControlLabel
                  value="private"
                  control={<Radio />}
                  label="挂载到私有区"
                  disabled={!supportsSpace(kind, binding, 'private')}
                />
                <FormControlLabel
                  value="public"
                  control={<Radio />}
                  label="挂载到公开区"
                  disabled={!supportsSpace(kind, binding, 'public')}
                />
              </RadioGroup>
              <FormHelperText id="initial-mount-help">公开区文件无需登录即可访问。</FormHelperText>
            </FormControl>
          )}
          {!backend && mountSpace !== 'none' && (
            <>
              <TextField
                label="挂载名或 /"
                required
                value={mountName}
                onChange={(event) => setMountName(event.target.value)}
                helperText="输入 / 可将文件直接显示在空间根目录。"
              />
              <TextField
                label="根前缀"
                value={rootPrefix}
                onChange={(event) => setRootPrefix(event.target.value)}
                helperText="留空表示桶根；同一存储下的根前缀不能重叠。"
              />
            </>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy}>
          保存
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function MountDialog({
  open,
  space,
  mount,
  backends,
  onClose,
  onSaved,
}: {
  open: boolean;
  space: Space;
  mount?: Mount;
  backends: Backend[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [backendId, setBackendId] = useState('');
  const [rootPrefix, setRootPrefix] = useState('');
  const [writable, setWritable] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const availableBackends = backends.filter(({ kind, config }) => supportsSpace(kind, config.binding, space));

  useEffect(() => {
    if (!open) return;
    setError('');
    setBusy(false);
    setName(mount?.name ?? '');
    setBackendId(mount?.backendId ?? backends.find(({ kind, config }) => supportsSpace(kind, config.binding, space))?.id ?? '');
    setRootPrefix(mount?.rootPrefix ?? '');
    setWritable(mount?.writable ?? true);
  }, [open, mount, backends, space]);

  const save = async () => {
    setError('');
    setBusy(true);
    try {
      if (mount) {
        const updated = await putJson<Mount>(`/api/admin/storage/mounts/${mount.id}`, { name, rootPrefix, writable });
        if (updated.rootPrefix !== mount.rootPrefix) window.dispatchEvent(new Event('md-stats-changed'));
      } else {
        await postJson('/api/admin/storage/mounts', {
          space,
          name,
          backendId,
          rootPrefix,
          writable,
        });
      }
      await onSaved();
    } catch (caught) {
      setError(errorMessage(caught, '保存失败。'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{mount ? '编辑存储位置' : `添加${space === 'public' ? '公开区' : '私有区'}挂载`}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            label="挂载名或 /"
            value={name}
            onChange={(event) => setName(event.target.value)}
            helperText="输入 / 可将文件直接显示在空间根目录。"
          />
          <TextField
            select
            label="存储后端"
            value={backendId}
            onChange={(event) => setBackendId(event.target.value)}
            disabled={Boolean(mount)}
          >
            {availableBackends.map((backend) => (
              <MenuItem key={backend.id} value={backend.id}>
                {backend.name}（{kindLabel(backend.kind)}）
              </MenuItem>
            ))}
          </TextField>
          <TextField
            label="根前缀"
            value={rootPrefix}
            onChange={(event) => setRootPrefix(event.target.value)}
            helperText={mount ? '留空表示桶根。修改前缀会切换挂载位置，桶内文件保留原位。' : '留空表示桶根。同一存储下的根前缀不能重叠。'}
          />
          {mount && space === 'private' && rootPrefix !== mount.rootPrefix && (
            <Typography variant="body2" color="text.secondary">
              切回原前缀时会恢复原有目录索引。
            </Typography>
          )}
          <FormControlLabel
            control={<Switch checked={writable} onChange={(event) => setWritable(event.target.checked)} />}
            label="允许管理员写入"
          />
          {mount && !mount.enabled && <Alert severity="info">该挂载已卸载。保存修改不会自动恢复，请在列表中使用“恢复”。</Alert>}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          取消
        </Button>
        <Button variant="contained" onClick={() => void save()} disabled={busy}>
          保存
        </Button>
      </DialogActions>
    </Dialog>
  );
}
