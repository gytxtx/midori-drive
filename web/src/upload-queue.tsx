import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api, postJson } from './api';
import { useConfig } from './config';
import { errorMessage } from './errors';
import { selectedFiles, type UploadFile } from './folder-upload';
import { privateUploadPrefix } from './session';
import type { Space } from './types';
import { driveApi, formatBytes, joinPath, parentPath, withAccount } from './util';

interface Part {
  partNumber: number;
  etag: string;
}

interface SavedUpload {
  token: string;
  partSize: number;
  parts: Part[];
  savedAt: number;
  name: string;
  size: number;
  managed?: boolean;
}

interface UploadSessionResponse {
  token: string;
  partSize: number;
  parts?: Part[];
  status?: 'active' | 'completed';
}

interface ActiveUpload {
  controller: AbortController;
  token?: string;
}

export type UploadStatus = 'queued' | 'uploading' | 'done' | 'error' | 'canceled';

export interface UploadTarget {
  space: Space;
  path: string;
  accountId?: string;
}

export interface ActiveBrowseTarget extends UploadTarget {
  canUpload: boolean;
  canManage: boolean;
  openMkdir: () => void;
}

export interface UploadItem {
  id: string;
  file: File;
  relativePath: string;
  directory: string;
  target: UploadTarget;
  status: UploadStatus;
  progress: number;
  error?: string;
}

class UploadExpired extends Error {}

/** Server codes that mean the saved multipart session can no longer be resumed. */
const INVALIDATED_UPLOAD_CODES = ['BAD_UPLOAD_TOKEN', 'DESTINATION_CHANGED', 'MOUNT_NOT_FOUND', 'SOURCE_CHANGED'];

function sessionInvalidated(error: unknown): boolean {
  return error instanceof UploadExpired || (error instanceof ApiError && INVALIDATED_UPLOAD_CODES.includes(error.code));
}

/** A failed in-flight session that should be discarded and restarted from init instead of surfacing. */
function sessionRestartable(error: unknown): boolean {
  return error instanceof UploadExpired || (error instanceof ApiError && error.code === 'SOURCE_CHANGED');
}

const CONCURRENCY = 2;
const FILE_CONCURRENCY = 2;

function retryDelay(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      window.clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, 61_000);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
  });
}

function storageKey(space: Space, accountId: string | undefined, path: string, file: File): string {
  const prefix = space === 'private' ? privateUploadPrefix : 'md-upload:';
  return `${prefix}${accountId ? `${accountId}:` : ''}${path}:${file.name}:${file.size}:${file.lastModified}`;
}

function uploadStorage(space: Space): Storage {
  return space === 'private' ? sessionStorage : localStorage;
}

