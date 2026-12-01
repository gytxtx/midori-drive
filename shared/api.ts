import type { Permission } from './access';
import type { Entry, FileEntry, FolderEntry } from './browse';

export const API_PREFIX = '/api/v1';
export const TRASH_RETENTION_DAYS = 30;

export const apiRoutes = {
  config: `${API_PREFIX}/config`,
  session: `${API_PREFIX}/session`,
  sessions: `${API_PREFIX}/sessions`,
  currentSession: `${API_PREFIX}/sessions/current`,
  accounts: `${API_PREFIX}/accounts`,
  account: `${API_PREFIX}/account`,
  accountPassword: `${API_PREFIX}/account/password`,
  accountSessions: `${API_PREFIX}/account/sessions`,
  accountPasskeys: `${API_PREFIX}/account/passkeys`,
  accountPasskeyChallenges: `${API_PREFIX}/account/passkeys/challenges`,
  accountPasskeyRegistrations: `${API_PREFIX}/account/passkeys/registrations`,
  authPasskeyChallenges: `${API_PREFIX}/auth/passkeys/challenges`,
  authPasskeyVerifications: `${API_PREFIX}/auth/passkeys/verifications`,
  folderShortcuts: `${API_PREFIX}/folder-shortcuts`,
  favoriteFolders: `${API_PREFIX}/folder-shortcuts/favorites`,
  recentFolders: `${API_PREFIX}/folder-shortcuts/visits`,
  privateTrash: `${API_PREFIX}/private/trash`,
  shares: `${API_PREFIX}/shares`,
  publishJobs: `${API_PREFIX}/publish-jobs`,
  adminAccounts: `${API_PREFIX}/admin/accounts`,
  adminInvites: `${API_PREFIX}/admin/invites`,
  adminStorage: `${API_PREFIX}/admin/storage`,
  adminDownloadSettings: `${API_PREFIX}/admin/storage/download-settings`,
  adminBackends: `${API_PREFIX}/admin/storage/backends`,
  adminMounts: `${API_PREFIX}/admin/storage/mounts`,
  drive: (space: Space, resource: string) => `${API_PREFIX}/${space}/${resource}`,
  file: (space: Space, path: string) => `${API_PREFIX}/${space}/files/${path}`,
  share: (id: string) => `${API_PREFIX}/shares/${encodeURIComponent(id)}`,
  shareEntries: (id: string) => `${API_PREFIX}/shares/${encodeURIComponent(id)}/entries`,
  accountAdmin: (id: string) => `${API_PREFIX}/admin/accounts/${encodeURIComponent(id)}`,
  inviteAdmin: (id: string) => `${API_PREFIX}/admin/invites/${encodeURIComponent(id)}`,
  passkey: (id: string) => `${API_PREFIX}/account/passkeys/${encodeURIComponent(id)}`,
  backendAdmin: (id: string) => `${API_PREFIX}/admin/storage/backends/${encodeURIComponent(id)}`,
  mountAdmin: (id: string) => `${API_PREFIX}/admin/storage/mounts/${encodeURIComponent(id)}`,
  publishJob: (id: string) => `${API_PREFIX}/publish-jobs/${encodeURIComponent(id)}`,
};

export type Space = 'public' | 'private';
export type AccountRole = 'administrator' | 'member';
export type AccountStatus = 'active' | 'disabled';
export type BackendKind = 'r2' | 's3';

export interface SiteConfig {
  siteName: string;
  passwordMinLength: number;
  maxUploadBytes: number;
  partSize: number;
}

export interface AccountSummary {
  id: string;
  username: string;
  displayName: string | null;
  role: AccountRole;
  status: AccountStatus;
  mustChangePassword: boolean;
  createdAt: number;
  lastLoginAt: number | null;
  quotaBytes: number | null;
  usage: { bytes: number; files: number };
}

export interface PasskeyInfo {
  id: string;
  label: string;
  createdAt: string;
}

export interface SessionInfo {
  authenticated: boolean;
  /** The session cookie belongs to a disabled account, not just an expired login. */
  accountDisabled?: boolean;
  id?: string;
  username?: string;
  displayName?: string | null;
  role?: AccountRole;
  status?: AccountStatus;
  mustChangePassword?: boolean;
  quotaBytes?: number | null;
  permissions?: readonly Permission[];
  expiresAt?: number;
  passkeys?: PasskeyInfo[];
}

