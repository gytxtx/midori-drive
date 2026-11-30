import { permissionsForRole } from '../../shared/access';
import type { FolderShortcuts, ListResponse, ReadmeResponse, SiteConfig, Space, Stats } from '../../shared/api';
import { apiRoutes } from '../../shared/api';
import type { Entry, EntryPosition } from '../../shared/browse';
import { assertOrigin, getSession, requirePermission } from '../auth';
import { bytesToHex, sha256 } from '../crypto';
import { browseOptions, privateCursor, readBrowseCursor, writeBrowseCursor } from '../cursors';
import { driveState } from '../drive-state';
import { HttpError, json, notADirectory } from '../http';
import { encoder, LIST_LIMIT, MAX_UPLOAD_BYTES, PART_SIZE } from '../limits';
import { catalogMountPath, logicalMountPath, mountKeyPrefix, ROOT_MOUNT_NAME } from '../mounts';
import { keyFor, normalizeRel } from '../paths';
import { PUBLIC_SCAN_PAGES, publicSearch, rootStats } from '../public-query';
import { ANONYMOUS_DIR_STATS_MAX_PAGES, dirStats, listDir, readObjectText, readText } from '../r2';
import { enforceLimit } from '../ratelimit';
import { readJson, requireMethod } from '../request';
import { backendForMount } from '../storage-runtime';
import { requireLocatedPath, resolvePrivateOwner, resolveTarget } from '../targets';
import type { RouteContext } from './context';

