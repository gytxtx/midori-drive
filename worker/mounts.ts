import { HttpError } from './http';
import { accountSegment } from './paths';
import { r2Backend } from './backends';
import { createS3Backend, type S3Credentials } from './backends/s3';
import type { StorageBackend } from './backends/types';
import type { Space } from './r2';
import type { Env } from './types';

export type BackendKind = 'r2' | 's3';

export type BackendConfig = {
  binding?: 'BUCKET' | 'PRIVATE_BUCKET';
  endpoint?: string;
  region?: string;
  bucket?: string;
  addressingMode?: 'path' | 'virtual-host';
  signPayload?: boolean;
};

export type BackendRecord = {
  id: string;
  kind: BackendKind;
  name: string;
  config: BackendConfig;
};

export type MountRecord = {
  id: string;
  space: Space;
  name: string;
  backendId: string;
  rootPrefix: string;
  writable: boolean;
  enabled: boolean;
  sortOrder: number;
};

/** A mount plus the backend fields needed to build an adapter. */
export type ResolvedMount = MountRecord & { kind: BackendKind; config: BackendConfig };

export const DEFAULT_PUBLIC_MOUNT_ID = 'mount-r2-public';
export const DEFAULT_PRIVATE_MOUNT_ID = 'mount-r2-private';
export const DEFAULT_MOUNT_NAME = 'r2';

export function ensurePrefix(value: string): string {
  if (!value || value.endsWith('/')) return value;
  return `${value}/`;
}

/** Splits a logical path into its mount name and the path inside that mount. */
export function splitMountPath(path: string): { mountName: string; rel: string } | null {
  if (!path) return null;
  const slash = path.indexOf('/');
  if (slash === -1) return { mountName: path, rel: '' };
  return { mountName: path.slice(0, slash), rel: path.slice(slash + 1) };
}

/** Path inside the mount; throws when the path has no mount segment. */
export function relInMount(path: string): { mountName: string; rel: string } {
  const split = splitMountPath(path);
  if (!split) throw new HttpError(400, 'MOUNT_REQUIRED', '请先进入一个存储位置。');
  return split;
}

export function mountKeyPrefix(mount: MountRecord, username?: string): string {
  const root = ensurePrefix(mount.rootPrefix);
  if (mount.space !== 'private') return root;
  if (!username) throw new HttpError(500, 'MOUNT_ACCOUNT_REQUIRED');
  return `${root}${accountSegment(username)}/`;
}

export function backendFor(env: Env, backend: BackendRecord, credentials?: S3Credentials): StorageBackend {
  if (backend.kind === 'r2') {
    const binding = backend.config.binding;
    if (binding !== 'BUCKET' && binding !== 'PRIVATE_BUCKET') {
      throw new HttpError(503, 'BACKEND_UNAVAILABLE', '存储后端配置不完整。');
    }
    return r2Backend(env[binding]);
  }
  if (backend.kind === 's3') {
    const { endpoint, region, bucket, addressingMode, signPayload } = backend.config;
    if (!credentials || !endpoint || !region || !bucket || !addressingMode) {
      throw new HttpError(503, 'BACKEND_UNAVAILABLE', '存储后端缺少配置或凭证。');
    }
    return createS3Backend(
      { endpoint, region, bucket, addressingMode, ...(signPayload === undefined ? {} : { signPayload }) },
      credentials,
    );
  }
  throw new HttpError(503, 'BACKEND_UNAVAILABLE', '该存储后端尚未启用。');
}
