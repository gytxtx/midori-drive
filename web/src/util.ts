import type { FileKind, Space } from './types';

export function encodePath(path: string): string {
  return path
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

export function browseUrl(path: string, space: Space = 'public', accountId?: string): string {
  if (space === 'private') {
    const target = path ? `/private/${encodePath(path)}` : '/private';
    return withAccount(target, accountId);
  }
  return path ? `/browse/${encodePath(path)}` : '/';
}

export function driveApi(space: Space, suffix: string): string {
  return `/api${space === 'private' ? '/private' : ''}/${suffix}`;
}

/** Appends the admin-only `account` scope, preserving any existing query string. */
export function withAccount(url: string, accountId?: string): string {
  if (!accountId) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}account=${encodeURIComponent(accountId)}`;
}

export function shareUrl(id: string): string {
  return `/share/${encodeURIComponent(id)}`;
}

export function fileUrl(path: string, inline = false, space: Space = 'public', accountId?: string): string {
  const route = space === 'private' ? '/api/private/file/' : '/file/';
  return withAccount(`${route}${encodePath(path)}${inline ? '?inline=1' : ''}`, accountId);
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

export function formatDate(iso: string | number | undefined): string {
  if (iso === undefined) return '—';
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

export function formatShortDate(iso: string | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function fileExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index < 0 ? '' : name.slice(index + 1).toLowerCase();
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

export function isPreviewable(kind: FileKind, name = ''): boolean {
  if (kind === 'image' && ['heic', 'heif'].includes(fileExtension(name))) return false;
  return ['image', 'video', 'audio', 'markdown', 'text', 'pdf'].includes(kind);
}

export function relativePath(path: string, name: string): string {
  return joinPath(path, name);
}
