import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import { errorMessage } from '../../errors';
import type { Space } from '../../types';

export type BackendKind = 'r2' | 's3';

export type BackendConfig = {
  binding?: 'BUCKET' | 'PRIVATE_BUCKET';
  endpoint?: string;
  region?: string;
  bucket?: string;
  addressingMode?: 'path' | 'virtual-host';
  signPayload?: boolean;
};

export type Backend = {
  id: string;
  kind: BackendKind;
  name: string;
  config: BackendConfig;
  hasSecret: boolean;
  mountCount: number;
};

export type Mount = {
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

export type Snapshot = { backends: Backend[]; mounts: Mount[] };

export type StorageNotice = { severity: 'success' | 'error'; text: string };

export const mono = { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 };

export function kindLabel(kind: BackendKind) {
  return kind === 'r2' ? 'R2 原生绑定' : 'S3 兼容';
}

export function backendSummary(backend: Backend) {
  if (backend.kind === 'r2') return backend.config.binding ?? '未配置';
  return `${backend.config.endpoint ?? ''} / ${backend.config.bucket ?? ''}`;
}

export function supportsSpace(kind: BackendKind, binding: BackendConfig['binding'], space: Space) {
  return kind === 's3' || binding === (space === 'public' ? 'BUCKET' : 'PRIVATE_BUCKET');
}

/** Owns the storage snapshot, loading/busy flags, notice banner, and the load/act command helpers. */
export function useStorageAdmin() {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<StorageNotice | null>(null);

  const load = useCallback(async () => {
    try {
      setSnapshot(await api<Snapshot>('/api/admin/storage'));
    } catch (error) {
      setNotice({ severity: 'error', text: errorMessage(error, '无法加载存储配置。') });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (operation: () => Promise<unknown>, success: string, onSuccess?: () => void) => {
    setBusy(true);
    try {
      const result = (await operation()) as { disabled?: boolean } | undefined;
      setNotice({
        severity: 'success',
        text: result?.disabled ? '已卸载，数据仍保留，可随时恢复。' : success,
      });
      onSuccess?.();
      await load();
    } catch (error) {
      setNotice({ severity: 'error', text: errorMessage(error, '操作失败。') });
    } finally {
      setBusy(false);
    }
  };

  return { snapshot, loading, busy, notice, setNotice, load, act };
}
