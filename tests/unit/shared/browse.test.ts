import { describe, expect, it } from 'vitest';
import {
  type BrowseOptions,
  compareEntries,
  type Entry,
  type EntryPosition,
  fileKind,
  fileNameMatcher,
  matchesFilter,
} from '../../../shared/browse';

const asc = (sort: BrowseOptions['sort'], order: BrowseOptions['order'] = 'asc'): BrowseOptions => ({
  sort,
  order,
  filter: 'all',
});

const folder = (name: string): EntryPosition => ({ type: 'folder', name });
const file = (name: string, size?: number, modified?: string): EntryPosition => ({
  type: 'file',
  name,
  size,
  modified,
});

describe('compareEntries', () => {
  it('sorts folders before files by default', () => {
    expect(compareEntries(folder('z'), file('a'), asc('name'))).toBeLessThan(0);
    expect(compareEntries(file('a'), folder('z'), asc('name'))).toBeGreaterThan(0);
    expect(compareEntries(folder('z'), file('a'), asc('size'))).toBeLessThan(0);
    expect(compareEntries(folder('z'), file('a'), asc('modified', 'desc'))).toBeLessThan(0);
  });

  it('interleaves folders by the selected sort and breaks identical names by type', () => {
    const mixed = { ...asc('name'), folders: 'mixed' } as const;
    expect(compareEntries(folder('item10'), file('item2'), mixed)).toBeGreaterThan(0);
    expect(compareEntries(folder('item10'), file('item2'), { ...mixed, order: 'desc' })).toBeLessThan(0);
    expect(compareEntries(folder('same'), file('same'), mixed)).toBeLessThan(0);
    expect(compareEntries(file('same'), folder('same'), mixed)).toBeGreaterThan(0);
    expect(compareEntries(folder('a'), file('b', 1), { ...mixed, sort: 'size', order: 'desc' })).toBeGreaterThan(0);
  });

  it('sorts names naturally, honours direction and breaks collator ties by code unit', () => {
    expect(compareEntries(file('file2'), file('file10'), asc('name'))).toBeLessThan(0);
    expect(compareEntries(file('file2'), file('file10'), asc('name', 'desc'))).toBeGreaterThan(0);
    expect(compareEntries(file('same'), file('same'), asc('name'))).toBe(0);
    // The zh-CN collator treats "a" and "A" as equal, then the code compares code units.
    expect(compareEntries(file('a'), file('A'), asc('name'))).toBeGreaterThan(0);
    expect(compareEntries(file('A'), file('a'), asc('name'))).toBeLessThan(0);
  });

  it('sorts files by size and keeps the name tie-breaker ascending in both directions', () => {
    expect(compareEntries(file('a', 10), file('b', 20), asc('size'))).toBeLessThan(0);
    expect(compareEntries(file('a', 10), file('b', 20), asc('size', 'desc'))).toBeGreaterThan(0);
    expect(compareEntries(file('a', 10), file('b', 10), asc('size', 'desc'))).toBeLessThan(0);
    expect(compareEntries(file('a'), file('b', 1), asc('size'))).toBeLessThan(0);
    expect(compareEntries(file('a', 1), file('b'), asc('size'))).toBeGreaterThan(0);
  });

  it('sorts files by modified time with invalid dates as zero', () => {
    expect(compareEntries(file('a', 0, '2024-01-01T00:00:00Z'), file('b', 0, '2024-02-01T00:00:00Z'), asc('modified'))).toBeLessThan(0);
    expect(compareEntries(file('a', 0, 'not-a-date'), file('b', 0, '2024-02-01T00:00:00Z'), asc('modified'))).toBeLessThan(0);
    expect(compareEntries(file('z', 0, '2024-01-01'), file('a', 0, '2024-01-01'), asc('modified'))).toBeGreaterThan(0);
  });
});

describe('fileKind', () => {
  it('maps common extensions case-insensitively', () => {
    expect(fileKind('photo.JPG')).toBe('image');
    expect(fileKind('clip.MKV')).toBe('video');
    expect(fileKind('song.flac')).toBe('audio');
    expect(fileKind('notes.Markdown')).toBe('markdown');
    expect(fileKind('data.csv')).toBe('text');
    expect(fileKind('archive.7Z')).toBe('archive');
    expect(fileKind('app.apk')).toBe('apk');
    expect(fileKind('installer.msi')).toBe('archive');
  });

  it('treats text/* content types as text regardless of extension', () => {
    expect(fileKind('LICENSE', 'text/plain')).toBe('text');
    expect(fileKind('script.bin', 'text/x-shellscript; charset=utf-8')).toBe('text');
  });

  it('falls back to other for unknown extensions and missing extensions', () => {
    expect(fileKind('blob.xyz')).toBe('other');
    expect(fileKind('README')).toBe('other');
    expect(fileKind('')).toBe('other');
  });

  it('documents that an extensionless name equal to a known extension is classified by that name', () => {
    // split('.').pop() returns the whole name when there is no dot.
    expect(fileKind('png')).toBe('image');
    expect(fileKind('apk')).toBe('apk');
  });
});

describe('matchesFilter', () => {
  const entries: Entry[] = [
    { type: 'folder', name: 'docs' },
    { type: 'file', name: 'a.png', size: 1, modified: '', contentType: 'image/png' },
    { type: 'file', name: 'b.md', size: 1, modified: '', contentType: 'text/markdown' },
    { type: 'file', name: 'c.pdf', size: 1, modified: '', contentType: 'application/pdf' },
    { type: 'file', name: 'd.zip', size: 1, modified: '', contentType: 'application/zip' },
    { type: 'file', name: 'e.apk', size: 1, modified: '', contentType: 'application/vnd.android.package-archive' },
  ];
  const names = (filter: Parameters<typeof matchesFilter>[1]) =>
    entries.filter((entry) => matchesFilter(entry, filter)).map((entry) => entry.name);

  it('matches every entry for all and only folders for folder', () => {
    expect(names('all')).toHaveLength(entries.length);
    expect(names('folder')).toEqual(['docs']);
  });

  it('groups markdown, text and pdf under doc', () => {
    expect(names('doc')).toEqual(['b.md', 'c.pdf']);
  });

  it('groups archives and apks under archive', () => {
    expect(names('archive')).toEqual(['d.zip', 'e.apk']);
  });

  it('matches media kinds exactly', () => {
    expect(names('image')).toEqual(['a.png']);
    expect(names('video')).toEqual([]);
  });
});

describe('fileNameMatcher', () => {
  it('requires every whitespace separated term', () => {
    const matches = fileNameMatcher('report 2024');
    expect(matches('Q4 Report 2024.pdf')).toBe(true);
    expect(matches('Report 2023.pdf')).toBe(false);
  });

  it('matches case-insensitively, including CJK names, and accepts an empty query', () => {
    expect(fileNameMatcher('APK')('release.apk')).toBe(true);
    expect(fileNameMatcher('报告')('年度报告.pdf')).toBe(true);
    expect(fileNameMatcher('')('anything')).toBe(true);
    expect(fileNameMatcher('   ')('anything')).toBe(true);
  });

  it('does not treat terms as regex or pattern boundaries', () => {
    const matches = fileNameMatcher('a.b');
    expect(matches('xa.by')).toBe(true);
    expect(matches('axb')).toBe(false);
  });
});
