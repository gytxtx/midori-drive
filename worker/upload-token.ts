import { ADMIN_ACCOUNT_ID } from './accounts';
import { verifyJson } from './crypto';
import { driveState } from './drive-state';
import { HttpError } from './http';
import type { ResolvedMount } from './mounts';
import type { PrivateUpload } from './private-catalog';
import type { Space } from './r2';
import type { Env } from './types';

export type UploadToken = {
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

export async function requireUploadToken(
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
