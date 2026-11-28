import type { Account } from './accounts';
import type { StorageBackend } from './backends/types';
import { driveState } from './drive-state';
import { HttpError } from './http';
import { mountKeyPrefix, type ResolvedMount, ROOT_MOUNT_NAME } from './mounts';
import type { Space } from './r2';
import { backendForMount } from './storage-runtime';
import type { Env } from './types';

export async function resolveTarget(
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

export async function requireLocatedPath(env: Env, space: Space, path: string) {
  const target = await driveState(env).locatePath(space, path);
  if (target) return target;
  if (!path) throw new HttpError(400, 'MOUNT_REQUIRED', '请先进入一个存储位置。');
  throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
}

export async function requireWritablePath(env: Env, space: Space, path: string) {
  const target = await requireLocatedPath(env, space, path);
  if (!target.mount.writable) throw new HttpError(403, 'MOUNT_READ_ONLY', '该存储位置为只读。');
  return target;
}

export async function requireUnreservedPath(env: Env, mount: ResolvedMount, rel: string) {
  if (mount.name === ROOT_MOUNT_NAME && (await driveState(env).isNamedMount(mount.space, rel))) {
    throw new HttpError(409, 'ALREADY_EXISTS', '该路径已用于其他挂载。');
  }
}

/**
 * Private paths belong to one account. Administrators may pass `?account=<id>`
 * to operate on another account's tree; members can only ever use their own.
 */
export async function resolvePrivateOwner(env: Env, actor: Account, url: URL): Promise<Account> {
  const requested = url.searchParams.get('account');
  if (!requested || requested === actor.id) return actor;
  if (actor.role !== 'administrator') throw new HttpError(403, 'FORBIDDEN', '不能访问其他账号的空间。');
  const target = await driveState(env).getAccount(requested);
  if (!target) throw new HttpError(404, 'ACCOUNT_NOT_FOUND', '账号不存在。');
  return target;
}