function readSaved(space: Space, key: string, file: File): SavedUpload | null {
  try {
    const raw = uploadStorage(space).getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedUpload;
    if (parsed.name !== file.name || parsed.size !== file.size) return null;
    if (!parsed.savedAt || Date.now() - parsed.savedAt > 5 * 60 * 60 * 1000) return null;
    if (!parsed.token || !Array.isArray(parsed.parts)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSaved(space: Space, key: string, saved: SavedUpload): void {
  try {
    uploadStorage(space).setItem(key, JSON.stringify({ ...saved, parts: saved.managed ? [] : saved.parts, savedAt: Date.now() }));
  } catch {
    // The server can still find the session when the file is reselected.
  }
}

function removeSaved(space: Space, key: string): void {
  try {
    uploadStorage(space).removeItem(key);
  } catch {
    // The server records completion and cancellation independently.
  }
}

/** Best-effort server-side abort so an abandoned multipart session stops billing. */
async function abortUpload(space: Space, accountId: string | undefined, token: string): Promise<void> {
  await postJson(withAccount(`${driveApi(space, 'upload/abort')}?token=${encodeURIComponent(token)}`, accountId)).catch(() => undefined);
}

async function initUpload(
  space: Space,
  accountId: string | undefined,
  file: File,
  path: string,
  signal: AbortSignal,
  onRateLimit: () => void,
): Promise<UploadSessionResponse> {
  const payload = {
    path,
    name: file.name,
    size: file.size,
    lastModified: file.lastModified,
    contentType: file.type || 'application/octet-stream',
  };
  let overwrite = false;
  for (;;) {
    try {
      return await api<UploadSessionResponse>(withAccount(driveApi(space, 'upload/init'), accountId), {
        method: 'POST',
        body: JSON.stringify({ ...payload, overwrite }),
        signal,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        onRateLimit();
        await retryDelay(signal);
        continue;
      }
      if (!overwrite && error instanceof ApiError && error.code === 'ALREADY_EXISTS') {
        overwrite = window.confirm(`「${joinPath(path, file.name)}」已存在，要覆盖吗？`);
        if (!overwrite) throw new Error('已取消：同名文件已存在');
        continue;
      }
      throw error;
    }
  }
}

async function putPart(
  space: Space,
  accountId: string | undefined,
  token: string,
  partNumber: number,
  blob: Blob,
  signal: AbortSignal,
): Promise<Part> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(
      withAccount(`${driveApi(space, 'upload/part')}?token=${encodeURIComponent(token)}&part=${partNumber}`, accountId),
      { method: 'PUT', body: blob, credentials: 'same-origin', signal },
    );
    if (response.ok) return (await response.json()) as Part;
    if (response.status === 401) throw new UploadExpired('上传会话已过期');
    if (response.status === 409) {
      // The server rejects a conflicting part claim with UPLOAD_BUSY; keep the localized wording.
      const body = (await response.json().catch(() => undefined)) as { error?: string; message?: string } | undefined;
      throw new ApiError(409, body?.error ?? 'UPLOAD_BUSY', body?.message);
    }
    lastError = new Error(`分片 ${partNumber} 上传失败（HTTP ${response.status}）`);
    await new Promise((resolve) => window.setTimeout(resolve, 400 * (attempt + 1)));
  }
  throw lastError ?? new Error('分片上传失败');
}

async function runUpload(
  space: Space,
  accountId: string | undefined,
  file: File,
  path: string,
  key: string,
  signal: AbortSignal,
  onSession: (token: string) => void,
  onProgress: (value: number) => void,
  onRateLimit: () => void,
): Promise<void> {
  let saved = readSaved(space, key, file);
  if (saved?.managed) {
    try {
      const session = await api<UploadSessionResponse>(
        withAccount(`${driveApi(space, 'upload/session')}?token=${encodeURIComponent(saved.token)}`, accountId),
        { signal },
      );
      if (session.status === 'completed') {
        removeSaved(space, key);
        return;
      }
      saved.parts = session.parts ?? [];
    } catch (error) {
      if (!sessionInvalidated(error)) throw error;
      await abortUpload(space, accountId, saved.token);
      removeSaved(space, key);
      saved = null;
    }
  }
  if (!saved) {
    const init = await initUpload(space, accountId, file, path, signal, onRateLimit);
    signal.throwIfAborted();
    if (init.status === 'completed') return;
    saved = {
      token: init.token,
      partSize: init.partSize,
      parts: init.parts ?? [],
      managed: init.status === 'active',
      savedAt: Date.now(),
      name: file.name,
      size: file.size,
    };
    writeSaved(space, key, saved);
  }
  const state = saved;
  onSession(state.token);

  const totalParts = Math.max(1, Math.ceil(file.size / state.partSize));
  const done = new Map(state.parts.map((part) => [part.partNumber, part]));
  let uploadedBytes = 0;
  for (const [partNumber] of done) {
    const start = (partNumber - 1) * state.partSize;
    uploadedBytes += Math.min(state.partSize, file.size - start);
  }
  onProgress(Math.min(1, uploadedBytes / file.size));

  const pending: number[] = [];
  for (let partNumber = 1; partNumber <= totalParts; partNumber += 1) {
    if (!done.has(partNumber)) pending.push(partNumber);
  }

  let cursor = 0;
  let stopped = false;
  const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, pending.length)) }, async () => {
    try {
      while (!stopped && cursor < pending.length) {
        signal.throwIfAborted();
        const partNumber = pending[cursor];
        cursor += 1;
        const start = (partNumber - 1) * state.partSize;
        const end = Math.min(start + state.partSize, file.size);
        const blob = file.slice(start, end);
        const part = await putPart(space, accountId, state.token, partNumber, blob, signal);
        signal.throwIfAborted();
        done.set(part.partNumber, part);
        uploadedBytes += blob.size;
        if (!state.managed) {
          state.parts = [...done.values()].sort((a, b) => a.partNumber - b.partNumber);
          writeSaved(space, key, state);
        }
        onProgress(Math.min(1, uploadedBytes / file.size));
      }
    } catch (error) {
      stopped = true;
      throw error;
    }
  });
  const results = await Promise.allSettled(workers);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure) throw failure.reason;
  signal.throwIfAborted();

  try {
    await api(withAccount(`${driveApi(space, 'upload/complete')}?token=${encodeURIComponent(state.token)}`, accountId), {
      method: 'POST',
      ...(state.managed ? {} : { body: JSON.stringify({ parts: state.parts }) }),
      signal,
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'DESTINATION_CHANGED') removeSaved(space, key);
    if (error instanceof ApiError && error.code === 'BAD_UPLOAD_TOKEN') throw new UploadExpired('上传会话已过期');
    throw error;
  }
  removeSaved(space, key);
}

