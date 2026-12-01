import {
  type AccountRole,
  type AccountStatus,
  type AccountSummary,
  apiRoutes,
  type Backend,
  type BackendConfig,
  type BackendKind,
  type CreateShareInput,
  type DownloadSettings,
  type FolderShortcut,
  type FolderShortcuts,
  type Invite,
  type Mount,
  type MutationResult,
  type PublishJob,
  type RestoreTrashInput,
  type SessionInfo,
  type Share,
  type Space,
  type StorageSnapshot,
  type UploadPart,
  type UploadSession,
} from '../../shared/api';
import { withAccount } from './util';

export class ApiError extends Error {
  status: number;
  code: string;
  detail?: { version?: string };

  constructor(status: number, code: string, message?: string, detail?: { version?: string }) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  const response = await fetch(path, { credentials: 'same-origin', ...init, headers });
  if (!response.ok) {
    let code = response.statusText || 'ERROR';
    let message: string | undefined;
    let detail: { version?: string } | undefined;
    try {
      const body = (await response.json()) as { error?: string; message?: string; version?: string };
      code = body.error ?? code;
      message = body.message;
      detail = body;
    } catch {
      /* ignore */
    }
    if (response.status === 401 && code === 'UNAUTHORIZED') window.dispatchEvent(new Event('md-session-expired'));
    if (response.status === 403 && code === 'ACCOUNT_DISABLED') window.dispatchEvent(new Event('md-account-disabled'));
    if (response.status === 403 && code === 'PASSWORD_CHANGE_REQUIRED') {
      window.dispatchEvent(new Event('md-password-change-required'));
    }
    throw new ApiError(response.status, code, message, detail);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export function postJson<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  return api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), signal });
}

export function putJson<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: 'PUT', body: body === undefined ? undefined : JSON.stringify(body) });
}

export function deleteJson<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: 'DELETE', body: body === undefined ? undefined : JSON.stringify(body) });
}

export type AccountProfile = Omit<AccountSummary, 'createdAt' | 'lastLoginAt' | 'usage'> & {
  usage?: AccountSummary['usage'];
};
export type SessionResult = AccountProfile & { ok: true };

export const accountApi = {
  login: (username: string, password: string) => postJson<SessionResult>(apiRoutes.sessions, { username, password }),
  register: (body: { code: string; username: string; password: string; displayName?: string }) =>
    postJson<SessionResult>(apiRoutes.accounts, body),
  current: () => api<SessionInfo>(apiRoutes.session),
  logout: () => deleteJson<MutationResult>(apiRoutes.currentSession),
  update: (displayName: string | null) => putJson<AccountProfile>(apiRoutes.account, { displayName }),
  changePassword: (currentPassword: string, newPassword: string) =>
    putJson<MutationResult>(apiRoutes.accountPassword, { currentPassword, newPassword }),
  revokeOtherSessions: () => deleteJson<MutationResult>(apiRoutes.accountSessions),
};

export type S3CredentialsInput = {
  accessKeyId: string;
  secretAccessKey: string;
};

export interface BackendWrite {
  kind: BackendKind;
  name: string;
  config: BackendConfig;
  credentials?: S3CredentialsInput | null;
  mount?: { space: Space; name: string; rootPrefix: string; writable?: boolean };
}

export interface MountWrite {
  space: Space;
  name: string;
  backendId: string;
  rootPrefix: string;
  writable: boolean;
}

export const adminApi = {
  accounts: (signal?: AbortSignal) => api<{ accounts: AccountSummary[] }>(apiRoutes.adminAccounts, { signal }),
  account: (id: string) => api<AccountProfile & { usage: { bytes: number; files: number } }>(apiRoutes.accountAdmin(id)),
  setStatus: (id: string, status: AccountStatus) => putJson<MutationResult>(`${apiRoutes.accountAdmin(id)}/status`, { status }),
  setRole: (id: string, role: AccountRole) => putJson<MutationResult>(`${apiRoutes.accountAdmin(id)}/role`, { role }),
  resetPassword: (id: string) => postJson<MutationResult & { password: string }>(`${apiRoutes.accountAdmin(id)}/password-resets`),
  setQuota: (id: string, quotaBytes: number | null) =>
    putJson<{ quotaBytes: number | null }>(`${apiRoutes.accountAdmin(id)}/quota`, { quotaBytes }),
  clearPasskeys: (id: string) => deleteJson<MutationResult>(`${apiRoutes.accountAdmin(id)}/passkeys`),
  invites: () => api<{ invites: Invite[] }>(apiRoutes.adminInvites),
  createInvite: () => postJson<Invite>(apiRoutes.adminInvites, {}),
  revokeInvite: (id: string) => deleteJson<MutationResult>(apiRoutes.inviteAdmin(id)),
};

