import type { Permission } from '../../shared/access';

export type Space = 'public' | 'private';

export interface FolderEntry {
  type: 'folder';
  name: string;
}

export interface FileEntry {
  type: 'file';
  name: string;
  size: number;
  modified: string;
  contentType: string;
  version?: string;
}

export type Entry = FolderEntry | FileEntry;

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
  error: 'SOURCE_CHANGED' | 'DESTINATION_CHANGED' | 'COPY_FAILED' | null;
  createdAt: number;
}

export type FileKind = 'folder' | 'image' | 'video' | 'audio' | 'markdown' | 'text' | 'pdf' | 'archive' | 'apk' | 'other';
