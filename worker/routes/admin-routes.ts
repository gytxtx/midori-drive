import {
  type AccountStatus,
  type AccountSummary,
  apiRoutes,
  type BackendConfig,
  type BackendKind,
  DOWNLOAD_SETTINGS_LIMITS,
  type DownloadSettings,
  type Space,
  type StorageSnapshot,
} from '../../shared/api';
import { bytesToB64u } from '../../shared/base64url';
import { assertQuotaBytes } from '../accounts';
import { assertOrigin, hashPassword, requirePermission } from '../auth';
import type { S3Credentials } from '../backends/s3';
import { randomBytes } from '../crypto';
import { driveState } from '../drive-state';
import { HttpError, json } from '../http';
import { decodePath } from '../paths';
import { readJson, requireMethod } from '../request';
import { clearStorageRuntimeCache } from '../storage-runtime';
import { clearCredentials } from '../webauthn';
import type { RouteContext } from './context';
import { inviteCodeHash } from './shared';

type BackendBody = {
  kind?: BackendKind;
  name?: string;
  config?: BackendConfig;
  credentials?: S3Credentials | null;
  mount?: { space: Space; name?: string; rootPrefix?: string; writable?: boolean };
};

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

function assertStatus(value: unknown): AccountStatus {
  if (value !== 'active' && value !== 'disabled') throw new HttpError(400, 'BAD_STATUS');
  return value;
}

function assertInviteDays(value: unknown): number {
  const days = value === undefined ? 7 : Number(value);
  if (days !== 7) throw new HttpError(400, 'BAD_INVITE_DAYS', '邀请链接固定 7 天有效。');
  return days;
}

function downloadSettings(input: Partial<DownloadSettings> | null): DownloadSettings {
  const { privateDirect, shareDirect, minimumMiB, expirySeconds } = input ?? {};
  const limits = DOWNLOAD_SETTINGS_LIMITS;
  if (
    typeof privateDirect !== 'boolean' ||
    typeof shareDirect !== 'boolean' ||
    typeof minimumMiB !== 'number' ||
    !Number.isInteger(minimumMiB) ||
    minimumMiB < limits.minimumMiB.min ||
    minimumMiB > limits.minimumMiB.max ||
    typeof expirySeconds !== 'number' ||
    !Number.isInteger(expirySeconds) ||
    expirySeconds < limits.expirySeconds.min ||
    expirySeconds > limits.expirySeconds.max
  ) {
    throw new HttpError(400, 'BAD_DOWNLOAD_SETTINGS', '请输入有效的直连下载大小和链接有效期。');
  }
  return { privateDirect, shareDirect, minimumMiB, expirySeconds };
}

