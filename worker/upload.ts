import type { UploadSession as UploadSessionView } from '../shared/api';
import { type Account, quotaExceeded } from './accounts';
import { DIRECT_DOWNLOAD_CACHE_CONTROL, MEBIBYTE, PRIVATE_VERSIONS_PREFIX } from './direct-download';
import { driveState } from './drive-state';
import { HttpError, json, notADirectory } from './http';
import { MAX_UPLOAD_BYTES, PART_SIZE, UPLOAD_LIMIT, UPLOAD_TTL_SECONDS } from './limits';
import { catalogMountPath, logicalMountPath, mountKeyPrefix } from './mounts';
import { assertObjectName, keyFor, normalizeRel } from './paths';
import { PRIVATE_UPLOAD_ID } from './private-catalog';
import { abortMultipart, contentDisposition, hasFileAncestor, headFile, startMultipart } from './r2';
import { enforceLimit } from './ratelimit';
import { readJson } from './request';
import type { RouteContext } from './routes/context';
import { backendForMount } from './storage-runtime';
import { requireUnreservedPath, requireWritablePath, resolvePrivateOwner } from './targets';
import type { Env } from './types';
import type { UploadSession } from './upload-sessions';
import type { UploadToken } from './upload-token';

export async function uploadSessionView(env: Env, session: UploadSession): Promise<UploadSessionView> {
  const progress = await driveState(env).uploadProgress(session.id);
  if (!progress) throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
  return {
    path: session.path,
    token: session.id,
    partSize: PART_SIZE,
    ...progress,
  };
}

/** Starts a multipart upload or resumes one for the reselected file. */
export async function initUpload(c: RouteContext, account: Account): Promise<Response> {
  const { request, env, url, space } = c;
  const owner = space === 'private' ? await resolvePrivateOwner(env, account, url) : account;
  await enforceLimit(env, { binding: env.RL_UPLOAD, key: `up:${c.ip}`, ...UPLOAD_LIMIT });
  const body = await readJson<{
    path?: string;
    name?: string;
    size?: number;
    contentType?: string;
    overwrite?: boolean;
    lastModified?: number;
  }>(request);
  const dir = normalizeRel(body.path ?? '');
  const name = assertObjectName(String(body.name ?? ''));
  const size = Number(body.size ?? 0);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_UPLOAD_BYTES) {
    throw new HttpError(400, 'BAD_SIZE', `文件大小必须大于 0，且不能超过 ${(MAX_UPLOAD_BYTES / 1024 ** 3).toFixed(2)} GiB。`);
  }
  if (body.lastModified !== undefined && (!Number.isSafeInteger(body.lastModified) || body.lastModified < 0)) {
    throw new HttpError(400, 'BAD_REQUEST');
  }
  const { mount, rel: folder } = await requireWritablePath(env, space, dir);
  const rel = folder ? `${folder}/${name}` : name;
  if (!dir) await requireUnreservedPath(env, mount, rel);
  const fullPath = logicalMountPath(mount.name, rel);
  const catalogPath = catalogMountPath(mount.name, rel);
  const state = driveState(env);
  const prefix = mountKeyPrefix(mount, space === 'private' ? owner.username : undefined);
  let key = keyFor(prefix, rel);
  const target = space === 'private' ? await state.privateUploadTarget(owner.id, catalogPath, key, mount.id, size) : null;
  const directoryRevision = target?.directoryRevision ?? 0;
  const resumeKey =
    body.lastModified === undefined
      ? null
      : JSON.stringify([
          account.id,
          owner.id,
          mount.id,
          mount.prefixRevision,
          fullPath,
          size,
          body.lastModified,
          ...(directoryRevision ? [directoryRevision] : []),
        ]);
  const resumed = resumeKey && (await state.findUploadSession(resumeKey));
  if (resumed) return json(await uploadSessionView(env, resumed));

  const backend = await backendForMount(env, mount);
  const store = { backend, prefix };
  if (target ? target.parentFile : await hasFileAncestor(store, rel)) throw notADirectory();
  if (target?.folder) throw new HttpError(409, 'ALREADY_EXISTS', '同名文件夹已存在。');
  const folderProbe = target ? null : await backend.list({ prefix: keyFor(prefix, rel, true), limit: 1 });
  if (folderProbe?.objects.length) throw new HttpError(409, 'ALREADY_EXISTS', '同名文件夹已存在。');
  const publicHead = target ? null : await headFile(store, rel);
  if (!body.overwrite && (target?.file || publicHead)) throw new HttpError(409, 'ALREADY_EXISTS');
  if (target?.exceedsQuota) throw quotaExceeded();
  const expectedVersion = target ? (target.file?.version ?? null) : (publicHead?.revision ?? null);
  const privateUpload =
    space === 'private'
      ? {
          ownerId: owner.id,
          path: catalogPath,
          expectedVersion,
          writeId: crypto.randomUUID(),
          mountId: mount.id,
          directoryRevision,
          size,
        }
      : undefined;
  const writeId = privateUpload?.writeId ?? crypto.randomUUID();
  const settings = privateUpload ? await state.getDownloadSettings() : null;
  const direct = settings && (settings.privateDirect || settings.shareDirect) && size >= settings.minimumMiB * MEBIBYTE;
  // Physical version keys are never reused, including when a user chooses the same logical path.
  if (
    direct ||
    (privateUpload && rel.startsWith(PRIVATE_VERSIONS_PREFIX)) ||
    target?.inTrash ||
    (target?.owner && target.owner !== catalogPath)
  ) {
    key = keyFor(prefix, `${PRIVATE_VERSIONS_PREFIX}${writeId}`);
  }
  const uploadId = await startMultipart(backend, key, rel, String(body.contentType ?? ''), {
    customMetadata: { [PRIVATE_UPLOAD_ID]: writeId },
    ...(direct && { contentDisposition: contentDisposition(name, false), cacheControl: DIRECT_DOWNLOAD_CACHE_CONTROL }),
  });
  const targetToken: UploadToken = {
    typ: 'upload',
    k: key,
    u: uploadId,
    m: mount.id,
    prefixRevision: mount.prefixRevision,
    space,
    accountId: account.id,
    ...(privateUpload ? { ownerId: owner.id, privateUpload } : { expectedVersion, writeId }),
    exp: Math.floor(Date.now() / 1000) + UPLOAD_TTL_SECONDS,
  };
  const id = crypto.randomUUID();
  let session: UploadSession | null;
  try {
    session = await state.createUploadSession(
      { id, backendId: mount.backendId, path: fullPath, size, resumeKey, target: targetToken },
      mount.name,
    );
  } catch (error) {
    // The RPC may have lost its response after SQLite committed the record.
    const committed = await state.getUploadSession(id).catch(() => undefined);
    if (!committed) {
      if (committed === null) await abortMultipart(backend, key, uploadId).catch(() => undefined);
      throw error;
    }
    session = (resumeKey && (await state.findUploadSession(resumeKey))) || committed;
  }
  if (!session) {
    await abortMultipart(backend, key, uploadId).catch(() => undefined);
    throw new HttpError(409, 'DESTINATION_CHANGED', '存储位置已变更，请重新上传。');
  }
  if (session.id !== id) await state.abortUploadSession(id, space, account.id).catch(() => undefined);
  return json(await uploadSessionView(env, session));
}
