import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  IconButton,
  LinearProgress,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import CloudUploadRoundedIcon from '@mui/icons-material/CloudUploadRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import { api, ApiError, postJson } from '../api';
import { formatBytes } from '../util';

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
  status: Status;
  progress: number;
  error?: string;
}

class UploadExpired extends Error {}

const CONCURRENCY = 2;

function storageKey(path: string, file: File): string {
  return `md-upload:${path}:${file.name}:${file.size}:${file.lastModified}`;
}

function readSaved(key: string, file: File): SavedUpload | null {
  try {
    const raw = localStorage.getItem(key);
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

function writeSaved(key: string, saved: SavedUpload): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ...saved, savedAt: Date.now() }));
  } catch {
    /* storage full: resume is best-effort */
  }
}

async function initUpload(file: File, path: string, signal: AbortSignal): Promise<InitResponse> {
  const payload = {
    path,
    name: file.name,
    size: file.size,
    contentType: file.type || 'application/octet-stream',
  };
  try {
    return await api<InitResponse>('/api/upload/init', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal,
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      const overwrite = window.confirm(`「${file.name}」已存在，要覆盖吗？`);
      if (!overwrite) throw new Error('已取消：同名文件已存在');
      return api<InitResponse>('/api/upload/init', {
        method: 'POST',
        body: JSON.stringify({ ...payload, overwrite: true }),
        signal,
      });
    }
    throw error;
  }
}

async function putPart(token: string, partNumber: number, blob: Blob, signal: AbortSignal): Promise<Part> {
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await fetch(
      `/api/upload/part?token=${encodeURIComponent(token)}&part=${partNumber}`,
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
  file: File,
  path: string,
  key: string,
  signal: AbortSignal,
  onProgress: (value: number) => void,
): Promise<void> {
  let saved = readSaved(key, file);
  if (!saved) {
    const init = await initUpload(file, path, signal);
    saved = {
      token: init.token,
      partSize: init.partSize,
      parts: [],
      savedAt: Date.now(),
      name: file.name,
      size: file.size,
    };
    writeSaved(key, saved);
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
  const workers = Array.from({ length: Math.min(CONCURRENCY, Math.max(1, pending.length)) }, async () => {
    while (cursor < pending.length) {
      if (signal.aborted) throw new DOMException('aborted', 'AbortError');
      const partNumber = pending[cursor];
      cursor += 1;
      const start = (partNumber - 1) * state.partSize;
      const end = Math.min(start + state.partSize, file.size);
      const blob = file.slice(start, end);
      const part = await putPart(state.token, partNumber, blob, signal);
      done.set(part.partNumber, part);
      uploadedBytes += blob.size;
      state.parts = [...done.values()].sort((a, b) => a.partNumber - b.partNumber);
      writeSaved(key, state);
      onProgress(Math.min(1, uploadedBytes / file.size));
    }
  });
  await Promise.all(workers);

  await postJson(`/api/upload/complete?token=${encodeURIComponent(state.token)}`, { parts: state.parts });
  localStorage.removeItem(key);
}

export default function Uploader({
  path,
  onUploaded,
  onBusyChange,
}: {
  path: string;
  onUploaded: () => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const controllers = useRef(new Map<string, AbortController>());
  const inputRef = useRef<HTMLInputElement>(null);

  const busy = items.some((item) => item.status === 'uploading' || item.status === 'queued');
  useEffect(() => {
    onBusyChange?.(busy);
  }, [busy, onBusyChange]);

  const update = (id: string, patch: Partial<Item>) => {
    setItems((current) => current.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  };

  const start = async (item: Item) => {
    const controller = new AbortController();
    controllers.current.set(item.id, controller);
    update(item.id, { status: 'uploading', progress: 0, error: undefined });
    const key = storageKey(path, item.file);
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          await runUpload(item.file, path, key, controller.signal, (value) =>
            update(item.id, { progress: value }),
          );
          break;
        } catch (error) {
          if (attempt === 0 && error instanceof UploadExpired) {
            localStorage.removeItem(key);
            continue;
          }
          throw error;
        }
      }
      update(item.id, { status: 'done', progress: 1 });
      onUploaded();
    } catch (error) {
      if (controller.signal.aborted) {
        update(item.id, { status: 'canceled', error: '已取消' });
      } else {
        update(item.id, {
          status: 'error',
          error: error instanceof Error ? error.message : '上传失败',
        });
      }
    } finally {
      controllers.current.delete(item.id);
    }
  };

  const addFiles = (list: FileList | File[]) => {
    const files = Array.from(list);
    if (files.length === 0) return;
    setNotice(null);
    const next: Item[] = files.map((file) => ({
      id: crypto.randomUUID(),
      file,
      status: 'queued',
      progress: 0,
    }));
    setItems((current) => [...current, ...next]);
    for (const item of next) void start(item);
  };

  const cancel = (item: Item) => {
    controllers.current.get(item.id)?.abort();
    const key = storageKey(path, item.file);
    const saved = readSaved(key, item.file);
    if (saved) {
      void postJson(`/api/upload/abort?token=${encodeURIComponent(saved.token)}`).catch(() => undefined);
      localStorage.removeItem(key);
    }
  };

  const retry = (item: Item) => {
    void start(item);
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
          if (event.dataTransfer.files.length > 0) addFiles(event.dataTransfer.files);
        }}
        sx={{
          border: '1.5px dashed',
          borderColor: dragging ? 'primary.main' : 'divider',
          borderRadius: 3,
          p: 3,
          textAlign: 'center',
          bgcolor: dragging ? 'action.hover' : 'transparent',
          transition: 'border-color 160ms, background-color 160ms',
        }}
      >
        <CloudUploadRoundedIcon sx={{ fontSize: 40, color: 'primary.main' }} />
        <Typography variant="subtitle2" sx={{ mt: 1 }}>
          拖拽文件到这里
        </Typography>
        <Typography variant="caption" color="text.secondary" display="block">
          分片 25 MB · 支持断点续传 · 目标目录 {path ? `/${path}` : '（根目录）'}
        </Typography>
        <Button variant="outlined" sx={{ mt: 1.5 }} onClick={() => inputRef.current?.click()}>
          选择文件
        </Button>
        <input
          ref={inputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            if (event.target.files) addFiles(event.target.files);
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
                  <Typography variant="body2" noWrap title={item.file.name}>
                    {item.file.name}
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
              {item.status === 'uploading' && (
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