export interface Invite {
  id: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  usedBy: string | null;
  revokedAt: number | null;
  code?: string;
}

export interface FolderShortcut {
  space: Space;
  path: string;
}

export interface FolderShortcuts {
  favorites: FolderShortcut[];
  recent: FolderShortcut[];
}

export interface ListResponse {
  path: string;
  entries: Entry[];
  cursor: string | null;
  rootMount?: { writable: boolean; namedMounts: string[] };
}

export interface Stats {
  bytes: number;
  files: number;
  folders: number;
  complete: boolean;
}

export interface ReadmeResponse {
  path: string;
  content: string;
}

export interface SearchMatch extends FileEntry {
  path: string;
}

export interface SearchResponse {
  files: SearchMatch[];
  complete: boolean;
  cursor: string | null;
  unavailable?: boolean;
}

export interface UploadPart {
  partNumber: number;
  etag: string;
}

export interface UploadSession {
  path: string;
  token: string;
  partSize: number;
  parts?: UploadPart[];
  status?: 'active' | 'completed';
}

export type CreateShareInput = { path: string; days: number; password?: string } & (
  | { kind?: 'file'; version: string }
  | { kind: 'directory' }
);

export type ShareLanding = { file: Pick<FileEntry, 'name' | 'size' | 'contentType'> } | { directory: { name: string } };

export interface SharedDirectoryPage {
  entries: Array<FolderEntry | Pick<FileEntry, 'type' | 'name' | 'size'>>;
  cursor: string | null;
}

export interface Share {
  id: string;
  kind?: 'directory';
  path: string;
  createdAt: number;
  expiresAt: number;
  passwordProtected: boolean;
  views: number;
  status: 'active' | 'expired' | 'revoked' | 'invalid';
  owner?: string;
  createdBy?: string;
}

export interface SharePage {
  shares: Share[];
  cursor: number | null;
}

export interface PublishJob {
  id: string;
  source: string;
  destination: string;
  size: number;
  copied: number;
  status: 'queued' | 'copying' | 'completed' | 'failed';
  error:
    | 'SOURCE_CHANGED'
    | 'SOURCE_UNAVAILABLE'
    | 'DESTINATION_CHANGED'
    | 'DESTINATION_NOT_FOUND'
    | 'DESTINATION_READ_ONLY'
    | 'COPY_FAILED'
    | null;
  createdAt: number;
}

export interface PublishPage {
  jobs: PublishJob[];
  cursor: number | null;
}

export interface BackendConfig {
  binding?: 'BUCKET' | 'PRIVATE_BUCKET';
  endpoint?: string;
  region?: string;
  bucket?: string;
  addressingMode?: 'path' | 'virtual-host';
  signPayload?: boolean;
}

export interface Backend {
  id: string;
  kind: BackendKind;
  name: string;
  config: BackendConfig;
  hasSecret: boolean;
  mountCount: number;
}

export interface Mount {
  id: string;
  kind: BackendKind;
  space: Space;
  name: string;
  backendId: string;
  rootPrefix: string;
  writable: boolean;
  enabled: boolean;
  sortOrder: number;
}

export interface StorageSnapshot {
  backends: Backend[];
  mounts: Mount[];
}

export interface DownloadSettings {
  privateDirect: boolean;
  shareDirect: boolean;
  minimumMiB: number;
  expirySeconds: number;
}

export const DEFAULT_DOWNLOAD_SETTINGS: Readonly<DownloadSettings> = {
  privateDirect: false,
  shareDirect: false,
  minimumMiB: 512,
  expirySeconds: 120,
};

export const DOWNLOAD_SETTINGS_LIMITS = {
  minimumMiB: { min: 1, max: 5 * 1024 * 1024 },
  expirySeconds: { min: 30, max: 600 },
} as const;

export interface MutationResult {
  ok: true;
}

export interface DeleteEntryResult extends MutationResult {
  path: string;
  parent: string;
}

export interface TrashItem {
  id: string;
  path: string;
  size: number;
  deletedAt: number;
  expiresAt: number;
  canRestore: boolean;
}

export interface TrashPage {
  owner: string;
  items: TrashItem[];
  cursor: number | null;
  bytes: number;
  purging: number;
}

export interface RestoreTrashInput {
  folder?: string;
  name?: string;
}