export async function handleAdminRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname } = c;

  if (pathname === apiRoutes.adminDownloadSettings) {
    requireMethod(request, ['GET', 'PUT']);
    await requirePermission(request, env, 'storage:manage');
    const state = driveState(env);
    if (request.method === 'GET') return json(await state.getDownloadSettings());
    assertOrigin(request, env);
    return json(await state.setDownloadSettings(downloadSettings(await readJson<Partial<DownloadSettings> | null>(request))));
  }

  if (pathname === apiRoutes.adminAccounts) {
    requireMethod(request, ['GET']);
    await requirePermission(request, env, 'accounts:manage');
    return json({ accounts: await driveState(env).listAccounts() });
  }

  if (pathname === apiRoutes.adminInvites) {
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

  if (pathname.startsWith(`${apiRoutes.adminInvites}/`)) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    await requirePermission(request, env, 'accounts:manage');
    const id = decodePath(pathname.slice(`${apiRoutes.adminInvites}/`.length));
    if (!id) throw new HttpError(400, 'BAD_REQUEST');
    await driveState(env).revokeInvite(id);
    return json({ ok: true });
  }

  if (pathname.startsWith(`${apiRoutes.adminAccounts}/`)) {
    await requirePermission(request, env, 'accounts:manage');
    const [id, action, ...extra] = pathname.slice(`${apiRoutes.adminAccounts}/`.length).split('/');
    if (!id || extra.length) throw new HttpError(404, 'NOT_FOUND');
    const state = driveState(env);
    const target = await state.getAccount(id);
    if (!target) throw new HttpError(404, 'ACCOUNT_NOT_FOUND', '账号不存在。');
    if (action === undefined) {
      requireMethod(request, ['GET']);
      return json<Omit<AccountSummary, 'createdAt' | 'lastLoginAt'>>({ ...target, usage: await state.accountUsage(id) });
    }
    assertOrigin(request, env);
    switch (action) {
      case 'status': {
        requireMethod(request, ['PUT']);
        const body = await readJson<{ status?: unknown }>(request);
        const status = assertStatus(body.status);
        if (
          target.role === 'administrator' &&
          target.status === 'active' &&
          status === 'disabled' &&
          (await state.countActiveAdmins(id)) === 0
        ) {
          throw new HttpError(409, 'LAST_ADMIN', '不能禁用最后一个有效管理员。');
        }
        await state.setAccountStatus(id, status);
        if (status === 'disabled') await state.revokeAccountSessions(id);
        return json({ ok: true });
      }
      case 'password-resets': {
        requireMethod(request, ['POST']);
        const password = temporaryPassword();
        await state.setAccountPassword(id, await hashPassword(password), true);
        await state.revokeAccountSessions(id);
        return json({ ok: true, password });
      }
      case 'role': {
        requireMethod(request, ['PUT']);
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
        requireMethod(request, ['PUT']);
        const body = await readJson<{ quotaBytes?: unknown }>(request);
        const quotaBytes = assertQuotaBytes(body.quotaBytes);
        await state.setAccountQuota(id, quotaBytes);
        return json({ quotaBytes });
      }
      case 'passkeys': {
        requireMethod(request, ['DELETE']);
        await clearCredentials(env, id);
        return json({ ok: true });
      }
      default:
        throw new HttpError(404, 'NOT_FOUND');
    }
  }

  if (pathname === apiRoutes.adminStorage) {
    requireMethod(request, ['GET']);
    await requirePermission(request, env, 'storage:manage');
    return json<StorageSnapshot>(await driveState(env).storageSnapshot());
  }

  if (pathname === apiRoutes.adminBackends) {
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

  if (pathname.startsWith(`${apiRoutes.adminBackends}/`)) {
    await requirePermission(request, env, 'storage:manage');
    const [id, action, ...extra] = pathname.slice(`${apiRoutes.adminBackends}/`.length).split('/');
    if (!id || extra.length) throw new HttpError(404, 'NOT_FOUND');
    if (action === 'tests') {
      requireMethod(request, ['POST']);
      assertOrigin(request, env);
      const result = await driveState(env).testBackend(id);
      if ('error' in result) {
        if (result.status === 404) throw new HttpError(404, result.error, result.message);
        throw new HttpError(502, 'BACKEND_UNREACHABLE', '无法连接该存储后端，请检查端点、区域与凭证。');
      }
      return json({ ok: true });
    }
    if (action !== undefined) throw new HttpError(404, 'NOT_FOUND');
    assertOrigin(request, env);
    requireMethod(request, ['PUT', 'DELETE']);
    if (request.method === 'DELETE') {
      const result = await driveState(env).deleteBackend(id);
      if (result === 'NOT_FOUND') throw new HttpError(404, 'BACKEND_NOT_FOUND', '存储后端不存在。');
      if (result === 'IN_USE') throw new HttpError(409, 'BACKEND_IN_USE', '该后端仍有启用的挂载或未完成上传，无法删除。');
      if (result === 'TRASH_IN_USE') throw new HttpError(409, 'TRASH_IN_USE', '该后端还有回收站文件。请先清空回收站并等待清理完成。');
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

  if (pathname === apiRoutes.adminMounts) {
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

  if (pathname.startsWith(`${apiRoutes.adminMounts}/`)) {
    await requirePermission(request, env, 'storage:manage');
    const [id, action, ...extra] = pathname.slice(`${apiRoutes.adminMounts}/`.length).split('/');
    if (!id || extra.length) throw new HttpError(404, 'NOT_FOUND');
    if (action === 'restorations') {
      requireMethod(request, ['POST']);
      assertOrigin(request, env);
      const result = await driveState(env).restoreMount(id);
      if (result === 'NOT_FOUND') throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
      return json({ ok: true });
    }
    if (action === 'imports') {
      requireMethod(request, ['POST']);
      assertOrigin(request, env);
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
    assertOrigin(request, env);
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

  return null;
}
