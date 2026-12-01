import { apiRoutes, type CreateShareInput, type SharedDirectoryPage, type ShareLanding } from '../shared/api';
import type { Account } from './accounts';
import type { StorageBackend } from './backends/types';
import { bytesToHex, hexToBytes, hmac, sha256, signJson, timingSafeEqual, verifyJson } from './crypto';
import { readBrowseCursor, writeBrowseCursor } from './cursors';
import { privateDownloadUrl } from './direct-download';
import { driveState, type ShareRecord } from './drive-state';
import { getCookie, HttpError, serializeCookie } from './http';
import { encoder } from './limits';
import { catalogMountPath, logicalCatalogPath } from './mounts';
import { baseName, normalizeRel } from './paths';
import type { PrivateCursor } from './private-catalog';
import { serveObject, toFileEntry } from './r2';
import { clientIp } from './ratelimit';
import { backendForMount } from './storage-runtime';
import type { Env } from './types';

/** Cache API origin used for bookkeeping entries; never fetched directly. */
const CACHE_ORIGIN = 'https://midori.internal';

/** One view per share per address in this window (F-18). */
const SHARE_VIEW_WINDOW_SECONDS = 10 * 60;

/** Version checks in `listShares` may be reused for this long (F-21). */
const SHARE_HEAD_TTL_SECONDS = 60;

async function backendByMountId(env: Env, mountId: string): Promise<StorageBackend> {
  const mount = await driveState(env).mountById(mountId);
  if (!mount) throw new HttpError(503, 'MOUNT_UNAVAILABLE', '存储位置不可用。');
  return backendForMount(env, mount);
}

function inactiveStatus(share: ShareRecord) {
  if (share.revoked) return 'revoked';
  if (share.expiresAt <= Date.now()) return 'expired';
  return null;
}

function cacheAvailable(): boolean {
  return typeof caches !== 'undefined' && typeof caches.default?.match === 'function';
}

/**
 * F-18: `views` is the only signal a sharer has, so an anonymous script must
 * not be able to inflate it. Count at most one view per address and share in
 * SHARE_VIEW_WINDOW_SECONDS with a Cache API marker. The address is HMACed so
 * raw addresses never enter the cache. Any Cache API failure falls back to the
 * previous unconditional counting: the counter is cosmetic and must never
 * block or fail a share request.
 */
async function countShareView(env: Env, request: Request, id: string): Promise<boolean> {
  if (!cacheAvailable()) return true;
  try {
    const digest = bytesToHex(await hmac(env.SESSION_SECRET, `share-view:${id}:${clientIp(request)}`));
    const key = new Request(`${CACHE_ORIGIN}/share-view/v1/${id}/${digest}`);
    if (await caches.default.match(key)) return false;
    await caches.default.put(key, new Response('1', { headers: { 'cache-control': `public, max-age=${SHARE_VIEW_WINDOW_SECONDS}` } }));
    return true;
  } catch {
    return true;
  }
}

/**
 * F-21: `listShares` verifies each page entry with a backend HEAD, so a full
 * page costs 20 provider requests. Cache the version verdict for a short TTL.
 * The key contains the backend, object key and expected version, so a verdict
 * is never reused for a different version; the only trade-off is bounded
 * staleness (a change inside the TTL may still report the previous status).
 * Provider errors are not cached and propagate exactly as before.
 */
async function headMatchesVersion(backendId: string, backend: StorageBackend, objectKey: string, version: string): Promise<boolean> {
  let key: Request | null = null;
  if (cacheAvailable()) {
    try {
      const subject = bytesToHex(await sha256(encoder.encode(`${objectKey}\u0000${version}`)));
      key = new Request(`${CACHE_ORIGIN}/share-head/v1/${encodeURIComponent(backendId)}/${subject}`);
      const hit = await caches.default.match(key);
      if (hit) return ((await hit.json()) as { current?: boolean }).current === true;
    } catch {
      key = null;
    }
  }
  const file = await backend.head(objectKey);
  const current = file?.revision === version;
  if (key) {
    try {
      await caches.default.put(
        key,
        new Response(JSON.stringify({ current }), {
          headers: { 'cache-control': `public, max-age=${SHARE_HEAD_TTL_SECONDS}` },
        }),
      );
    } catch {
      // Best effort: the verdict computed above is already correct.
    }
  }
  return current;
}

