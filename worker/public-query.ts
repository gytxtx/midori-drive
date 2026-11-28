import { type FileEntry, fileNameMatcher } from '../shared/browse';
import { driveState } from './drive-state';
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

export async function publicSearch(env: Env, folder: string, query: string) {
  const mounts = folder ? [] : await driveState(env).listMounts('public', true);
  const reserved = new Set(mounts.filter(({ name }) => name !== ROOT_MOUNT_NAME).map(({ name }) => name));
  const targets = folder
    ? [await requireLocatedPath(env, 'public', folder)]
    : mounts.filter(({ enabled }) => enabled).map((mount) => ({ mount, rel: '' }));
  const queue = targets.map((target) => ({ ...target, cursor: undefined as string | undefined }));
  const matches = fileNameMatcher(query);
  const files: Array<FileEntry & { path: string }> = [];
  let unavailable = false;
  for (let page = 0; page < PUBLIC_SCAN_PAGES && queue.length; page += 1) {
    const target = queue.shift()!;
    const { mount, rel, cursor } = target;
    try {
      const backend = await backendForMount(env, mount);
      const result = await searchFilePage({ backend, prefix: mountKeyPrefix(mount) }, rel, matches, cursor);
      for (const file of result.files) {
        if (!folder && mount.name === ROOT_MOUNT_NAME && reserved.has(splitMountPath(file.path)?.mountName ?? '')) continue;
        if (files.length === PUBLIC_SEARCH_LIMIT) return { files, complete: false, ...(unavailable && { unavailable }) };
        files.push({ ...file, path: logicalMountPath(mount.name, file.path) });
      }
      if (result.cursor) queue.push({ ...target, cursor: result.cursor });
    } catch (error) {
      if (folder || targets.length === 1) throw error;
      unavailable = true;
    }
  }
  return { files, complete: !unavailable && queue.length === 0, ...(unavailable && { unavailable }) };
}
