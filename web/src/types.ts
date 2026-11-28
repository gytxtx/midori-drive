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
}

export type Entry = FolderEntry | FileEntry;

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
  passkeys?: PasskeyInfo[];
  passkeyCount?: number;
}

export type FileKind = 'folder' | 'image' | 'video' | 'audio' | 'markdown' | 'text' | 'pdf' | 'archive' | 'apk' | 'other';