export async function handleBrowseRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, url, pathname, space, privateOwner } = c;

  if (pathname === apiRoutes.config) {
    requireMethod(request, ['GET']);
    return json<SiteConfig>({
      siteName: env.SITE_NAME,
      passwordMinLength: 10,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      partSize: PART_SIZE,
    });
  }

  if (pathname === apiRoutes.drive(space, 'entries') && request.method === 'GET') {
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${c.ip}`, ...LIST_LIMIT });
    const path = normalizeRel(url.searchParams.get('path') ?? '');
    const cursor = url.searchParams.get('cursor');
    if (privateOwner && url.searchParams.get('browse') === '1') {
      const options = browseOptions(url.searchParams);
      const scope = JSON.stringify(['private-browse', privateOwner.id, path, options]);
      const after = await readBrowseCursor<{ position: EntryPosition; mountRevision: string }>(env, scope, cursor);
      const result = await driveState(env).browsePrivate(privateOwner.id, path, options, after);
      if (result.error === 'MOUNT_NOT_FOUND') throw new HttpError(404, result.error, '存储位置不存在。');
      if (result.error === 'BAD_CURSOR') throw new HttpError(400, result.error);
      if (result.error === 'NOT_A_DIRECTORY') throw notADirectory();
      return json<ListResponse>({
        path,
        entries: result.entries,
        rootMount: result.rootMount,
        cursor: await writeBrowseCursor(
          env,
          scope,
          result.cursor ? { position: result.cursor, mountRevision: result.mountRevision } : null,
        ),
      });
    }
    const mounts = path ? [] : await driveState(env).listMounts(space, true);
    const named = mounts.filter((mount) => mount.name !== ROOT_MOUNT_NAME);
    const root = mounts.find((mount) => mount.enabled && mount.name === ROOT_MOUNT_NAME);
    const namedMounts = named.filter((mount) => mount.enabled).map(({ name }) => name);
    const mountFolders = !root || cursor === null ? namedMounts.map((name) => ({ type: 'folder' as const, name })) : [];
    if (!path && !root) return json<ListResponse>({ path, entries: mountFolders, cursor: null });
    const { mount, rel } = root ? { mount: root, rel: '' } : await requireLocatedPath(env, space, path);
    const reserved = new Set(named.map(({ name }) => name));
    const view = { path, ...(root && { rootMount: { writable: root.writable, namedMounts } }) };
    if (privateOwner) {
      const result = await driveState(env).listPrivate(privateOwner.id, catalogMountPath(mount.name, rel), privateCursor(cursor));
      if ('error' in result) throw notADirectory();
      return json<ListResponse>({
        ...view,
        entries: [...mountFolders, ...result.entries.filter(({ name }) => !reserved.has(name))],
        cursor: result.cursor ? JSON.stringify(result.cursor) : null,
      });
    }
    const store = { backend: await backendForMount(env, mount), prefix: mountKeyPrefix(mount) };
    if (url.searchParams.get('browse') === '1') {
      const viewRevision = JSON.stringify([mount.id, mount.prefixRevision, named.map(({ name, enabled }) => [name, enabled])]);
      const scope = JSON.stringify(['public-browse', path, bytesToHex(await sha256(encoder.encode(viewRevision)))]);
      let next = await readBrowseCursor<string>(env, scope, cursor);
      const entries: Entry[] = [...mountFolders];
      for (let page = 0; page < PUBLIC_SCAN_PAGES; page += 1) {
        const result = await listDir(store, rel, next);
        entries.push(...result.entries.filter(({ name }) => !reserved.has(name)));
        if (result.cursor && result.cursor === next) throw new HttpError(502, 'BACKEND_UNAVAILABLE');
        next = result.cursor;
        if (!next) break;
      }
      return json<ListResponse>({ ...view, entries, cursor: await writeBrowseCursor(env, scope, next) });
    }
    const result = await listDir(store, rel, cursor);
    return json<ListResponse>({
      ...view,
      entries: [...mountFolders, ...result.entries.filter(({ name }) => !reserved.has(name))],
      cursor: result.cursor,
    });
  }

  if (pathname === apiRoutes.drive(space, 'search')) {
    requireMethod(request, ['GET']);
    const query = (url.searchParams.get('q') ?? '').trim();
    if (!query || query.length > 120) throw new HttpError(400, 'BAD_QUERY');
    const folder = normalizeRel(url.searchParams.get('path') ?? '');
    await enforceLimit(env, { binding: env.RL_LIST, key: `search:${space}:${c.ip}`, limit: 20, windowMs: 60_000 });
    if (!privateOwner) return json(await publicSearch(env, folder, query, url.searchParams.get('cursor')));
    const scope = JSON.stringify(['private-search', privateOwner.id, folder, query]);
    const after = await readBrowseCursor<string>(env, scope, url.searchParams.get('cursor'));
    const result = await driveState(env).searchPrivate(privateOwner.id, folder, query, after ?? '');
    if (!result) throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
    return json({
      files: result.files,
      complete: result.cursor === null,
      cursor: await writeBrowseCursor(env, scope, result.cursor),
    });
  }

  if (pathname === apiRoutes.folderShortcuts) {
    requireMethod(request, ['GET']);
    const account = await requirePermission(request, env, 'shortcuts:manage');
    const canReadPrivate = permissionsForRole(account.role).includes('private:read');
    const { favorites, recent } = await driveState(env).getFolderShortcuts(account.id);
    return json<FolderShortcuts>({
      favorites: favorites.filter(({ space }) => space === 'public' || canReadPrivate),
      recent: recent.filter(({ space }) => space === 'public' || canReadPrivate),
    });
  }

  if (pathname === apiRoutes.favoriteFolders || pathname === apiRoutes.recentFolders) {
    const favorites = pathname === apiRoutes.favoriteFolders;
    requireMethod(request, favorites ? ['PUT', 'DELETE'] : ['POST', 'DELETE']);
    const account = await requirePermission(request, env, 'shortcuts:manage');
    const state = driveState(env);
    const canReadPrivate = permissionsForRole(account.role).includes('private:read');
    if (!favorites && request.method === 'DELETE') {
      assertOrigin(request, env);
      await state.updateFolderShortcut(account.id, { space: 'public', path: '' }, 'clear-recent');
      return json({ ok: true });
    }
    assertOrigin(request, env);
    const { path, space } = await readJson<{ path?: string; space: Space }>(request);
    if ((space !== 'public' && space !== 'private') || typeof path !== 'string') throw new HttpError(400, 'BAD_REQUEST');
    if (space === 'private' && !canReadPrivate) throw new HttpError(403, 'FORBIDDEN');
    const folder = normalizeRel(path);
    if (folder) {
      const { mount, rel } = await requireLocatedPath(env, space, folder);
      keyFor(mountKeyPrefix(mount, space === 'private' ? account.username : undefined), rel, true);
    }
    const action = favorites ? (request.method === 'PUT' ? 'favorite' : 'unfavorite') : 'visit';
    if (!(await state.updateFolderShortcut(account.id, { space, path: folder }, action))) {
      throw new HttpError(409, 'FAVORITE_LIMIT', '最多可收藏 100 个目录');
    }
    return json({ ok: true });
  }

  if (pathname === apiRoutes.drive(space, 'statistics')) {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `size:${c.ip}`, ...LIST_LIMIT });
    const path = normalizeRel(url.searchParams.get('path') ?? '');
    if (space === 'private') {
      const actor = await requirePermission(request, env, 'private:read');
      const owner = await resolvePrivateOwner(env, actor, url);
      const state = driveState(env);
      if (path) {
        const { mount, rel } = await requireLocatedPath(env, 'private', path);
        return json(await state.privateStats(owner.id, catalogMountPath(mount.name, rel)));
      }
      // F-14: the root total is the quota progress bar, so it must use the same
      // active+inactive catalog as `complete()`. Counting only enabled mounts
      // hid usage after an unmount or a prefix switch.
      const usage = await state.accountUsage(owner.id);
      const mounts = await state.listMounts('private');
      const pages = await Promise.all(mounts.map((mount) => state.privateStats(owner.id, mount.name)));
      return json<Stats>({
        bytes: usage.bytes,
        files: usage.files,
        folders: pages.reduce((sum, item) => sum + item.folders, 0),
        complete: pages.every((item) => item.complete),
      });
    }
    const mounts = await driveState(env).listMounts('public');
    const session = await getSession(request, env);
    const fresh = url.searchParams.get('fresh') === '1' && Boolean(session);
    // Anonymous and signed-in callers must not share a cache entry: the
    // anonymous scan budget is smaller, so its `complete` flag differs.
    const audience = session ? 'member' : 'anon';
    const query = new URLSearchParams({
      mounts: JSON.stringify(mounts.map(({ id, name, prefixRevision }) => [id, name, prefixRevision])),
      p: path,
      a: audience,
    });
    const cacheKey = new Request(`https://midori.internal/statistics/v5?${query}`);
    const cached = fresh ? null : await caches.default.match(cacheKey);
    if (cached) return cached;
    const stats = path
      ? await (async () => {
          const target = await resolveTarget(env, 'public', path);
          return dirStats(
            { backend: target.backend, prefix: target.prefix },
            target.rel,
            // F-23: anonymous requests may only scan a bounded number of pages.
            // The cache key includes the path, so without a budget every new
            // directory would trigger another full 20-page LIST walk.
            session ? undefined : ANONYMOUS_DIR_STATS_MAX_PAGES,
          );
        })()
      : await rootStats(env, mounts);
    const response = new Response(JSON.stringify(stats), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=600',
      },
    });
    c.ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  }

  if (pathname === apiRoutes.drive(space, 'readme')) {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${c.ip}`, ...LIST_LIMIT });
    const path = normalizeRel(url.searchParams.get('path') ?? '');
    const located = await driveState(env).locatePath(space, path);
    if (!located) throw new HttpError(404, path ? 'MOUNT_NOT_FOUND' : 'README_NOT_FOUND');
    const { mount, rel } = located;
    const readme = rel ? `${rel}/README.md` : 'README.md';
    const key = logicalMountPath(mount.name, readme);
    if (!path && (await driveState(env).isNamedMount(space, readme))) throw new HttpError(404, 'README_NOT_FOUND');
    let content: string | null;
    if (space === 'private') {
      const actor = await requirePermission(request, env, 'private:read');
      const owner = await resolvePrivateOwner(env, actor, url);
      const file = await driveState(env).privateFile(owner.id, catalogMountPath(mount.name, readme));
      content =
        file && file.mountId === mount.id
          ? await readObjectText(await backendForMount(env, mount), file.objectKey, 64 * 1024, file.version)
          : null;
    } else {
      content = await readText({ backend: await backendForMount(env, mount), prefix: mountKeyPrefix(mount) }, readme, 64 * 1024);
    }
    if (content === null) throw new HttpError(404, 'README_NOT_FOUND');
    return json<ReadmeResponse>({ path: key, content });
  }

  return null;
}
