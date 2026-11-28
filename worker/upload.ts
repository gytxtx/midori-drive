import { type Account, quotaExceeded } from './accounts';
import { signJson } from './crypto';
import { driveState } from './drive-state';
import { HttpError, json } from './http';
import { MAX_UPLOAD_BYTES, PART_SIZE, UPLOAD_LIMIT, UPLOAD_TTL_SECONDS } from './limits';
import { catalogMountPath, logicalMountPath, mountKeyPrefix } from './mounts';
import { assertObjectName, keyFor, normalizeRel } from './paths';
import { PRIVATE_UPLOAD_ID } from './private-catalog';
import { hasFileAncestor, headFile, startMultipart } from './r2';
import { enforceLimit } from './ratelimit';
import { readJson } from './request';
import type { RouteContext } from './routes/context';
import { backendForMount } from './storage-runtime';
import { requireUnreservedPath, requireWritablePath, resolvePrivateOwner } from './targets';
import type { UploadToken } from './upload-token';

/** Starts a multipart upload and returns the destination, token and part size. */
export async function initUpload(c: RouteContext, account: Account): Promise<Response> {
  const { request, env, url, space } = c;
  const owner = space === 'private' ? await resolvePrivateOwner(env, account, url) : account;
  await enforceLimit(env, { binding: env.RL_UPLOAD, key: `up:${c.ip}`, ...UPLOAD_LIMIT });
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
