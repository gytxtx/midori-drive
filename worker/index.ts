import { permissionsForRole } from '../shared/access';
import { type BrowseOptions, type Entry, type EntryPosition, type FileEntry, fileNameMatcher } from '../shared/browse';
import {
  type Account,
  ADMIN_ACCOUNT_ID,
  assertDisplayName,
  assertPassword,
  assertQuotaBytes,
  assertUsername,
  normalizeUsername,
  quotaExceeded,
} from './accounts';
import {
  assertOrigin,
  createSession,
  getSession,
  hashPassword,
  requirePermission,
  revokeSession,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  verifyPassword,
} from './auth';
import type { S3Credentials } from './backends/s3';
import type { StorageBackend } from './backends/types';
import { bytesToB64u, bytesToHex, randomBytes, sha256, signJson, verifyJson } from './crypto';
import { driveState } from './drive-state';
import { errorResponse, HttpError, json, serializeCookie, withSecurityHeaders } from './http';
import {
  type BackendConfig,
  type BackendKind,
  catalogMountPath,
  logicalCatalogPath,
  logicalMountPath,
  mountKeyPrefix,
  mountRelativePath,
  type ResolvedMount,
  ROOT_MOUNT_NAME,
  splitMountPath,
} from './mounts';
import { assertObjectName, decodePath, keyFor, normalizeRel, parentRel } from './paths';
import { PRIVATE_UPLOAD_ID, type PrivateCursor, type PrivateUpload } from './private-catalog';
import { publishQueue } from './publish';
import {
  abortMultipart,
  deleteEntry,
  dirStats,
  hasFileAncestor,
  headFile,
  listDir,
  makeFolder,
  readObjectText,
  readText,
  type Space,
  searchFilePage,
  serveFile,
  serveObject,
  startMultipart,
  uploadPart,
} from './r2';
import { clientIp, enforceLimit } from './ratelimit';
import { createShare, isRecordId, listShares, openShare, unlockShare } from './shares';
import { backendForMount, clearStorageRuntimeCache } from './storage-runtime';
import type { Env } from './types';
import {
  authenticationOptions,
  clearChallengeCookie,
  clearCredentials,
  deleteCredential,
  listCredentials,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from './webauthn';

export { DriveState } from './drive-state';
export { RateLimiter } from './limiter';
export { PublishQueue } from './publish';

const PART_SIZE = 25 * 1024 * 1024;
const MAX_PARTS = 10_000;
const MAX_UPLOAD_BYTES = PART_SIZE * MAX_PARTS;
const UPLOAD_TTL_SECONDS = 6 * 60 * 60;

const LIST_LIMIT = { limit: 60, windowMs: 60_000 };
const DOWNLOAD_LIMIT = { limit: 20, windowMs: 60_000 };
const RANGE_LIMIT = { limit: 120, windowMs: 60_000 };
const UPLOAD_LIMIT = { limit: 60, windowMs: 60_000 };
const LOGIN_LIMIT = { limit: 5, windowMs: 60_000 };
const USER_LOGIN_LIMIT = { limit: 10, windowMs: 60_000 };
const JOIN_LIMIT = { limit: 5, windowMs: 60_000 };
const encoder = new TextEncoder();

async function readJson<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (text.length > 1_000_000) throw new HttpError(413, 'BODY_TOO_LARGE');
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
    return value as T;
  } catch {
    throw new HttpError(400, 'BAD_JSON');
  }
}

function requireMethod(req: Request, methods: string[]): void {
  if (!methods.includes(req.method)) throw new HttpError(405, 'METHOD_NOT_ALLOWED');
}

type UploadToken = {
  typ: 'upload';
  k: string;
  u: string;
  m: string;
  prefixRevision?: number;
  exp: number;
  space?: Space;
  accountId?: string;
  ownerId?: string;
  expectedVersion?: string | null;
  writeId?: string;
  privateUpload?: Omit<PrivateUpload, 'objectKey'>;
};

type BackendBody = {
  kind?: BackendKind;
  name?: string;
  config?: BackendConfig;
  credentials?: S3Credentials | null;
  mount?: { space: Space; name?: string; rootPrefix?: string; writable?: boolean };
};

async function resolveTarget(
  env: Env,
  space: Space,
  path: string,
  username?: string,
): Promise<{ mount: ResolvedMount; rel: string; backend: StorageBackend; prefix: string }> {
  const { mount, rel } = await requireLocatedPath(env, space, path);
  return {
    mount,
    rel,
    backend: await backendForMount(env, mount),
    prefix: mountKeyPrefix(mount, username),
  };
}

async function requireLocatedPath(env: Env, space: Space, path: string) {
  const target = await driveState(env).locatePath(space, path);
  if (target) return target;
  if (!path) throw new HttpError(400, 'MOUNT_REQUIRED', '请先进入一个存储位置。');
  throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
}

async function requireWritablePath(env: Env, space: Space, path: string) {
  const target = await requireLocatedPath(env, space, path);
  if (!target.mount.writable) throw new HttpError(403, 'MOUNT_READ_ONLY', '该存储位置为只读。');
  return target;
}

async function requireUnreservedPath(env: Env, mount: ResolvedMount, rel: string) {
  if (mount.name === ROOT_MOUNT_NAME && (await driveState(env).isNamedMount(mount.space, rel))) {
    throw new HttpError(409, 'ALREADY_EXISTS', '该路径已用于其他挂载。');
  }
}

/**
 * Private paths belong to one account. Administrators may pass `?account=<id>`
 * to operate on another account's tree; members can only ever use their own.
 */
async function resolvePrivateOwner(env: Env, actor: Account, url: URL): Promise<Account> {
  const requested = url.searchParams.get('account');
  if (!requested || requested === actor.id) return actor;
  if (actor.role !== 'administrator') throw new HttpError(403, 'FORBIDDEN', '不能访问其他账号的空间。');
  const target = await driveState(env).getAccount(requested);
  if (!target) throw new HttpError(404, 'ACCOUNT_NOT_FOUND', '账号不存在。');
  return target;
}

function accountPayload(account: Account) {
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    status: account.status,
    mustChangePassword: account.mustChangePassword,
    quotaBytes: account.quotaBytes,
  };
}

async function inviteCodeHash(code: string): Promise<string> {
  return bytesToHex(await sha256(encoder.encode(code)));
}

function newInviteCode(): string {
  return bytesToB64u(randomBytes(24));
}

function temporaryPassword(): string {
  return bytesToB64u(randomBytes(18));
}

