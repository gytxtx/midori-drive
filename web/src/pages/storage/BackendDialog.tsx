import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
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
import { useEffect, useId, useState } from 'react';
import { type BackendWrite, storageApi } from '../../api';
import { errorMessage } from '../../errors';
import type { Space } from '../../types';
import { type Backend, type BackendConfig, type BackendKind, supportsSpace } from './useStorageAdmin';

interface BackendDialogProps {
  open: boolean;
  backend?: Backend;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

/** Create/edit dialog for R2 and S3-compatible storage backends. */
export default function BackendDialog({ open, backend, onClose, onSaved }: BackendDialogProps) {
  const titleId = useId();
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
    const payload: BackendWrite = { kind, name, config };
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
        await storageApi.updateBackend(backend.id, payload);
      } else {
        await storageApi.createBackend(payload);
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
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
      slotProps={{ paper: { 'aria-busy': busy } }}
    >
      <DialogTitle id={titleId}>{backend ? '编辑存储后端' : '添加存储后端'}</DialogTitle>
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
        <Button variant="contained" loading={busy} onClick={() => void save()} disabled={busy}>
          保存
        </Button>
      </DialogActions>
    </Dialog>
  );
}