export async function createShare(env: Env, owner: Account, input: CreateShareInput) {
  const { path, days, password } = input;
  const state = driveState(env);
  const id = crypto.randomUUID();
  const proof = password ? bytesToHex(await passwordProof(env, id, password)) : null;
  if (input.kind === 'directory') {
    const share = await state.createDirectoryShare(owner.id, path, days, id, proof);
    if (!share) throw new HttpError(409, 'SOURCE_CHANGED');
    return shareView({ ...share, ownerUsername: owner.username }, 'active');
  }
  const { version } = input;
  const target = await state.locatePath('private', path);
  if (!target?.rel) throw new HttpError(409, 'SOURCE_CHANGED');
  const { mount, rel } = target;
  const catalogPath = catalogMountPath(mount.name, rel);
  const reference = await state.privateFile(owner.id, catalogPath);
  if (!reference || reference.mountId !== mount.id || reference.version !== version) throw new HttpError(409, 'SOURCE_CHANGED');
  const file = await (await backendForMount(env, mount)).head(reference.objectKey);
  if (file?.revision !== version) throw new HttpError(409, 'SOURCE_CHANGED');
  const share = await state.createShare(owner.id, catalogPath, version, days, owner.id, reference.objectKey, reference.mountId, id, proof);
  if (!share) throw new HttpError(409, 'SOURCE_CHANGED');
  return shareView({ ...share, ownerUsername: owner.username }, 'active');
}

function shareView(share: ShareRecord, status: 'active' | 'revoked' | 'expired' | 'invalid') {
  const { id, path, createdAt, createdBy, expiresAt, views, passwordProof, ownerUsername } = share;
  return {
    id,
    ...(share.directoryId && { kind: 'directory' as const }),
    path: logicalCatalogPath(share.directoryPath ?? path),
    createdAt,
    createdBy,
    owner: ownerUsername ?? createdBy,
    expiresAt,
    status,
    views,
    passwordProtected: Boolean(passwordProof),
  };
}

export async function listShares(env: Env, before: number | null, viewer: Account) {
  const state = driveState(env);
  const { shares, cursor } = await state.listShares(before, viewer.role === 'administrator' ? undefined : viewer.id);
  const views = [];
  const backends = new Map<string, StorageBackend>();
  // Leave room for other Worker connections while checking the current versions.
  for (let offset = 0; offset < shares.length; offset += 4) {
    views.push(
      ...(await Promise.all(
        shares.slice(offset, offset + 4).map(async (share) => {
          const inactive = inactiveStatus(share);
          if (inactive) return shareView(share, inactive);
          if (share.ownerStatus === 'disabled') return shareView(share, 'invalid');
          if (share.directoryId) return shareView(share, share.directoryPath ? 'active' : 'invalid');
          const reference = share.objectKey ? await state.privateFile(share.ownerId, share.path) : null;
          if (!reference || reference.objectKey !== share.objectKey || reference.version !== share.version) {
            return shareView(share, 'invalid');
          }
          const mount = await state.mountById(share.mountId);
          if (!mount?.enabled) return shareView(share, 'invalid');
          const backend = backends.get(share.mountId) ?? (await backendByMountId(env, share.mountId));
          backends.set(share.mountId, backend);
          const current = await headMatchesVersion(mount.backendId, backend, reference.objectKey, share.version);
          return shareView(share, current ? 'active' : 'invalid');
        }),
      )),
    );
  }
  return { shares: views, cursor };
}

export function isRecordId(id: string): boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
}

const unavailable = () => new HttpError(404, 'LINK_UNAVAILABLE', '链接不可用');
const accessCookie = (id: string) => `md_share_${id}`;
const ACCESS_SECONDS = 60 * 60;
type ShareAccess = { typ: 'share-access'; id: string; exp: number };

function passwordProof(env: Env, id: string, password: string) {
  return hmac(env.SESSION_SECRET, JSON.stringify(['share-password', id, password]));
}