export const storageApi = {
  snapshot: () => api<StorageSnapshot>(apiRoutes.adminStorage),
  downloadSettings: (signal?: AbortSignal) => api<DownloadSettings>(apiRoutes.adminDownloadSettings, { signal }),
  saveDownloadSettings: (body: DownloadSettings) => putJson<DownloadSettings>(apiRoutes.adminDownloadSettings, body),
  createBackend: (body: BackendWrite) => postJson<Backend>(apiRoutes.adminBackends, body),
  updateBackend: (id: string, body: Partial<BackendWrite>) => putJson<Backend>(apiRoutes.backendAdmin(id), body),
  deleteBackend: (id: string) => deleteJson<MutationResult>(apiRoutes.backendAdmin(id)),
  testBackend: (id: string) => postJson<MutationResult>(`${apiRoutes.backendAdmin(id)}/tests`),
  createMount: (body: MountWrite) => postJson<Mount>(apiRoutes.adminMounts, body),
  updateMount: (id: string, body: Partial<Omit<MountWrite, 'space' | 'backendId'>> & { sortOrder?: number }) =>
    putJson<Mount>(apiRoutes.mountAdmin(id), body),
  deleteMount: (id: string) => deleteJson<MutationResult & { disabled?: boolean }>(apiRoutes.mountAdmin(id)),
  restoreMount: (id: string) => postJson<MutationResult>(`${apiRoutes.mountAdmin(id)}/restorations`),
  importFiles: <T = unknown>(id: string, body: { accountId: string; cursor: string | null }, signal?: AbortSignal) =>
    postJson<T>(`${apiRoutes.mountAdmin(id)}/imports`, body, signal),
};

export const shortcutsApi = {
  list: (signal?: AbortSignal) => api<FolderShortcuts>(apiRoutes.folderShortcuts, { signal }),
  favorite: (folder: FolderShortcut) => putJson<MutationResult>(apiRoutes.favoriteFolders, folder),
  unfavorite: (folder: FolderShortcut) => deleteJson<MutationResult>(apiRoutes.favoriteFolders, folder),
  visit: (folder: FolderShortcut) => postJson<MutationResult>(apiRoutes.recentFolders, folder),
  clearRecent: () => deleteJson<MutationResult>(apiRoutes.recentFolders),
};

export const trashApi = {
  restore: (id: string, body: RestoreTrashInput, accountId?: string) =>
    postJson<MutationResult & { path: string }>(
      withAccount(`${apiRoutes.privateTrash}/${encodeURIComponent(id)}/restore`, accountId),
      body,
    ),
  clear: (accountId?: string) => deleteJson<MutationResult & { pending: number }>(withAccount(apiRoutes.privateTrash, accountId)),
};

export const sharingApi = {
  create: (body: CreateShareInput) => postJson<Share>(apiRoutes.shares, body),
  remove: (id: string) => deleteJson<MutationResult>(apiRoutes.share(id)),
  unlock: (id: string, password: string) => postJson<MutationResult>(`${apiRoutes.share(id)}/unlock`, { password }),
};

export const publishingApi = {
  create: (body: { source: string; version: string; folder: string; name: string; overwriteVersion?: string | undefined }) =>
    postJson<PublishJob>(apiRoutes.publishJobs, body),
  retry: (id: string) => postJson<MutationResult>(`${apiRoutes.publishJob(id)}/retries`),
};

export interface UploadInitBody {
  path: string;
  name: string;
  size: number;
  lastModified: number;
  contentType: string;
  overwrite?: boolean;
}

function uploadPath(space: Space, token?: string, suffix = ''): string {
  const base = apiRoutes.drive(space, 'uploads');
  return token ? `${base}/${encodeURIComponent(token)}${suffix}` : base;
}

export const transfersApi = {
  init: (space: Space, body: UploadInitBody, accountId?: string, signal?: AbortSignal) =>
    api<UploadSession>(withAccount(uploadPath(space), accountId), { method: 'POST', body: JSON.stringify(body), signal }),
  get: (space: Space, token: string, accountId?: string, signal?: AbortSignal) =>
    api<UploadSession>(withAccount(uploadPath(space, token), accountId), { signal }),
  putPart: async (
    space: Space,
    token: string,
    partNumber: number,
    blob: Blob,
    accountId?: string,
    signal?: AbortSignal,
  ): Promise<UploadPart> => {
    const response = await fetch(withAccount(uploadPath(space, token, `/parts/${partNumber}`), accountId), {
      method: 'PUT',
      body: blob,
      credentials: 'same-origin',
      signal,
    });
    if (response.ok) return response.json();
    if (response.status === 401) throw new ApiError(401, 'BAD_UPLOAD_TOKEN');
    const body = (await response.json().catch(() => undefined)) as { error?: string; message?: string } | undefined;
    throw new ApiError(response.status, body?.error ?? 'UPLOAD_FAILED', body?.message);
  },
  complete: (space: Space, token: string, parts: UploadPart[] | undefined, accountId?: string, signal?: AbortSignal) =>
    api<MutationResult>(withAccount(uploadPath(space, token, '/completion'), accountId), {
      method: 'POST',
      body: parts === undefined ? undefined : JSON.stringify({ parts }),
      signal,
    }),
  abort: (space: Space, token: string, accountId?: string) => deleteJson<MutationResult>(withAccount(uploadPath(space, token), accountId)),
};
