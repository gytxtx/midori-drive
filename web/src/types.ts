import type { Permission } from '../../shared/access';
import type { Entry } from '../../shared/browse';

export type { Entry, FileEntry, FileKind, FolderEntry } from '../../shared/browse';

export type Space = 'public' | 'private';
export type FolderOpenMode = 'double-click' | 'single-click';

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

export interface PasskeyInfo {
  id: string;
  label: string;
  createdAt: string;
}

export interface SessionInfo {
  authenticated: boolean;
  id?: string;
  username?: string;
  displayName?: string | null;
  role?: 'administrator' | 'member';
  status?: 'active' | 'disabled';
  mustChangePassword?: boolean;
  quotaBytes?: number | null;
  permissions?: Permission[];
  expiresAt?: number;
  passkeys?: PasskeyInfo[];
}

export interface AccountSummary {
  id: string;
  username: string;
  displayName: string | null;
  role: 'administrator' | 'member';
  status: 'active' | 'disabled';
  mustChangePassword: boolean;
  createdAt: number;
  lastLoginAt: number | null;
  quotaBytes: number | null;
  usage: { bytes: number; files: number };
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

export interface Share {
  id: string;
  path: string;
  createdAt: number;
  expiresAt: number;
  passwordProtected: boolean;
  views: number;
  status: 'active' | 'expired' | 'revoked' | 'invalid';
  owner?: string;
  createdBy?: string;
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
