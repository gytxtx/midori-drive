import { driveState } from './drive-state';
import { backendFor, type ResolvedMount } from './mounts';
import type { S3Credentials } from './backends/s3';
import type { StorageBackend } from './backends/types';
import { HttpError } from './http';
import type { Env } from './types';

type CachedBackend = { config: string; backend: StorageBackend; expires: number };
const BACKEND_TTL_MS = 60_000;
const backends = new Map<string, CachedBackend>();

/** Clears cached S3 adapters after a backend or credential change. */
export function clearStorageRuntimeCache(backendId?: string): void {
  if (backendId) backends.delete(backendId);
  else backends.clear();
}

export async function backendForMount(env: Env, mount: ResolvedMount): Promise<StorageBackend> {
  const record = { id: mount.backendId, kind: mount.kind, name: mount.name, config: mount.config };
  if (mount.kind !== 's3') return backendFor(env, record);
  const config = JSON.stringify(mount.config);
  const cached = backends.get(mount.backendId);
  if (cached && cached.config === config && cached.expires > Date.now()) return cached.backend;
  const credentials = await driveState(env).backendCredentials(mount.backendId);
  if (!credentials) throw new HttpError(503, 'BACKEND_UNAVAILABLE', '存储后端缺少凭证。');
  const backend = backendFor(env, record, credentials);
  backends.set(mount.backendId, { config, backend, expires: Date.now() + BACKEND_TTL_MS });
  return backend;
}

export type { S3Credentials };
