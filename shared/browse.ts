export type FolderEntry = { type: 'folder'; name: string };
export type Entry = FolderEntry | FileEntry;
export type FileEntry = {
  type: 'file';
  name: string;
  size: number;
  modified: string;
  contentType: string;
  version?: string;
};
export type FileKind = 'folder' | 'image' | 'video' | 'audio' | 'markdown' | 'text' | 'pdf' | 'archive' | 'apk' | 'other';
export type SortKey = 'name' | 'modified' | 'size';
export type SortOrder = 'asc' | 'desc';
export type FolderPlacement = 'first' | 'mixed';
export type FilterKey = 'all' | 'folder' | 'image' | 'video' | 'audio' | 'doc' | 'archive';
export type BrowseOptions = { sort: SortKey; order: SortOrder; filter: FilterKey; folders?: FolderPlacement };
export type EntryPosition = { type: Entry['type']; name: string; size?: number; modified?: string };

const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' });

function compareNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

export function compareEntries(a: EntryPosition, b: EntryPosition, { sort, order, folders }: BrowseOptions): number {
  const byType = a.type === b.type ? 0 : a.type === 'folder' ? -1 : 1;
  if (byType && folders !== 'mixed') return byType;
  const direction = order === 'asc' ? 1 : -1;
  if (sort === 'name') return compareNames(a.name, b.name) * direction || byType;
  if (a.type === 'file' || b.type === 'file') {
    const difference =
      sort === 'size' ? (a.size ?? 0) - (b.size ?? 0) : (Date.parse(a.modified ?? '') || 0) - (Date.parse(b.modified ?? '') || 0);
    if (difference) return difference * direction;
  }
  return compareNames(a.name, b.name) || byType;
}

export function fileKind(name: string, contentType?: string | null): FileKind {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'svg', 'bmp', 'heic'].includes(ext)) return 'image';
  if (['mp4', 'webm', 'mkv', 'mov', 'm4v', 'avi'].includes(ext)) return 'video';
  if (['mp3', 'm4a', 'flac', 'wav', 'ogg', 'opus', 'aac'].includes(ext)) return 'audio';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (['txt', 'ass', 'srt', 'vtt', 'xml', 'json', 'csv', 'log', 'ini', 'yaml', 'yml'].includes(ext)) return 'text';
  if (contentType?.startsWith('text/')) return 'text';
  if (ext === 'pdf') return 'pdf';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return 'archive';
  if (ext === 'apk' || ext === 'xapk' || ext === 'aab') return 'apk';
  if (['exe', 'msi', 'dmg', 'iso'].includes(ext)) return 'archive';
  return 'other';
}

export function matchesFilter(entry: Entry, filter: FilterKey): boolean {
  if (filter === 'all') return true;
  const kind = entry.type === 'folder' ? 'folder' : fileKind(entry.name, entry.contentType);
  if (filter === 'doc') return kind === 'markdown' || kind === 'text' || kind === 'pdf';
  if (filter === 'archive') return kind === 'archive' || kind === 'apk';
  return kind === filter;
}

export function fileNameMatcher(query: string): (name: string) => boolean {
  const terms = query.toLocaleLowerCase('zh-CN').split(/\s+/);
  return (name) => {
    const normalized = name.toLocaleLowerCase('zh-CN');
    return terms.every((term) => normalized.includes(term));
  };
}
