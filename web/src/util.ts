import type { FileKind } from './types';

export function encodePath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function browseUrl(path: string): string {
  return path ? `/browse/${encodePath(path)}` : '/';
}

export function fileUrl(path: string, inline = false): string {
  return `/file/${encodePath(path)}${inline ? '?inline=1' : ''}`;
}

export function joinPath(base: string, name: string): string {
  return base ? `${base}/${name}` : name;
}

export function parentPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

export function formatDate(iso: string | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function fileKind(name: string, contentType = ''): FileKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'heic'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi'].includes(ext)) return 'video';
  if (['mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac'].includes(ext)) return 'audio';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (['txt', 'ass', 'srt', 'vtt', 'xml', 'json', 'csv', 'log', 'ini', 'yaml', 'yml'].includes(ext)) return 'text';
  if (contentType.startsWith('text/')) return 'text';
  if (ext === 'pdf') return 'pdf';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return 'archive';
  if (ext === 'apk' || ext === 'xapk' || ext === 'aab') return 'apk';
  if (['exe', 'msi', 'dmg', 'iso'].includes(ext)) return 'archive';
  return 'other';
}

export function isPreviewable(kind: FileKind): boolean {
  return ['image', 'video', 'audio', 'markdown', 'text', 'pdf'].includes(kind);
}

export function relativePath(path: string, name: string): string {
  return joinPath(path, name);
}
