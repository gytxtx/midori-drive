import { useCallback, useEffect, useState } from 'react';
import { storageApi } from '../../api';
import { errorMessage } from '../../errors';
import type { Backend, BackendConfig, BackendKind, Space, StorageSnapshot } from '../../types';

export type { Backend, BackendConfig, BackendKind, Mount, StorageSnapshot as Snapshot } from '../../types';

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
  const [snapshot, setSnapshot] = useState<StorageSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<StorageNotice | null>(null);

  const load = useCallback(async () => {
    try {
      setSnapshot(await storageApi.snapshot());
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
