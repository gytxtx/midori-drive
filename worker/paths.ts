import { HttpError } from './http';

const MAX_SEGMENT = 255;
export const MAX_KEY_BYTES = 1024;
const encoder = new TextEncoder();

/** Normalizes a site-relative path (no leading slash) and rejects traversal. */
export function normalizeRel(raw: string): string {
  const value = raw.replace(/^\/+/, '');
  if (!value) return '';
  const segments = value.split('/').filter((segment) => segment.length > 0);
  const clean: string[] = [];
  for (const segment of segments) {
    if (segment === '.' || segment === '..') throw new HttpError(400, 'BAD_PATH');
    if (segment.length > MAX_SEGMENT) throw new HttpError(400, 'BAD_PATH');
    if (/[\u0000-\u001f\\]/.test(segment)) throw new HttpError(400, 'BAD_PATH');
    clean.push(segment);
  }
  return clean.join('/');
}

/** Decodes an encoded URL suffix such as `/file/a%20b/c.apk`. */
export function decodePath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    throw new HttpError(400, 'BAD_PATH');
  }
}

export function keyFor(prefix: string, rel: string, isFolder = false): string {
  const norm = normalizeRel(rel);
  const key = `${prefix}${norm}${isFolder && norm ? '/' : ''}`;
  if (encoder.encode(key).byteLength > MAX_KEY_BYTES) throw new HttpError(400, 'BAD_PATH');
  return key;
}

export function assertObjectName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new HttpError(400, 'BAD_NAME');
  if (trimmed === '.' || trimmed === '..') throw new HttpError(400, 'BAD_NAME');
  if (trimmed.length > MAX_SEGMENT) throw new HttpError(400, 'BAD_NAME');
  if (/[/\\\u0000-\u001f]/.test(trimmed)) throw new HttpError(400, 'BAD_NAME');
  return trimmed;
}

export function accountSegment(username: string): string {
  const segment = encodeURIComponent(username);
  return segment === '.' || segment === '..' ? segment.replaceAll('.', '%2E') : segment;
}

export function parentRel(rel: string): string {
  const norm = normalizeRel(rel);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? '' : norm.slice(0, idx);
}

export function baseName(rel: string): string {
  const norm = normalizeRel(rel);
  const idx = norm.lastIndexOf('/');
  return idx === -1 ? norm : norm.slice(idx + 1);
}
