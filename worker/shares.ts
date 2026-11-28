import type { Account } from './accounts';
import type { StorageBackend } from './backends/types';
import { bytesToHex, hexToBytes, hmac, signJson, timingSafeEqual, verifyJson } from './crypto';
import { driveState, type ShareRecord } from './drive-state';
import { getCookie, HttpError, serializeCookie } from './http';
import { catalogMountPath, logicalCatalogPath } from './mounts';
import { type FileEntry, serveObject, toFileEntry } from './r2';
import { backendForMount } from './storage-runtime';
import type { Env } from './types';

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

export async function createShare(
  env: Env,
  ownerId: string,
  path: string,
  version: string,
  days: number,
  createdBy: string,
  ownerUsername: string,
  password?: string,
) {
  const state = driveState(env);
  const target = await state.locatePath('private', path);
  if (!target?.rel) throw new HttpError(409, 'SOURCE_CHANGED');
  const { mount, rel } = target;
  const catalogPath = catalogMountPath(mount.name, rel);
  const reference = await state.privateFile(ownerId, catalogPath);
  if (!reference || reference.mountId !== mount.id || reference.version !== version) throw new HttpError(409, 'SOURCE_CHANGED');
  const file = await (await backendForMount(env, mount)).head(reference.objectKey);
  if (file?.revision !== version) throw new HttpError(409, 'SOURCE_CHANGED');
  const id = crypto.randomUUID();
  const proof = password ? bytesToHex(await passwordProof(env, id, password)) : null;
  const share = await state.createShare(ownerId, catalogPath, version, days, createdBy, reference.objectKey, reference.mountId, id, proof);
  if (!share) throw new HttpError(409, 'SOURCE_CHANGED');
  return shareView({ ...share, ownerUsername }, 'active');
}

function shareView(share: ShareRecord, status: 'active' | 'revoked' | 'expired' | 'invalid') {
  const { id, path, createdAt, createdBy, expiresAt, views, passwordProof, ownerUsername } = share;
  return {
    id,
    path: logicalCatalogPath(path),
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
          const reference = share.objectKey ? await state.privateFile(share.ownerId, share.path) : null;
          if (!reference || reference.objectKey !== share.objectKey || reference.version !== share.version) {
            return shareView(share, 'invalid');
          }
          const mount = await state.mountById(share.mountId);
          if (!mount?.enabled) return shareView(share, 'invalid');
          const backend = backends.get(share.mountId) ?? (await backendByMountId(env, share.mountId));
          backends.set(share.mountId, backend);
          const file = await backend.head(reference.objectKey);
          return shareView(share, file?.revision === share.version ? 'active' : 'invalid');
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
  if (!share?.objectKey || inactiveStatus(share)) throw unavailable();
  return { share, objectKey: share.objectKey };
}

export async function unlockShare(env: Env, id: string, password: string) {
  const { share } = await activeShare(env, id);
  if (!share.passwordProof) throw unavailable();
  const candidate = await passwordProof(env, id, password);
  if (!timingSafeEqual(candidate, hexToBytes(share.passwordProof))) {
    throw new HttpError(403, 'WRONG_SHARE_PASSWORD', '分享密码不正确');
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = Math.min(Math.floor(share.expiresAt / 1000), now + ACCESS_SECONDS);
  const token = await signJson(env.SESSION_SECRET, { typ: 'share-access', id, exp } satisfies ShareAccess);
  return serializeCookie(accessCookie(id), token, { path: `/api/share/${id}`, maxAge: exp - now });
}

export function openShare(env: Env, id: string, request: Request): Promise<Pick<FileEntry, 'name' | 'size' | 'contentType'>>;
export function openShare(env: Env, id: string, request: Request, file: true): Promise<Response>;
export async function openShare(env: Env, id: string, request: Request, fileRequest = false) {
  const { share, objectKey } = await activeShare(env, id);
  if (share.passwordProof) {
    const cookie = getCookie(request, accessCookie(id));
    const access = cookie && /^[\w-]+\.[\w-]{43}$/.test(cookie) ? await verifyJson<ShareAccess>(env.SESSION_SECRET, cookie) : null;
    if (access?.typ !== 'share-access' || access.id !== id || access.exp * 1000 <= Date.now()) {
      throw new HttpError(401, 'SHARE_PASSWORD_REQUIRED', '此分享需要密码');
    }
  }
  if (fileRequest) {
    try {
      const mount = await driveState(env).mountById(share.mountId);
      if (!mount?.enabled) throw unavailable();
      return await serveObject(request, await backendForMount(env, mount), objectKey, share.path, 'private', share.version);
    } catch (error) {
      if (error instanceof HttpError && error.status === 404) throw unavailable();
      throw error;
    }
  }
  const mount = await driveState(env).mountById(share.mountId);
  if (!mount?.enabled) throw unavailable();
  const backend = await backendForMount(env, mount);
  const file = await backend.head(objectKey);
  if (!file || file.revision !== share.version) throw unavailable();
  const { name, size, contentType } = toFileEntry(share.path, file);
  await driveState(env).recordShareView(id);
  return { name, size, contentType };
}
