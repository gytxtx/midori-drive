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
  username?: string;
  permissions?: Permission[];
  expiresAt?: number;
  passkeys?: PasskeyInfo[];
  passkeyCount?: number;
}

export interface Share {
  id: string;
  path: string;
  createdAt: number;
  expiresAt: number;
  passwordProtected: boolean;
  views: number;
  status: 'active' | 'expired' | 'revoked' | 'invalid';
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
