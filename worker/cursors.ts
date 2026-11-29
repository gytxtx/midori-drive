import type { BrowseOptions } from '../shared/browse';
import { signJson, verifyJson } from './crypto';
import { HttpError } from './http';
import type { PrivateCursor } from './private-catalog';
import type { Env } from './types';

export function privateCursor(raw: string | null): PrivateCursor | null {
  if (raw === null) return null;
  try {
    const value = JSON.parse(raw) as PrivateCursor;
    if (
      typeof value?.name === 'string' &&
      value.name.length > 0 &&
      value.name.length <= 255 &&
      (value.type === 'file' || value.type === 'folder')
    )
      return value;
  } catch {
    // Invalid cursors share the same response.
  }
  throw new HttpError(400, 'BAD_CURSOR');
}

export function browseOptions(params: URLSearchParams): BrowseOptions {
  const sort = params.get('sort') ?? 'name';
  const order = params.get('order') ?? 'asc';
  const filter = params.get('filter') ?? 'all';
  const folders = params.get('folders') ?? 'first';
  if (
    (sort !== 'name' && sort !== 'modified' && sort !== 'size') ||
    (order !== 'asc' && order !== 'desc') ||
    (folders !== 'first' && folders !== 'mixed') ||
    (filter !== 'all' &&
      filter !== 'folder' &&
      filter !== 'image' &&
      filter !== 'video' &&
      filter !== 'audio' &&
      filter !== 'doc' &&
      filter !== 'archive')
  ) {
    throw new HttpError(400, 'BAD_BROWSE_OPTIONS');
  }
  return { sort, order, filter, ...(folders === 'mixed' && { folders }) };
}

export async function readBrowseCursor<T>(env: Env, scope: string, raw: string | null): Promise<T | null> {
  if (raw === null) return null;
  const token = raw.length <= 16_384 ? await verifyJson<{ scope: string; value: T }>(env.SESSION_SECRET, raw) : null;
  if (!token || token.scope !== scope) throw new HttpError(400, 'BAD_CURSOR');
  return token.value;
}

export function writeBrowseCursor<T>(env: Env, scope: string, value: T | null): Promise<string | null> {
  return value === null ? Promise.resolve(null) : signJson(env.SESSION_SECRET, { scope, value });
}