function assertRole(value: unknown): 'administrator' | 'member' {
  if (value !== 'administrator' && value !== 'member') {
    throw new HttpError(400, 'BAD_ROLE', '角色必须是 administrator 或 member。');
  }
  return value;
}

function assertInviteDays(value: unknown): number {
  const days = value === undefined ? 7 : Number(value);
  if (days !== 7) throw new HttpError(400, 'BAD_INVITE_DAYS', '邀请链接固定 7 天有效。');
  return days;
}

const ROOT_STATS_MOUNTS = 4;

async function rootStats(env: Env, mounts: ResolvedMount[]) {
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

async function requireUploadToken(
  url: URL,
  env: Env,
  space: Space,
  accountId: string,
  allowExpired = false,
  allowInactive = false,
): Promise<{ token: UploadToken; mount: ResolvedMount }> {
  const token = await verifyJson<UploadToken>(env.SESSION_SECRET, url.searchParams.get('token'));
  if (
    !token ||
    token.typ !== 'upload' ||
    (token.space ?? 'public') !== space ||
    (token.accountId ?? ADMIN_ACCOUNT_ID) !== accountId ||
    (!allowExpired && token.exp <= Math.floor(Date.now() / 1000)) ||
    !token.m
  ) {
    throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
  }
  if (space === 'private' && (!token.ownerId || !token.privateUpload || token.privateUpload.ownerId !== token.ownerId)) {
    throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
  }
  const mount = await driveState(env).mountById(token.m);
  if (!mount || mount.space !== space || (space === 'private' && token.privateUpload?.mountId !== mount.id)) {
    throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
  }
  if (!allowInactive) {
    if (!mount.enabled) throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
    if (!mount.writable) throw new HttpError(403, 'MOUNT_READ_ONLY', '该存储位置为只读。');
    if ((token.prefixRevision ?? 0) !== mount.prefixRevision || !token.k.startsWith(mount.rootPrefix)) {
      throw new HttpError(409, 'DESTINATION_CHANGED', '存储根前缀已变更，请重新上传。');
    }
    if (space === 'private' && token.privateUpload && !token.privateUpload.path.startsWith(`${mount.name}/`)) {
      throw new HttpError(409, 'SOURCE_CHANGED', '存储位置已重命名，请重新上传。');
    }
  }
  return { token, mount };
}

function privateCursor(raw: string | null): PrivateCursor | null {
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

function browseOptions(params: URLSearchParams): BrowseOptions {
  const sort = params.get('sort') ?? 'name';
  const order = params.get('order') ?? 'asc';
  const filter = params.get('filter') ?? 'all';
  if (
    (sort !== 'name' && sort !== 'modified' && sort !== 'size') ||
    (order !== 'asc' && order !== 'desc') ||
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
  return { sort, order, filter };
}

async function readBrowseCursor<T>(env: Env, scope: string, raw: string | null): Promise<T | null> {
  if (raw === null) return null;
  const token = raw.length <= 16_384 ? await verifyJson<{ scope: string; value: T }>(env.SESSION_SECRET, raw) : null;
  if (!token || token.scope !== scope) throw new HttpError(400, 'BAD_CURSOR');
  return token.value;
}

function writeBrowseCursor<T>(env: Env, scope: string, value: T | null): Promise<string | null> {
  return value === null ? Promise.resolve(null) : signJson(env.SESSION_SECRET, { scope, value });
}

const PUBLIC_SCAN_PAGES = 5;
const PUBLIC_SEARCH_LIMIT = 150;

async function publicSearch(env: Env, folder: string, query: string) {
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

function recordCursor(url: URL): number | null {
  const raw = url.searchParams.get('before');
  if (raw === null) return null;
  const cursor = Number(raw);
  if (!Number.isSafeInteger(cursor) || cursor < 1) throw new HttpError(400, 'BAD_CURSOR');
  return cursor;
}

async function limitFile(request: Request, env: Env, ip: string) {
  const hasRange = request.headers.has('range');
  await enforceLimit(env, {
    binding: hasRange ? env.RL_RANGE : env.RL_DOWNLOAD,
    key: `${hasRange ? 'range' : 'dl'}:${ip}`,
    ...(hasRange ? RANGE_LIMIT : DOWNLOAD_LIMIT),
  });
}

const privateReadRoutes = new Set(['/api/list', '/api/search', '/api/size', '/api/readme']);
const privateWriteRoutes = new Set([
  '/api/mkdir',
  '/api/file',
  '/api/move',
  '/api/upload/init',
  '/api/upload/part',
  '/api/upload/complete',
  '/api/upload/abort',
]);

async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const ip = clientIp(request);
  const space: Space = url.pathname.startsWith('/api/private/') ? 'private' : 'public';
  const pathname = space === 'private' ? '/api/' + url.pathname.slice('/api/private/'.length) : url.pathname;

  let privateOwner: Account | undefined;
  if (space === 'private' && !privateWriteRoutes.has(pathname)) {
    const actor = await requirePermission(request, env, 'private:read');
    const owner = await resolvePrivateOwner(env, actor, url);
    privateOwner = owner;
    if (pathname.startsWith('/api/file/')) {
      requireMethod(request, ['GET', 'HEAD']);
      await limitFile(request, env, ip);
      const path = normalizeRel(decodePath(pathname.slice('/api/file/'.length)));
      const { mount, rel } = await requireLocatedPath(env, 'private', path);
      const file = rel ? await driveState(env).privateFile(owner.id, catalogMountPath(mount.name, rel)) : null;
      if (!file || file.mountId !== mount.id) throw new HttpError(404, 'FILE_NOT_FOUND');
      return serveObject(request, await backendForMount(env, mount), file.objectKey, path, 'private', file.version);
    }
    if (!privateReadRoutes.has(pathname)) throw new HttpError(404, 'NOT_FOUND');
  }

  if (pathname.startsWith('/api/share/')) {
    const [id, resource, ...rest] = pathname.slice('/api/share/'.length).split('/');
    if (rest.length || !isRecordId(id) || (resource !== undefined && resource !== 'file' && resource !== 'unlock')) {
      throw new HttpError(404, 'LINK_UNAVAILABLE');
    }
    if (resource === 'unlock') {
      requireMethod(request, ['POST']);
      assertOrigin(request, env);
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `share-unlock:${ip}`, limit: 20, windowMs: 60_000 });
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `share-unlock:${id}:${ip}`, ...LOGIN_LIMIT });
      const { password } = await readJson<{ password?: string }>(request);
      if (typeof password !== 'string' || !password || password.length > 128) throw new HttpError(400, 'BAD_REQUEST');
      return json({ ok: true }, { headers: { 'set-cookie': await unlockShare(env, id, password) } });
    }
    if (resource === 'file') {
      requireMethod(request, ['GET', 'HEAD']);
      await limitFile(request, env, ip);
      return openShare(env, id, request, true);
    }
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${ip}`, ...LIST_LIMIT });
    return json({ file: await openShare(env, id, request) }, { headers: { 'x-robots-tag': 'noindex, nofollow' } });
  }

  if (pathname === '/api/shares') {
    requireMethod(request, ['GET', 'POST', 'DELETE']);
    const account = await requirePermission(request, env, 'shares:manage');
    if (request.method === 'GET') return json(await listShares(env, recordCursor(url), account));
    assertOrigin(request, env);
    if (request.method === 'DELETE') {
      const { id } = await readJson<{ id?: string }>(request);
      if (typeof id !== 'string' || !isRecordId(id)) throw new HttpError(400, 'BAD_REQUEST');
      const ownerId = await driveState(env).shareOwner(id);
      if (!ownerId || (account.role !== 'administrator' && ownerId !== account.id)) {
        throw new HttpError(404, 'SHARE_NOT_FOUND', '分享不存在。');
      }
      if (!(await driveState(env).revokeShare(id, account.role === 'administrator' ? undefined : account.id))) {
        throw new HttpError(404, 'SHARE_NOT_FOUND', '分享不存在。');
      }
      return json({ ok: true });
    }
    const body = await readJson<{ path?: string; version?: string; days?: number; password?: string }>(request);
    const path = normalizeRel(String(body.path ?? ''));
    const days = body.days ?? 7;
    if (
      !path ||
      typeof body.version !== 'string' ||
      !body.version ||
      ![1, 7, 30].includes(days) ||
      (body.password !== undefined && (typeof body.password !== 'string' || body.password.length > 128))
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    return json(await createShare(env, account.id, path, body.version, days, account.id, account.username, body.password), { status: 201 });
  }

  if (pathname === '/api/publish' || pathname === '/api/publish/retry') {
    requireMethod(request, pathname.endsWith('/retry') ? ['POST'] : ['GET', 'POST']);
    const account = await requirePermission(request, env, 'publish:manage');
    const queue = publishQueue(env);
    if (request.method === 'GET') return json(await queue.listJobs(recordCursor(url)));
    assertOrigin(request, env);
    if (pathname.endsWith('/retry')) {
      const { id } = await readJson<{ id?: string }>(request);
      if (typeof id !== 'string' || !isRecordId(id)) throw new HttpError(400, 'BAD_REQUEST');
      const result = await queue.retry(id);
      if (result !== 'OK') throw new HttpError(result === 'NOT_FOUND' ? 404 : 409, result);
      return json({ ok: true });
    }
    const body = await readJson<{ source?: string; version?: string; folder?: string; name?: string; overwriteVersion?: string }>(request);
    const source = normalizeRel(String(body.source ?? ''));
    const folder = normalizeRel(String(body.folder ?? ''));
    const name = assertObjectName(String(body.name ?? ''));
    if (
      !source ||
      typeof body.version !== 'string' ||
      !body.version ||
      (body.overwriteVersion !== undefined && typeof body.overwriteVersion !== 'string')
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    const destination = folder ? `${folder}/${name}` : name;
    const result = await queue.enqueue(source, body.version, destination, account.id, account.id, body.overwriteVersion);
    const status = result.error === 'DESTINATION_READ_ONLY' ? 403 : result.error ? 409 : 202;
    return json(result.error ? result : result.job, { status });
  }

  if (pathname === '/api/config') {
    requireMethod(request, ['GET']);
    return json({
      siteName: env.SITE_NAME,
      passwordMinLength: 10,
      maxUploadBytes: MAX_UPLOAD_BYTES,
      partSize: PART_SIZE,
    });
  }

  if (pathname === '/api/list') {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${ip}`, ...LIST_LIMIT });
    const path = normalizeRel(url.searchParams.get('path') ?? '');
    const cursor = url.searchParams.get('cursor');
    if (privateOwner && url.searchParams.get('browse') === '1') {
      const options = browseOptions(url.searchParams);
      const scope = JSON.stringify(['private-browse', privateOwner.id, path, options]);
      const after = await readBrowseCursor<{ position: EntryPosition; mountRevision: string }>(env, scope, cursor);
      const result = await driveState(env).browsePrivate(privateOwner.id, path, options, after);
      if (result.error === 'MOUNT_NOT_FOUND') throw new HttpError(404, result.error, '存储位置不存在。');
      if (result.error === 'BAD_CURSOR') throw new HttpError(400, result.error);
      return json({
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
    if (!path && !root) return json({ path, entries: mountFolders, cursor: null });
    const { mount, rel } = root ? { mount: root, rel: '' } : await requireLocatedPath(env, space, path);
    const reserved = new Set(named.map(({ name }) => name));
    const view = { path, ...(root && { rootMount: { writable: root.writable, namedMounts } }) };
    if (privateOwner) {
      const result = await driveState(env).listPrivate(privateOwner.id, catalogMountPath(mount.name, rel), privateCursor(cursor));
      return json({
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
      return json({ ...view, entries, cursor: await writeBrowseCursor(env, scope, next) });
    }
    const result = await listDir(store, rel, cursor);
    return json({
      ...view,
      entries: [...mountFolders, ...result.entries.filter(({ name }) => !reserved.has(name))],
      cursor: result.cursor,
    });
  }

  if (pathname === '/api/search') {
    requireMethod(request, ['GET']);
    const query = (url.searchParams.get('q') ?? '').trim();
    if (!query || query.length > 120) throw new HttpError(400, 'BAD_QUERY');
    const folder = normalizeRel(url.searchParams.get('path') ?? '');
    await enforceLimit(env, { binding: env.RL_LIST, key: `search:${space}:${ip}`, limit: 20, windowMs: 60_000 });
    if (!privateOwner) return json(await publicSearch(env, folder, query));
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

  if (pathname === '/api/folder-shortcuts') {
    requireMethod(request, ['GET', 'POST']);
    const account = await requirePermission(request, env, 'shortcuts:manage');
    const state = driveState(env);
    const canReadPrivate = permissionsForRole(account.role).includes('private:read');
    if (request.method === 'GET') {
      const { favorites, recent } = await state.getFolderShortcuts(account.id);
      return json({
        favorites: favorites.filter(({ space }) => space === 'public' || canReadPrivate),
        recent: recent.filter(({ space }) => space === 'public' || canReadPrivate),
      });
    }
    assertOrigin(request, env);
    const { action, path, space } = await readJson<{ action?: string; path?: string; space?: Space }>(request);
    if (action !== 'favorite' && action !== 'unfavorite' && action !== 'visit' && action !== 'clear-recent') {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    if ((space !== 'public' && space !== 'private') || typeof path !== 'string') throw new HttpError(400, 'BAD_REQUEST');
    if (space === 'private' && !canReadPrivate) throw new HttpError(403, 'FORBIDDEN');
    const folder = normalizeRel(path);
    if (folder) {
      const { mount, rel } = await requireLocatedPath(env, space, folder);
      keyFor(mountKeyPrefix(mount, space === 'private' ? account.username : undefined), rel, true);
    }
    if (!(await state.updateFolderShortcut(account.id, { space, path: folder }, action))) {
      throw new HttpError(409, 'FAVORITE_LIMIT', '最多可收藏 100 个目录');
    }
    return json({ ok: true });
  }

  if (pathname === '/api/size') {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `size:${ip}`, ...LIST_LIMIT });
    const path = normalizeRel(url.searchParams.get('path') ?? '');
    if (space === 'private') {
      const actor = await requirePermission(request, env, 'private:read');
      const owner = await resolvePrivateOwner(env, actor, url);
      if (path) {
        const { mount, rel } = await requireLocatedPath(env, 'private', path);
        return json(await driveState(env).privateStats(owner.id, catalogMountPath(mount.name, rel)));
      }
      const mounts = await driveState(env).listMounts('private');
      const pages = await Promise.all(mounts.map((mount) => driveState(env).privateStats(owner.id, mount.name)));
      return json({
        bytes: pages.reduce((sum, item) => sum + item.bytes, 0),
        files: pages.reduce((sum, item) => sum + item.files, 0),
        folders: pages.reduce((sum, item) => sum + item.folders, 0),
        complete: pages.every((item) => item.complete),
      });
    }
    const mounts = await driveState(env).listMounts('public');
    const fresh = url.searchParams.get('fresh') === '1' && Boolean(await getSession(request, env));
    const query = new URLSearchParams({
      mounts: JSON.stringify(mounts.map(({ id, name, prefixRevision }) => [id, name, prefixRevision])),
      p: path,
    });
    const cacheKey = new Request(`https://midori.internal/size/v4?${query}`);
    const cached = fresh ? null : await caches.default.match(cacheKey);
    if (cached) return cached;
    const stats = path
      ? await (async () => {
          const target = await resolveTarget(env, 'public', path);
          return dirStats({ backend: target.backend, prefix: target.prefix }, target.rel);
        })()
      : await rootStats(env, mounts);
    const response = new Response(JSON.stringify(stats), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=600',
      },
    });
    ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  }

  if (pathname === '/api/readme') {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${ip}`, ...LIST_LIMIT });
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
    return json({ path: key, content });
  }

  if (pathname.startsWith('/file/')) {
    requireMethod(request, ['GET', 'HEAD']);
    await limitFile(request, env, ip);
    const path = normalizeRel(decodePath(pathname.slice('/file/'.length)));
    if (!path) throw new HttpError(404, 'FILE_NOT_FOUND');
    const target = await resolveTarget(env, 'public', path);
    return serveFile(request, { backend: target.backend, prefix: target.prefix }, target.rel);
  }

  if (pathname === '/api/admin/login') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${ip}`, ...LOGIN_LIMIT });
    const body = await readJson<{ username?: string; password?: string }>(request);
    const username = normalizeUsername(String(body.username ?? ''));
    const password = String(body.password ?? '');
    if (username) {
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:u:${username}`, ...USER_LOGIN_LIMIT });
    }
    const account = username ? await driveState(env).getAccountWithSecret(username) : null;
    const passwordOk = await verifyPassword(account?.passwordHash ?? null, password || 'invalid-password');
    if (!account || !passwordOk || account.status !== 'active') {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码不正确');
    }
    await driveState(env).updateLastLogin(account.id);
    const token = await createSession(env, account.id);
    return json(
      {
        ok: true,
        ...accountPayload(account),
        permissions: permissionsForRole(account.role),
      },
      { headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }) } },
    );
  }

  if (pathname === '/api/join') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `join:${ip}`, ...JOIN_LIMIT });
    const body = await readJson<{
      code?: string;
      username?: string;
      password?: string;
      displayName?: string;
    }>(request);
    const code = String(body.code ?? '');
    if (!code || code.length > 200) throw new HttpError(400, 'INVITE_INVALID', '邀请链接无效或已过期。');
    const username = assertUsername(String(body.username ?? ''));
    const passwordHash = await hashPassword(assertPassword(String(body.password ?? '')));
    const displayName = assertDisplayName(body.displayName);
    const result = await driveState(env).redeemInvite(await inviteCodeHash(code), username, passwordHash, displayName);
    if ('error' in result) {
      if (result.error === 'USERNAME_TAKEN') throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被占用。');
      throw new HttpError(400, 'INVITE_INVALID', '邀请链接无效或已过期。');
    }
    await driveState(env).updateLastLogin(result.account.id);
    const token = await createSession(env, result.account.id);
    return json(
      { ok: true, ...accountPayload(result.account), permissions: permissionsForRole(result.account.role) },
      { status: 201, headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }) } },
    );
  }

  if (pathname === '/api/admin/logout') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await revokeSession(request, env);
    return json({ ok: true }, { headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, '', { maxAge: 0 }) } });
  }

  if (pathname === '/api/admin/session') {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `session:${ip}`, ...LIST_LIMIT });
    const session = await getSession(request, env);
    if (!session) return json({ authenticated: false });
    const { account, exp } = session;
    const permissions = permissionsForRole(account.role);
    const credentials = await listCredentials(env, account.id);
    return json({
      authenticated: true,
      ...accountPayload(account),
      permissions,
      expiresAt: exp * 1000,
      passkeys: credentials.map((item) => ({ id: item.id, label: item.label, createdAt: item.createdAt })),
    });
  }

  if (pathname === '/api/admin/password') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const session = await getSession(request, env);
    if (!session) throw new HttpError(401, 'UNAUTHORIZED');
    const body = await readJson<{ currentPassword?: string; newPassword?: string }>(request);
    const secret = await driveState(env).getAccountWithSecret(session.account.username);
    const current = String(body.currentPassword ?? '');
    if (!secret || !(await verifyPassword(secret.passwordHash, current || 'invalid-password'))) {
      throw new HttpError(403, 'WRONG_PASSWORD', '当前密码不正确。');
    }
    const next = assertPassword(String(body.newPassword ?? ''));
    await driveState(env).setAccountPassword(session.account.id, await hashPassword(next), false);
    await driveState(env).revokeAccountSessions(session.account.id, session.id);
    return json({ ok: true });
  }

  if (pathname === '/api/admin/profile') {
    requireMethod(request, ['PUT']);
    assertOrigin(request, env);
    const session = await getSession(request, env);
    if (!session) throw new HttpError(401, 'UNAUTHORIZED');
    const body = await readJson<{ displayName?: string | null }>(request);
    const displayName = assertDisplayName(body.displayName ?? undefined);
    await driveState(env).setAccountDisplayName(session.account.id, displayName);
    return json(accountPayload((await driveState(env).getAccount(session.account.id))!));
  }

  if (pathname === '/api/admin/sessions/revoke-others') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const session = await getSession(request, env);
    if (!session) throw new HttpError(401, 'UNAUTHORIZED');
    await driveState(env).revokeAccountSessions(session.account.id, session.id);
    return json({ ok: true });
  }

  if (pathname === '/api/admin/accounts') {
    requireMethod(request, ['GET']);
    await requirePermission(request, env, 'accounts:manage');
    const state = driveState(env);
    return json({ accounts: await state.listAccounts(), invites: await state.listInvites() });
  }

  if (pathname === '/api/admin/invites') {
    requireMethod(request, ['GET', 'POST']);
    const account = await requirePermission(request, env, 'accounts:manage');
    const state = driveState(env);
    if (request.method === 'GET') return json({ invites: await state.listInvites() });
    assertOrigin(request, env);
    const body = await readJson<{ days?: number }>(request);
    const days = assertInviteDays(body.days);
    const code = newInviteCode();
    const invite = await state.createInvite({
      id: crypto.randomUUID(),
      codeHash: await inviteCodeHash(code),
      createdBy: account.id,
      expiresAt: Date.now() + days * 86_400_000,
    });
    return json({ ...invite, code }, { status: 201 });
  }

  if (pathname.startsWith('/api/admin/invites/')) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    await requirePermission(request, env, 'accounts:manage');
    const id = decodePath(pathname.slice('/api/admin/invites/'.length));
    if (!id) throw new HttpError(400, 'BAD_REQUEST');
    await driveState(env).revokeInvite(id);
    return json({ ok: true });
  }

  if (pathname.startsWith('/api/admin/accounts/')) {
    await requirePermission(request, env, 'accounts:manage');
    const [id, action, ...extra] = pathname.slice('/api/admin/accounts/'.length).split('/');
    if (!id || extra.length) throw new HttpError(404, 'NOT_FOUND');
    const state = driveState(env);
    const target = await state.getAccount(id);
    if (!target) throw new HttpError(404, 'ACCOUNT_NOT_FOUND', '账号不存在。');
    if (action === undefined) {
      requireMethod(request, ['GET']);
      return json({ ...target, usage: await state.accountUsage(id) });
    }
    assertOrigin(request, env);
    requireMethod(request, ['POST']);
    switch (action) {
      case 'disable':
        if (target.role === 'administrator' && target.status === 'active' && (await state.countActiveAdmins(id)) === 0) {
          throw new HttpError(409, 'LAST_ADMIN', '不能禁用最后一个有效管理员。');
        }
        await state.setAccountStatus(id, 'disabled');
        await state.revokeAccountSessions(id);
        return json({ ok: true });
      case 'enable':
        await state.setAccountStatus(id, 'active');
        return json({ ok: true });
      case 'reset-password': {
        const password = temporaryPassword();
        await state.setAccountPassword(id, await hashPassword(password), true);
        await state.revokeAccountSessions(id);
        return json({ ok: true, password });
      }
      case 'role': {
        const body = await readJson<{ role?: unknown }>(request);
        const role = assertRole(body.role);
        if (
          target.role === 'administrator' &&
          role !== 'administrator' &&
          target.status === 'active' &&
          (await state.countActiveAdmins(id)) === 0
        ) {
          throw new HttpError(409, 'LAST_ADMIN', '不能降级最后一个有效管理员。');
        }
        await state.setAccountRole(id, role);
        return json({ ok: true });
      }
      case 'quota': {
        const body = await readJson<{ quotaBytes?: unknown }>(request);
        const quotaBytes = assertQuotaBytes(body.quotaBytes);
        await state.setAccountQuota(id, quotaBytes);
        return json({ quotaBytes });
      }
      case 'clear-passkeys':
        await clearCredentials(env, id);
        return json({ ok: true });
      default:
        throw new HttpError(404, 'NOT_FOUND');
    }
  }

  if (pathname === '/api/admin/storage') {
    requireMethod(request, ['GET']);
    await requirePermission(request, env, 'storage:manage');
    return json(await driveState(env).storageSnapshot());
  }

  if (pathname === '/api/admin/storage/backends') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requirePermission(request, env, 'storage:manage');
    const body = await readJson<BackendBody>(request);
    if (body.kind !== 'r2' && body.kind !== 's3') throw new HttpError(400, 'BAD_BACKEND_CONFIG');
    const { mount } = body;
    if (mount !== undefined && mount?.space !== 'public' && mount?.space !== 'private') {
      throw new HttpError(400, 'BAD_MOUNT_NAME', '挂载必须属于公开区或私有区。');
    }
    const result = await driveState(env).createBackend({
      kind: body.kind,
      name: String(body.name ?? ''),
      config: body.config ?? {},
      credentials: body.credentials ?? null,
      ...(mount && {
        mount: {
          space: mount.space,
          name: String(mount.name ?? ''),
          rootPrefix: String(mount.rootPrefix ?? ''),
          writable: mount.writable,
        },
      }),
    });
    if ('error' in result) throw new HttpError(result.status, result.error, result.message);
    if (result.value) clearStorageRuntimeCache(result.value.id);
    return json(result.value, { status: 201 });
  }

  if (pathname.startsWith('/api/admin/storage/backends/')) {
    assertOrigin(request, env);
    await requirePermission(request, env, 'storage:manage');
    const [id, action, ...extra] = pathname.slice('/api/admin/storage/backends/'.length).split('/');
    if (!id || extra.length) throw new HttpError(404, 'NOT_FOUND');
    if (action === 'test') {
      requireMethod(request, ['POST']);
      const result = await driveState(env).testBackend(id);
      if ('error' in result) {
        if (result.status === 404) throw new HttpError(404, result.error, result.message);
        throw new HttpError(502, 'BACKEND_UNREACHABLE', '无法连接该存储后端，请检查端点、区域与凭证。');
      }
      return json({ ok: true });
    }
    if (action === undefined) {
      requireMethod(request, ['PUT', 'DELETE']);
      if (request.method === 'DELETE') {
        const result = await driveState(env).deleteBackend(id);
        if (result === 'NOT_FOUND') throw new HttpError(404, 'BACKEND_NOT_FOUND', '存储后端不存在。');
        if (result === 'IN_USE') throw new HttpError(409, 'BACKEND_IN_USE', '仍有挂载使用该后端，无法删除。');
        clearStorageRuntimeCache(id);
        return json({ ok: true });
      }
      const body = await readJson<BackendBody>(request);
      const result = await driveState(env).updateBackend(id, {
        ...(body.name === undefined ? {} : { name: String(body.name) }),
        ...(body.config === undefined ? {} : { config: body.config }),
        ...('credentials' in body ? { credentials: body.credentials ?? null } : {}),
      });
      if ('error' in result) throw new HttpError(result.status, result.error, result.message);
      clearStorageRuntimeCache(id);
      return json(result.value);
    }
    throw new HttpError(404, 'NOT_FOUND');
  }

  if (pathname === '/api/admin/storage/mounts') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requirePermission(request, env, 'storage:manage');
    const body = await readJson<{
      space?: string;
      name?: string;
      backendId?: string;
      rootPrefix?: string;
      writable?: boolean;
    }>(request);
    if (body.space !== 'public' && body.space !== 'private') {
      throw new HttpError(400, 'BAD_MOUNT_NAME', '挂载必须属于公开区或私有区。');
    }
    const result = await driveState(env).createMount({
      space: body.space,
      name: String(body.name ?? ''),
      backendId: String(body.backendId ?? ''),
      rootPrefix: String(body.rootPrefix ?? ''),
      writable: body.writable,
    });
    if ('error' in result) throw new HttpError(result.status, result.error, result.message);
    return json(result.value, { status: 201 });
  }

  if (pathname.startsWith('/api/admin/storage/mounts/')) {
    assertOrigin(request, env);
    await requirePermission(request, env, 'storage:manage');
    const [id, action, ...extra] = pathname.slice('/api/admin/storage/mounts/'.length).split('/');
    if (!id || extra.length) throw new HttpError(404, 'NOT_FOUND');
    if (action === 'restore') {
      requireMethod(request, ['POST']);
      const result = await driveState(env).restoreMount(id);
      if (result === 'NOT_FOUND') throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
      return json({ ok: true });
    }
    if (action === 'import') {
      requireMethod(request, ['POST']);
      const body = await readJson<{ accountId?: unknown; cursor?: unknown }>(request);
      if (typeof body.accountId !== 'string' || !body.accountId || body.accountId.length > 128) {
        throw new HttpError(400, 'BAD_REQUEST');
      }
      const cursor = body.cursor ?? null;
      if (cursor !== null && (typeof cursor !== 'string' || !cursor || cursor.length > 16_384)) {
        throw new HttpError(400, 'BAD_CURSOR');
      }
      const result = await driveState(env).importPrivateFiles(id, body.accountId, cursor);
      if ('error' in result) throw new HttpError(result.status, result.error, result.message);
      return json(result.value);
    }
    if (action !== undefined) throw new HttpError(404, 'NOT_FOUND');
    requireMethod(request, ['PUT', 'DELETE']);
    if (request.method === 'DELETE') {
      const result = await driveState(env).unmount(id);
      if ('error' in result) throw new HttpError(result.status, result.error, result.message);
      return json({ ok: true, disabled: result.value === 'DISABLED' });
    }
    const body = await readJson<{
      name?: string;
      rootPrefix?: string;
      writable?: boolean;
      sortOrder?: number;
    }>(request);
    const result = await driveState(env).updateMount(id, body);
    if ('error' in result) throw new HttpError(result.status, result.error, result.message);
    return json(result.value);
  }

  if (pathname === '/api/admin/passkey/register/options') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'passkeys:manage');
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `pk:${ip}`, ...LOGIN_LIMIT });
    const existing = await listCredentials(env, account.id);
    const { options, cookie } = await registrationOptions(request, env, account, existing);
    return json({ options }, { headers: { 'set-cookie': cookie } });
  }

  if (pathname === '/api/admin/passkey/register/verify') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'passkeys:manage');
    const body = await readJson<Parameters<typeof verifyRegistration>[3]>(request);
    const credential = await verifyRegistration(request, env, account, body);
    return json({ ok: true, id: credential.id, label: credential.label }, { headers: { 'set-cookie': clearChallengeCookie() } });
  }

  if (pathname === '/api/admin/passkey/login/options') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${ip}`, ...LOGIN_LIMIT });
    const body = await readJson<{ username?: string }>(request);
    const username = normalizeUsername(String(body.username ?? ''));
    if (username) {
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:u:${username}`, ...USER_LOGIN_LIMIT });
    }
    const account = username ? await driveState(env).getAccountByUsername(username) : null;
    if (!account || account.status !== 'active') throw new HttpError(400, 'NO_PASSKEYS', '该账号没有可用的通行密钥。');
    const { options, cookie } = await authenticationOptions(request, env, account.id);
    return json({ options }, { headers: { 'set-cookie': cookie } });
  }

  if (pathname === '/api/admin/passkey/login/verify') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${ip}`, ...LOGIN_LIMIT });
    const body = await readJson<Parameters<typeof verifyAuthentication>[2]>(request);
    const credential = await verifyAuthentication(request, env, body);
    const account = await driveState(env).getAccount(credential.accountId);
    if (!account || account.status !== 'active') throw new HttpError(401, 'INVALID_CREDENTIALS');
    await driveState(env).updateLastLogin(account.id);
    const token = await createSession(env, account.id);
    const headers = new Headers();
    headers.append('set-cookie', serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }));
    headers.append('set-cookie', clearChallengeCookie());
    return json(
      { ok: true, ...accountPayload(account), permissions: permissionsForRole(account.role), label: credential.label },
      { headers },
    );
  }

  if (pathname.startsWith('/api/admin/passkey/')) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'passkeys:manage');
    const id = decodePath(pathname.slice('/api/admin/passkey/'.length));
    if (!id) throw new HttpError(400, 'BAD_REQUEST');
    if (!(await deleteCredential(env, account.id, id))) {
      throw new HttpError(404, 'PASSKEY_NOT_FOUND', '通行密钥不存在。');
    }
    return json({ ok: true });
  }

  if (pathname === '/api/upload/init') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, `${space}:upload`);
    const owner = space === 'private' ? await resolvePrivateOwner(env, account, url) : account;
    await enforceLimit(env, { binding: env.RL_UPLOAD, key: `up:${ip}`, ...UPLOAD_LIMIT });
    const body = await readJson<{ path?: string; name?: string; size?: number; contentType?: string; overwrite?: boolean }>(request);
    const dir = normalizeRel(body.path ?? '');
    const name = assertObjectName(String(body.name ?? ''));
    const size = Number(body.size ?? 0);
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
      throw new HttpError(400, 'BAD_SIZE', `文件大小必须大于 0，且不能超过 ${(MAX_UPLOAD_BYTES / 1024 ** 3).toFixed(2)} GiB。`);
    }
    const { mount, rel: folder } = await requireWritablePath(env, space, dir);
    const rel = folder ? `${folder}/${name}` : name;
    if (!dir) await requireUnreservedPath(env, mount, rel);
    const prefix = mountKeyPrefix(mount, space === 'private' ? owner.username : undefined);
    const backend = await backendForMount(env, mount);
    const store = { backend, prefix };
    const fullPath = logicalMountPath(mount.name, rel);
    const catalogPath = catalogMountPath(mount.name, rel);
    let key = keyFor(prefix, rel);
    const target = space === 'private' ? await driveState(env).privateUploadTarget(owner.id, catalogPath, key, mount.id, size) : null;
    if (target?.folder) throw new HttpError(409, 'ALREADY_EXISTS', '同名文件夹已存在。');
    if (target?.parentFile) throw new HttpError(409, 'ALREADY_EXISTS', '父路径已有同名文件。');
    const folderProbe = target ? null : await backend.list({ prefix: keyFor(prefix, rel, true), limit: 1 });
    if (folderProbe?.objects.length) throw new HttpError(409, 'ALREADY_EXISTS', '同名文件夹已存在。');
    if (!target && (await hasFileAncestor(store, rel))) {
      throw new HttpError(409, 'ALREADY_EXISTS', '父路径已有同名文件。');
    }
    const publicHead = target ? null : await headFile(store, rel);
    if (!body.overwrite && (target?.file || publicHead)) throw new HttpError(409, 'ALREADY_EXISTS');
    if (target?.exceedsQuota) throw quotaExceeded();
    const expectedVersion = target ? (target.file?.version ?? null) : (publicHead?.revision ?? null);
    if (target?.owner && target.owner !== catalogPath) key = keyFor(prefix, `.versions/${crypto.randomUUID()}`);
    const privateUpload =
      space === 'private'
        ? {
            ownerId: owner.id,
            path: catalogPath,
            expectedVersion,
            writeId: crypto.randomUUID(),
            mountId: mount.id,
            size,
          }
        : undefined;
    const writeId = privateUpload?.writeId ?? crypto.randomUUID();
    const uploadId = await startMultipart(backend, key, rel, String(body.contentType ?? ''), {
      [PRIVATE_UPLOAD_ID]: writeId,
    });
    const token = await signJson(env.SESSION_SECRET, {
      typ: 'upload',
      k: key,
      u: uploadId,
      m: mount.id,
      prefixRevision: mount.prefixRevision,
      space,
      accountId: account.id,
      ...(privateUpload ? { ownerId: owner.id, privateUpload } : { expectedVersion, writeId }),
      exp: Math.floor(Date.now() / 1000) + UPLOAD_TTL_SECONDS,
    } satisfies UploadToken);
    return json({ path: fullPath, uploadId, token, partSize: PART_SIZE });
  }

  if (pathname === '/api/upload/part') {
    requireMethod(request, ['PUT']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, `${space}:upload`);
    const { token, mount } = await requireUploadToken(url, env, space, account.id);
    const partNumber = Number(url.searchParams.get('part'));
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) {
      throw new HttpError(400, 'BAD_PART');
    }
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (!declared || declared > PART_SIZE + 4096) throw new HttpError(413, 'PART_TOO_LARGE');
    if (!request.body) throw new HttpError(400, 'BAD_PART');
    let data = request.body;
    const size = token.privateUpload?.size;
    if (size !== undefined) {
      const expected = Math.min(PART_SIZE, size - (partNumber - 1) * PART_SIZE);
      if (expected <= 0 || declared !== expected) {
        throw new HttpError(400, 'BAD_PART_SIZE', '分片大小与上传时声明的文件大小不符。');
      }
      data = data.pipeThrough(new FixedLengthStream(expected));
    }
    const part = await uploadPart(await backendForMount(env, mount), token.k, token.u, partNumber, data, declared);
    return json(part);
  }

  if (pathname === '/api/upload/complete') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, `${space}:upload`);
    const { token, mount } = await requireUploadToken(url, env, space, account.id);
    const body = await readJson<{ parts?: Array<{ partNumber?: number; etag?: string }> }>(request);
    const parts = body.parts ?? [];
    if (!Array.isArray(parts) || parts.length === 0 || parts.length > MAX_PARTS) {
      throw new HttpError(400, 'BAD_PARTS');
    }
    const normalized = parts.map((part) => {
      const partNumber = Number(part?.partNumber);
      const etag = String(part?.etag ?? '');
      if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS || !etag) {
        throw new HttpError(400, 'BAD_PARTS');
      }
      return { partNumber, etag };
    });
    const backend = await backendForMount(env, mount);
    const privateUpload = space === 'private' ? token.privateUpload : undefined;
    if (privateUpload?.size !== undefined) {
      const count = Math.ceil(privateUpload.size / PART_SIZE);
      const numbers = new Set(normalized.map(({ partNumber }) => partNumber));
      if (normalized.length !== count || numbers.size !== count || normalized.some(({ partNumber }) => partNumber > count)) {
        throw new HttpError(400, 'BAD_PARTS', '提交的分片与上传时声明的文件大小不符。');
      }
    }
    let completed: boolean;
    if (privateUpload) {
      const result = await driveState(env).completePrivateUpload(
        { ...privateUpload, objectKey: token.k },
        token.u,
        normalized,
        mount.prefixRevision,
      );
      if (result === 'QUOTA_EXCEEDED') throw quotaExceeded();
      if (result === 'BAD_UPLOAD_TOKEN') {
        await abortMultipart(backend, token.k, token.u).catch(() => undefined);
        throw new HttpError(401, 'BAD_UPLOAD_TOKEN', '该上传需重新开始。');
      }
      completed = result === 'OK';
    } else {
      completed = await publishQueue(env).completeUpload(
        mount.id,
        token.k,
        token.u,
        normalized,
        mount.prefixRevision,
        token.expectedVersion,
        token.writeId,
      );
    }
    if (!completed) {
      await abortMultipart(backend, token.k, token.u).catch(() => undefined);
      throw new HttpError(409, 'DESTINATION_CHANGED', '目标文件已变更。请重新上传并确认。');
    }
    const ownerAccount = privateUpload ? await driveState(env).getAccount(privateUpload.ownerId) : null;
    if (privateUpload && !ownerAccount) throw new HttpError(404, 'ACCOUNT_NOT_FOUND', '账号不存在。');
    const rel = token.k.slice(mountKeyPrefix(mount, space === 'private' ? ownerAccount!.username : undefined).length);
    return json({ ok: true, path: privateUpload ? logicalCatalogPath(privateUpload.path) : logicalMountPath(mount.name, rel) });
  }

  if (pathname === '/api/upload/abort') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, `${space}:upload`);
    const { token, mount } = await requireUploadToken(url, env, space, account.id, true, true);
    await abortMultipart(await backendForMount(env, mount), token.k, token.u);
    return json({ ok: true });
  }

  if (pathname === '/api/mkdir') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, `${space}:manage`);
    const owner = space === 'private' ? await resolvePrivateOwner(env, account, url) : account;
    const body = await readJson<{ path?: string; name?: string }>(request);
    const dir = normalizeRel(body.path ?? '');
    const name = assertObjectName(String(body.name ?? ''));
    const { mount, rel: folder } = await requireWritablePath(env, space, dir);
    const rel = folder ? `${folder}/${name}` : name;
    if (!dir) await requireUnreservedPath(env, mount, rel);
    const prefix = mountKeyPrefix(mount, space === 'private' ? owner.username : undefined);
    if (space === 'private') {
      keyFor(prefix, rel, true);
      const result = await driveState(env).makePrivateFolder(owner.id, catalogMountPath(mount.name, rel), mount.id, mount.prefixRevision);
      if (result !== 'OK') throw new HttpError(409, result);
    } else {
      await makeFolder({ backend: await backendForMount(env, mount), prefix }, rel);
    }
    return json({ ok: true, path: logicalMountPath(mount.name, rel) });
  }

  if (space === 'private' && pathname === '/api/move') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'private:manage');
    const owner = await resolvePrivateOwner(env, account, url);
    const { files, folder } = await readJson<{ files?: Array<{ path?: string; version?: string; name?: string }>; folder?: string }>(
      request,
    );
    if (!Array.isArray(files) || !files.length || files.length > 100 || typeof folder !== 'string') {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    const dir = normalizeRel(folder);
    const { mount, rel: destinationFolder } = await requireWritablePath(env, 'private', dir);
    const reserved =
      mount.name === ROOT_MOUNT_NAME
        ? new Set((await driveState(env).listMounts('private', true)).map(({ name }) => name))
        : new Set<string>();
    const prefix = mountKeyPrefix(mount, owner.username);
    const moves = files.map((file) => {
      if (
        typeof file?.path !== 'string' ||
        typeof file.version !== 'string' ||
        !file.version ||
        (file.name !== undefined && typeof file.name !== 'string')
      )
        throw new HttpError(400, 'BAD_REQUEST');
      const source = normalizeRel(file.path);
      if (!source) throw new HttpError(400, 'BAD_PATH');
      const sourceRel = mountRelativePath(mount.name, source);
      if (!sourceRel || reserved.has(splitMountPath(source)?.mountName ?? '')) {
        throw new HttpError(400, 'CROSS_MOUNT_MOVE', '暂不支持跨存储位置移动。');
      }
      const name = file.name === undefined ? source.slice(source.lastIndexOf('/') + 1) : assertObjectName(file.name);
      const destination = destinationFolder ? `${destinationFolder}/${name}` : name;
      if (!dir && reserved.has(name)) throw new HttpError(409, 'ALREADY_EXISTS', '该路径已用于其他挂载。');
      keyFor(prefix, destination);
      return {
        source: catalogMountPath(mount.name, sourceRel),
        destination: catalogMountPath(mount.name, destination),
        version: file.version,
      };
    });
    if (
      new Set(moves.map(({ source }) => source)).size !== moves.length ||
      new Set(moves.map(({ destination }) => destination)).size !== moves.length
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    const result = await driveState(env).movePrivateFiles(owner.id, moves, mount.id, mount.prefixRevision);
    if (result !== 'OK') throw new HttpError(result === 'FOLDER_NOT_FOUND' ? 404 : 409, result);
    return json({ ok: true });
  }

  if (pathname === '/api/file') {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    const actor = await requirePermission(request, env, `${space}:manage`);
    const owner = space === 'private' ? await resolvePrivateOwner(env, actor, url) : actor;
    const body = await readJson<{ path?: string; folder?: boolean }>(request);
    const path = normalizeRel(body.path ?? '');
    if (!path) throw new HttpError(400, 'BAD_PATH');
    if (space === 'private') {
      const { mount, rel } = await requireWritablePath(env, 'private', path);
      if (!rel) throw new HttpError(400, 'BAD_REQUEST', '不能删除存储位置本身。');
      const result = await driveState(env).deletePrivate(
        owner.id,
        catalogMountPath(mount.name, rel),
        Boolean(body.folder),
        mount.id,
        mount.prefixRevision,
      );
      if (result !== 'OK') throw new HttpError(result === 'FILE_NOT_FOUND' ? 404 : 409, result);
      return json({ ok: true, path, parent: parentRel(path) });
    }
    const target = await resolveTarget(env, space, path);
    if (!target.rel) throw new HttpError(400, 'BAD_REQUEST', '不能删除存储位置本身。');
    if (!target.mount.writable) throw new HttpError(403, 'MOUNT_READ_ONLY', '该存储位置为只读。');
    if (!body.folder) {
      const deleted = await publishQueue(env).deleteFile(target.mount.id, keyFor(target.prefix, target.rel), target.mount.prefixRevision);
      if (!deleted) throw new HttpError(404, 'FILE_NOT_FOUND');
    } else {
      await deleteEntry({ backend: target.backend, prefix: target.prefix }, target.rel, true);
    }
    return json({ ok: true, path, parent: parentRel(path) });
  }

  if (pathname.startsWith('/api/')) {
    throw new HttpError(404, 'NOT_FOUND');
  }

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return withSecurityHeaders(await handle(request, env, ctx));
    } catch (error) {
      return withSecurityHeaders(errorResponse(error));
    }
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const now = Date.now();
    ctx.waitUntil(Promise.all([env.DRIVE_STATE.getByName('owner').cleanup(now), env.PUBLISH_QUEUE.getByName('public').cleanup(now)]));
  },
} satisfies ExportedHandler<Env>;