interface UploadQueueContextValue {
  items: UploadItem[];
  notice: string | null;
  clearNotice: () => void;
  busy: boolean;
  activeTarget: ActiveBrowseTarget | null;
  setActiveTarget: (target: ActiveBrowseTarget | null) => void;
  enqueueFiles: (files: UploadFile[], target: UploadTarget) => void;
  openFilePicker: (target: UploadTarget) => void;
  openFolderPicker: (target: UploadTarget) => void;
  cancelItem: (item: UploadItem) => void;
  retryItem: (item: UploadItem) => void;
  removeItem: (id: string) => void;
  clearCompleted: () => void;
}

const UploadQueueContext = createContext<UploadQueueContextValue>({
  items: [],
  notice: null,
  clearNotice: () => undefined,
  busy: false,
  activeTarget: null,
  setActiveTarget: () => undefined,
  enqueueFiles: () => undefined,
  openFilePicker: () => undefined,
  openFolderPicker: () => undefined,
  cancelItem: () => undefined,
  retryItem: () => undefined,
  removeItem: () => undefined,
  clearCompleted: () => undefined,
});

/** Global non-blocking multipart upload queue shared across routes. */
export function UploadProvider({ children }: { children: ReactNode }) {
  const { maxUploadBytes } = useConfig();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeTarget, setActiveTarget] = useState<ActiveBrowseTarget | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const controllers = useRef(new Map<string, ActiveUpload>());
  const completedTargets = useRef<UploadTarget[]>([]);
  const pickerTargetRef = useRef<UploadTarget>({ space: 'private', path: '' });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  const busy = items.some((item) => item.status === 'uploading' || item.status === 'queued');

  useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [busy]);

  useEffect(() => {
    const abortPrivateOnExpire = () => {
      for (const item of itemsRef.current) {
        if (item.target.space !== 'private') continue;
        controllers.current.get(item.id)?.controller.abort();
      }
      setItems((current) => current.filter((item) => item.target.space !== 'private'));
    };
    window.addEventListener('md-session-expired', abortPrivateOnExpire);
    return () => window.removeEventListener('md-session-expired', abortPrivateOnExpire);
  }, []);

  useEffect(() => {
    const active = controllers.current;
    return () => {
      for (const { controller } of active.values()) controller.abort();
    };
  }, []);

  const update = useCallback((id: string, patch: Partial<UploadItem>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const start = useCallback(
    async (item: UploadItem) => {
      const { space, accountId } = item.target;
      const controller = new AbortController();
      const active: ActiveUpload = { controller };
      controllers.current.set(item.id, active);
      update(item.id, { status: 'uploading', progress: 0, error: undefined });
      const key = storageKey(space, accountId, item.directory, item.file);
      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            await runUpload(
              space,
              accountId,
              item.file,
              item.directory,
              key,
              controller.signal,
              (token) => {
                active.token = token;
              },
              (value) => update(item.id, { progress: value, error: undefined }),
              () => update(item.id, { error: '已达到上传频率限制，稍后自动继续' }),
            );
            break;
          } catch (error) {
            if (attempt === 0 && sessionRestartable(error)) {
              if (active.token) await abortUpload(space, accountId, active.token);
              removeSaved(space, key);
              active.token = undefined;
              continue;
            }
            throw error;
          }
        }
        completedTargets.current.push(item.target);
        update(item.id, { status: 'done', progress: 1 });
      } catch (error) {
        if (controller.signal.aborted) {
          update(item.id, { status: 'canceled', error: '已取消' });
        } else {
          update(item.id, {
            status: 'error',
            error: errorMessage(error, '上传失败'),
          });
        }
      } finally {
        controllers.current.delete(item.id);
      }
    },
    [update],
  );

  useEffect(() => {
    if (!busy && completedTargets.current.length > 0) {
      const targets = completedTargets.current.splice(0);
      window.dispatchEvent(new CustomEvent('md-upload-done', { detail: { targets } }));
      window.dispatchEvent(new Event('md-stats-changed'));
    }
    for (const item of items) {
      if (controllers.current.size >= FILE_CONCURRENCY) break;
      if (item.status === 'queued' && !controllers.current.has(item.id)) void start(item);
    }
  }, [busy, items, start]);

  const enqueueFiles = useCallback(
    (files: UploadFile[], target: UploadTarget) => {
      if (files.length === 0) {
        setNotice('没有找到可上传的文件。');
        return;
      }
      const accepted = files.filter(({ file }) => file.size > 0 && file.size <= maxUploadBytes);
      if (accepted.length === 0) {
        setNotice(`文件必须大于 0 字节，且不能超过 ${formatBytes(maxUploadBytes)}。`);
        return;
      }
      // Same file dropped twice while an earlier copy is still in flight must not upload in parallel.
      const inFlight = new Set(
        itemsRef.current
          .filter((item) => item.status === 'queued' || item.status === 'uploading')
          .map((item) => storageKey(item.target.space, item.target.accountId, item.directory, item.file)),
      );
      const claimed = new Set<string>();
      const next: UploadItem[] = [];
      let alreadyQueued = 0;
      for (const { file, relativePath } of accepted) {
        const directory = parentPath(relativePath) ? joinPath(target.path, parentPath(relativePath)) : target.path;
        const key = storageKey(target.space, target.accountId, directory, file);
        if (inFlight.has(key) || claimed.has(key)) {
          alreadyQueued += 1;
          continue;
        }
        claimed.add(key);
        next.push({
          id: crypto.randomUUID(),
          file,
          relativePath,
          directory,
          target,
          status: 'queued',
          progress: 0,
        });
      }
      const skipped = files.length - accepted.length;
      const messages: string[] = [];
      if (skipped > 0) messages.push(`已跳过 ${skipped} 个空文件或超过 ${formatBytes(maxUploadBytes)} 的文件。`);
      if (alreadyQueued > 0) messages.push(`已跳过 ${alreadyQueued} 个已在队列中的相同文件。`);
      setNotice(messages.length > 0 ? messages.join(' ') : null);
      if (next.length === 0) return;
      // Re-check against the freshest queue so a rapid second drop cannot duplicate a key.
      setItems((current) => {
        const pending = new Set(
          current
            .filter((item) => item.status === 'queued' || item.status === 'uploading')
            .map((item) => storageKey(item.target.space, item.target.accountId, item.directory, item.file)),
        );
        const added = next.filter((item) => {
          const key = storageKey(item.target.space, item.target.accountId, item.directory, item.file);
          if (pending.has(key)) return false;
          pending.add(key);
          return true;
        });
        return added.length > 0 ? [...current, ...added] : current;
      });
    },
    [maxUploadBytes],
  );

  const openFilePicker = useCallback((target: UploadTarget) => {
    pickerTargetRef.current = target;
    fileInputRef.current?.click();
  }, []);

  const openFolderPicker = useCallback((target: UploadTarget) => {
    pickerTargetRef.current = target;
    folderInputRef.current?.setAttribute('webkitdirectory', '');
    folderInputRef.current?.click();
  }, []);

  const cancelItem = useCallback(
    (item: UploadItem) => {
      if (item.status === 'queued') {
        update(item.id, { status: 'canceled', error: '已取消' });
        return;
      }
      const active = controllers.current.get(item.id);
      active?.controller.abort();
      const { space, accountId } = item.target;
      const key = storageKey(space, accountId, item.directory, item.file);
      const token = active?.token ?? readSaved(space, key, item.file)?.token;
      if (token) {
        void abortUpload(space, accountId, token);
        removeSaved(space, key);
      }
    },
    [update],
  );

  const retryItem = useCallback(
    (item: UploadItem) => {
      update(item.id, { status: 'queued', progress: 0, error: undefined });
    },
    [update],
  );

  const removeItem = useCallback((id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
  }, []);

  const clearCompleted = useCallback(() => {
    setItems((current) => current.filter((item) => item.status === 'queued' || item.status === 'uploading'));
    setNotice(null);
  }, []);

  const clearNotice = useCallback(() => setNotice(null), []);

  const value = useMemo(
    () => ({
      items,
      notice,
      clearNotice,
      busy,
      activeTarget,
      setActiveTarget,
      enqueueFiles,
      openFilePicker,
      openFolderPicker,
      cancelItem,
      retryItem,
      removeItem,
      clearCompleted,
    }),
    [
      items,
      notice,
      clearNotice,
      busy,
      activeTarget,
      enqueueFiles,
      openFilePicker,
      openFolderPicker,
      cancelItem,
      retryItem,
      removeItem,
      clearCompleted,
    ],
  );

  return (
    <UploadQueueContext.Provider value={value}>
      {children}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files) enqueueFiles(selectedFiles(event.target.files), pickerTargetRef.current);
          event.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          if (event.target.files) enqueueFiles(selectedFiles(event.target.files), pickerTargetRef.current);
          event.target.value = '';
        }}
      />
    </UploadQueueContext.Provider>
  );
}

export function useUploadQueue(): UploadQueueContextValue {
  return useContext(UploadQueueContext);
}