async function activeShare(env: Env, id: string) {
  if (!isRecordId(id)) throw unavailable();
  const share = await driveState(env).getShare(id);
  if (!share || inactiveStatus(share)) throw unavailable();
  return share;
}

export async function unlockShare(env: Env, id: string, password: string) {
  const share = await activeShare(env, id);
  if (!share.passwordProof) throw unavailable();
  const candidate = await passwordProof(env, id, password);
  if (!timingSafeEqual(candidate, hexToBytes(share.passwordProof))) {
    throw new HttpError(403, 'WRONG_SHARE_PASSWORD', '分享密码不正确');
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(Math.floor(share.expiresAt / 1000), now + ACCESS_SECONDS);
  const token = await signJson(env.SESSION_SECRET, { typ: 'share-access', id, exp } satisfies ShareAccess);
  return serializeCookie(accessCookie(id), token, { path: apiRoutes.share(id), maxAge: exp - now });
}

async function readableShare(env: Env, id: string, request: Request) {
  const share = await activeShare(env, id);
  if (share.passwordProof) {
    const cookie = getCookie(request, accessCookie(id));
    const access = cookie && /^[\w-]+\.[\w-]{43}$/.test(cookie) ? await verifyJson<ShareAccess>(env.SESSION_SECRET, cookie) : null;
    if (access?.typ !== 'share-access' || access.id !== id || access.exp * 1000 <= Date.now()) {
      throw new HttpError(401, 'SHARE_PASSWORD_REQUIRED', '此分享需要密码');
    }
    return { share, accessExpiresAt: Math.min(access.exp * 1000, share.expiresAt) };
  }
  return { share, accessExpiresAt: share.expiresAt };
}

export async function openShare(env: Env, id: string, request: Request): Promise<ShareLanding> {
  const { share } = await readableShare(env, id, request);
  const landing = share.directoryPath ? { directory: { name: baseName(share.directoryPath) } } : await fileShareLanding(env, share);
  if (await countShareView(env, request, id)) await driveState(env).recordShareView(id);
  return landing;
}

async function fileShareLanding(env: Env, share: ShareRecord): Promise<ShareLanding> {
  const mount = await driveState(env).mountById(share.mountId);
  if (!mount?.enabled || !share.objectKey) throw unavailable();
  const file = await (await backendForMount(env, mount)).head(share.objectKey);
  if (!file || file.revision !== share.version) throw unavailable();
  const { name, size, contentType } = toFileEntry(share.path, file);
  return { file: { name, size, contentType } };
}

export async function listDirectoryShare(env: Env, id: string, request: Request, params: URLSearchParams): Promise<SharedDirectoryPage> {
  const { share } = await readableShare(env, id, request);
  if (!share.directoryId) throw unavailable();
  const relative = normalizeRel(params.get('path') ?? '');
  const scope = JSON.stringify(['directory-share', id, relative]);
  const after = await readBrowseCursor<PrivateCursor>(env, scope, params.get('cursor'));
  const result = await driveState(env).listSharedDirectory(id, relative, after);
  if (!result) throw unavailable();
  return {
    entries: result.entries.map((entry) => (entry.type === 'folder' ? entry : { type: entry.type, name: entry.name, size: entry.size })),
    cursor: await writeBrowseCursor(env, scope, result.cursor),
  };
}

export async function downloadShare(env: Env, id: string, request: Request, relativePath: string | null) {
  const { share, accessExpiresAt } = await readableShare(env, id, request);
  const state = driveState(env);
  const path = share.directoryId ? normalizeRel(relativePath ?? '') : share.path;
  const file = share.directoryId ? (path ? await state.sharedDirectoryFile(id, path) : null) : share;
  if (!file?.objectKey) throw unavailable();
  const mount = await state.mountById(share.mountId);
  if (!mount?.enabled || ('prefixRevision' in file && mount.prefixRevision !== file.prefixRevision)) throw unavailable();
  try {
    const backend = await backendForMount(env, mount);
    return await serveObject(
      request,
      backend,
      file.objectKey,
      path,
      'private',
      file.version,
      privateDownloadUrl(env, mount, backend, accessExpiresAt),
    );
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) throw unavailable();
    throw error;
  }
}
