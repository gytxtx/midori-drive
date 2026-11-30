import { apiRoutes } from '../../shared/api';
import type { FileKind, Space } from './types';

export { fileKind } from '../../shared/browse';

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

export function driveApi(space: Space, resource: string): string {
  return apiRoutes.drive(space, resource);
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
  return withAccount(`${apiRoutes.file(space, encodePath(path))}${inline ? '?inline=1' : ''}`, accountId);
}

export function shareContentUrl(id: string, path?: string): string {
  return `${apiRoutes.share(id)}/content${path ? `?path=${encodeURIComponent(path)}` : ''}`;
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

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});
const yearMonthDayFormatter = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
const monthDayFormatter = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' });
const timeFormatter = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function formatDate(iso: string | number | undefined): string {
  if (iso === undefined) return '—';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '—' : dateTimeFormatter.format(date);
}

export function formatFileModifiedDate(iso: string | undefined) {
  if (!iso) return undefined;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return undefined;

  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day = date.toDateString();

  let label: string;
  if (day === today.toDateString()) label = `今天 ${timeFormatter.format(date)}`;
  else if (day === yesterday.toDateString()) label = `昨天 ${timeFormatter.format(date)}`;
  else if (date.getFullYear() === today.getFullYear()) label = monthDayFormatter.format(date);
  else label = yearMonthDayFormatter.format(date);

  return { label, full: dateTimeFormatter.format(date), dateTime: date.toISOString() };
}

export function fileExtension(name: string): string {
  const index = name.lastIndexOf('.');
  return index < 0 ? '' : name.slice(index + 1).toLowerCase();
}

export function isPreviewable(kind: FileKind, name = ''): boolean {
  if (kind === 'image' && ['heic', 'heif'].includes(fileExtension(name))) return false;
  return ['image', 'video', 'audio', 'markdown', 'text', 'pdf'].includes(kind);
}

export function relativePath(path: string, name: string): string {
  return joinPath(path, name);
}
