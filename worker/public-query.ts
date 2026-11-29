import { type FileEntry, fileNameMatcher } from '../shared/browse';
import { bytesToHex, sha256 } from './crypto';
import { readBrowseCursor, writeBrowseCursor } from './cursors';
import { driveState } from './drive-state';
import { HttpError } from './http';
import { encoder } from './limits';
import { logicalMountPath, mountKeyPrefix, type ResolvedMount, ROOT_MOUNT_NAME, splitMountPath } from './mounts';
import { dirStats, searchFilePage } from './r2';
import { backendForMount } from './storage-runtime';
import { requireLocatedPath } from './targets';
import type { Env } from './types';

const ROOT_STATS_MOUNTS = 4;

export async function rootStats(env: Env, mounts: ResolvedMount[]) {
  const selected = mounts.slice(0, ROOT_STATS_MOUNTS);
  const results = await Promise.all(
    selected.map(async (mount) =>
      dirStats(
        {
          backend: await backendForMount(env, mount),
          prefix: mount.rootPrefix,
        },
        '',
      ),
    ),
  );
  return {
    bytes: results.reduce((sum, item) => sum + item.bytes, 0),
    files: results.reduce((sum, item) => sum + item.files, 0),
    folders: results.reduce((sum, item) => sum + item.folders, 0),
    complete: selected.length === mounts.length && results.every((item) => item.complete),
  };
}

export const PUBLIC_SCAN_PAGES = 5;
export const PUBLIC_SEARCH_LIMIT = 150;

type SearchPosition = { index: number; cursor: string | null; after?: string };
type SearchProgress = { nextMount: number; pending: SearchPosition[]; unavailable: boolean };

function isAfterKey(path: string, after: Uint8Array): boolean {
  // Object storage orders UTF-8 keys, including names outside the BMP.
  const key = encoder.encode(path);
  for (let index = 0; index < Math.min(key.length, after.length); index += 1) {
    if (key[index] !== after[index]) return key[index] > after[index];
  }
  return key.length > after.length;
}

export async function publicSearch(env: Env, folder: string, query: string, cursor: string | null) {
  const mounts = folder ? [] : await driveState(env).listMounts('public', true);
  const reserved = new Set(mounts.filter(({ name }) => name !== ROOT_MOUNT_NAME).map(({ name }) => name));
  const targets = folder
    ? [await requireLocatedPath(env, 'public', folder)]
    : mounts.filter(({ enabled }) => enabled).map((mount) => ({ mount, rel: '' }));
  const scopeMounts = folder ? targets.map(({ mount }) => mount) : mounts;
  const identity = [
    folder,
    query,
    scopeMounts.map(({ id, backendId, name, enabled, prefixRevision }) => [id, backendId, name, enabled, prefixRevision]),
  ];
  const scope = `public-search:${bytesToHex(await sha256(encoder.encode(JSON.stringify(identity))))}`;
  const progress = (await readBrowseCursor<SearchProgress>(env, scope, cursor)) ?? { nextMount: 0, pending: [], unavailable: false };
  const { pending } = progress;
  let { nextMount, unavailable } = progress;
  const matches = fileNameMatcher(query);
  const files = new Map<string, FileEntry & { path: string }>();
  for (let page = 0; page < PUBLIC_SCAN_PAGES && files.size < PUBLIC_SEARCH_LIMIT; page += 1) {
    // Bound the number of started mounts carried in the URL. Unstarted mounts only need an index.
    const position =
      !pending[0]?.after && pending.length < PUBLIC_SCAN_PAGES && nextMount < targets.length
        ? { index: nextMount++, cursor: null }
        : pending.shift();
    if (!position) break;
    const { mount, rel } = targets[position.index];
    try {
      const backend = await backendForMount(env, mount);
      const result = await searchFilePage({ backend, prefix: mountKeyPrefix(mount) }, rel, matches, position.cursor ?? undefined);
      if (result.cursor && result.cursor === position.cursor) throw new HttpError(502, 'BACKEND_UNAVAILABLE');
      const after = position.after === undefined ? null : encoder.encode(position.after);
      let lastPath = position.after;
      let hasMoreMatches = false;
      for (const file of result.files) {
        if (after && !isAfterKey(file.path, after)) continue;
        if (!folder && mount.name === ROOT_MOUNT_NAME && reserved.has(splitMountPath(file.path)?.mountName ?? '')) continue;
        const path = logicalMountPath(mount.name, file.path);
        if (files.has(path)) continue;
        if (files.size === PUBLIC_SEARCH_LIMIT) {
          hasMoreMatches = true;
          break;
        }
        files.set(path, { ...file, path });
        lastPath = file.path;
      }
      // Re-read a partially consumed storage page from its original cursor. A key, unlike an
      // offset, still marks the boundary if an earlier object is deleted between requests.
      if (hasMoreMatches) pending.unshift({ ...position, after: lastPath });
      else if (result.cursor) {
        const next = { index: position.index, cursor: result.cursor };
        // New objects can fill the replayed page before the boundary. Keep skipping earlier
        // keys until we have actually reached a match after it.
        if (after && lastPath === position.after) pending.unshift({ ...next, after: position.after });
        else pending.push(next);
      }
    } catch (error) {
      if (folder || targets.length === 1) throw error;
      unavailable = true;
    }
  }
  const remaining = pending.length > 0 || nextMount < targets.length;
  return {
    files: [...files.values()],
    complete: !unavailable && !remaining,
    cursor: await writeBrowseCursor(env, scope, remaining ? { nextMount, pending, unavailable } : null),
    ...(unavailable && { unavailable }),
  };
}
