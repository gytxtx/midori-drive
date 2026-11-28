import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import { Alert, Box, Button, IconButton, LinearProgress, Stack, Tooltip, Typography } from '@mui/material';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAccountScope } from '../account-scope';
import { ApiError, api, postJson } from '../api';
import { useConfig } from '../config';
import { errorMessage } from '../errors';
import { droppedFiles, selectedFiles, type UploadFile } from '../folder-upload';
import { privateUploadPrefix } from '../session';
import type { Space } from '../types';
import { driveApi, formatBytes, joinPath, parentPath, withAccount } from '../util';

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
}

interface InitResponse {
  path: string;
  uploadId: string;
  token: string;
  partSize: number;
}

type Status = 'queued' | 'uploading' | 'done' | 'error' | 'canceled';

interface Item {
  id: string;
  file: File;
  relativePath: string;
  directory: string;
  status: Status;
  progress: number;
  error?: string;
}

class UploadExpired extends Error {}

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
    uploadStorage(space).setItem(key, JSON.stringify({ ...saved, savedAt: Date.now() }));
  } catch {
    /* storage full: resume is best-effort */
  }
}

async function initUpload(
  space: Space,
  accountId: string | undefined,
  file: File,
  path: string,
  signal: AbortSignal,
  onRateLimit: () => void,
): Promise<InitResponse> {
  const payload = {
    path,
    name: file.name,
    size: file.size,
    contentType: file.type || 'application/octet-stream',
  };
  let overwrite = false;
  for (;;) {
    try {
      return await api<InitResponse>(withAccount(driveApi(space, 'upload/init'), accountId), {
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
  onProgress: (value: number) => void,
  onRateLimit: () => void,
): Promise<void> {
  let saved = readSaved(space, key, file);
  if (!saved) {
    const init = await initUpload(space, accountId, file, path, signal, onRateLimit);
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    saved = {
      token: init.token,
      partSize: init.partSize,
      parts: [],
      savedAt: Date.now(),
      name: file.name,
      size: file.size,
    };
    writeSaved(space, key, saved);
  }
  const state = saved;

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
        state.parts = [...done.values()].sort((a, b) => a.partNumber - b.partNumber);
        writeSaved(space, key, state);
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
    await postJson(withAccount(`${driveApi(space, 'upload/complete')}?token=${encodeURIComponent(state.token)}`, accountId), {
      parts: state.parts,
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === 'DESTINATION_CHANGED') uploadStorage(space).removeItem(key);
    if (error instanceof ApiError && error.code === 'BAD_UPLOAD_TOKEN') throw new UploadExpired('上传会话已过期');
    throw error;
  }
  uploadStorage(space).removeItem(key);
}

export default function Uploader({
  space,
  path,
  onUploaded,
  onBusyChange,
}: {
  space: Space;
  path: string;
  onUploaded: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { maxUploadBytes } = useConfig();
  const accountId = useAccountScope();
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const controllers = useRef(new Map<string, AbortController>());
  const needsRefresh = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const active = controllers.current;
    return () => {
      for (const [id, controller] of active) {
        controller.abort();
        const item = itemsRef.current.find((entry) => entry.id === id);
        if (!item) continue;
        const saved = readSaved(space, storageKey(space, accountId, item.directory, item.file), item.file);
        if (!saved) continue;
        void postJson(withAccount(`${driveApi(space, 'upload/abort')}?token=${encodeURIComponent(saved.token)}`, accountId)).catch(
          () => undefined,
        );
      }
    };
  }, [space, accountId]);

  const busy = items.some((item) => item.status === 'uploading' || item.status === 'queued');
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const update = useCallback((id: string, patch: Partial<Item>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }, []);

  const start = useCallback(
    async (item: Item) => {
      const controller = new AbortController();
      controllers.current.set(item.id, controller);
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
              (value) => update(item.id, { progress: value, error: undefined }),
              () => update(item.id, { error: '已达到上传频率限制，稍后自动继续' }),
            );
            break;
          } catch (error) {
            if (attempt === 0 && error instanceof UploadExpired) {
              uploadStorage(space).removeItem(key);
              continue;
            }
            throw error;
          }
        }
        needsRefresh.current = true;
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
    [space, accountId, update],
  );

  useEffect(() => {
    if (!busy && needsRefresh.current) {
      needsRefresh.current = false;
      onUploaded();
    }
  }, [busy, onUploaded]);

  useEffect(() => {
    for (const item of items) {
      if (controllers.current.size >= FILE_CONCURRENCY) break;
      if (item.status === 'queued' && !controllers.current.has(item.id)) void start(item);
    }
  }, [items, start]);

  const addFiles = (files: UploadFile[]) => {
    if (files.length === 0) {
      setNotice('没有找到可上传的文件。');
      return;
    }
    const accepted = files.filter(({ file }) => file.size > 0 && file.size <= maxUploadBytes);
    if (accepted.length === 0) {
      setNotice(`文件必须大于 0 字节，且不能超过 ${formatBytes(maxUploadBytes)}。`);
      return;
    }
    setNotice(
      accepted.length < files.length
        ? `已跳过 ${files.length - accepted.length} 个空文件或超过 ${formatBytes(maxUploadBytes)} 的文件。`
        : null,
    );
    const next: Item[] = accepted.map(({ file, relativePath }) => ({
      id: crypto.randomUUID(),
      file,
      relativePath,
      directory: parentPath(relativePath) ? joinPath(path, parentPath(relativePath)) : path,
      status: 'queued',
      progress: 0,
    }));
    setItems((current) => [...current, ...next]);
  };

  const cancel = (item: Item) => {
    if (item.status === 'queued') {
      update(item.id, { status: 'canceled', error: '已取消' });
      return;
    }
    controllers.current.get(item.id)?.abort();
    const key = storageKey(space, accountId, item.directory, item.file);
    const saved = readSaved(space, key, item.file);
    if (saved) {
      void postJson(withAccount(`${driveApi(space, 'upload/abort')}?token=${encodeURIComponent(saved.token)}`, accountId)).catch(
        () => undefined,
      );
      uploadStorage(space).removeItem(key);
    }
  };

  const retry = (item: Item) => {
    update(item.id, { status: 'queued', progress: 0, error: undefined });
  };

  const remove = (id: string) => {
    setItems((current) => current.filter((item) => item.id !== id));
  };

  const statusText = (item: Item): string => {
    switch (item.status) {
      case 'queued':
        return '等待中';
      case 'uploading':
        return '上传中';
      case 'done':
        return '已完成';
      case 'canceled':
        return '已取消';
      case 'error':
        return '失败';
      default:
        return '';
    }
  };

  return (
    <Stack spacing={1.5}>
      <Box
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          void droppedFiles(event.dataTransfer).then(addFiles, () => setNotice('无法读取拖入的文件夹，请重新选择。'));
        }}
        sx={{
          border: '1px dashed',
          borderColor: dragging ? 'primary.main' : 'var(--md-sys-color-outline-variant)',
          borderRadius: '24px',
          p: { xs: 2, sm: 3 },
          textAlign: 'center',
          bgcolor: dragging ? 'var(--md-sys-color-secondary-container)' : 'var(--md-sys-color-surface-container)',
          transition: 'border-color 160ms, background-color 160ms',
        }}
      >
        <CloudUploadRoundedIcon sx={{ fontSize: 40, color: 'primary.main' }} />
        <Typography variant="subtitle2" sx={{ mt: 1 }}>
          拖拽文件或文件夹到这里
        </Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
          分片 25 MB，支持断点续传，目标目录：{path ? `/${path}` : '根目录'}
        </Typography>
        <Button variant="outlined" sx={{ mt: 1.5 }} onClick={() => inputRef.current?.click()}>
          选择文件
        </Button>
        <Button
          sx={{ mt: 1.5, ml: 1 }}
          onClick={() => {
            folderRef.current?.setAttribute('webkitdirectory', '');
            folderRef.current?.click();
          }}
        >
          选择文件夹
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            if (event.target.files) addFiles(selectedFiles(event.target.files));
            event.target.value = '';
          }}
        />
        <input
          ref={folderRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            if (event.target.files) addFiles(selectedFiles(event.target.files));
            event.target.value = '';
          }}
        />
      </Box>

      {items.length > 0 && (
        <Box>
          {items.map((item) => (
            <Box key={item.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.75 }}>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
                  <Typography variant="body2" noWrap title={item.relativePath}>
                    {item.relativePath}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                    {formatBytes(item.file.size)}
                  </Typography>
                </Box>
                <LinearProgress
                  variant="determinate"
                  value={Math.round(item.progress * 100)}
                  color={item.status === 'error' ? 'error' : 'primary'}
                  sx={{ mt: 0.5 }}
                />
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 0.25 }}>
                  <Typography variant="caption" color="text.secondary">
                    {statusText(item)}
                  </Typography>
                  {item.status === 'uploading' && (
                    <Typography variant="caption" color="text.secondary">
                      {Math.round(item.progress * 100)}%
                    </Typography>
                  )}
                </Box>
                {item.error && (
                  <Typography variant="caption" color="error">
                    {item.error}
                  </Typography>
                )}
              </Box>
              {(item.status === 'uploading' || item.status === 'queued') && (
                <Tooltip title="取消">
                  <IconButton size="small" onClick={() => cancel(item)} aria-label="取消上传">
                    <CloseRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              {item.status === 'error' && (
                <Tooltip title="重试">
                  <IconButton size="small" onClick={() => retry(item)} aria-label="重试上传">
                    <ReplayRoundedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              {item.status === 'done' && <CheckCircleRoundedIcon color="success" fontSize="small" />}
              {(item.status === 'done' || item.status === 'canceled' || item.status === 'error') && (
                <IconButton size="small" onClick={() => remove(item.id)} aria-label="移除">
                  <CloseRoundedIcon fontSize="small" />
                </IconButton>
              )}
            </Box>
          ))}
        </Box>
      )}

      {notice && <Alert severity="info">{notice}</Alert>}
    </Stack>
  );
}
