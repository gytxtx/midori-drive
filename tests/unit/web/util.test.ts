import { describe, expect, it, vi } from 'vitest';
import {
  browseUrl,
  driveApi,
  encodePath,
  fileExtension,
  fileUrl,
  formatBytes,
  formatDate,
  formatFileModifiedDate,
  isPreviewable,
  joinPath,
  parentPath,
  relativePath,
  shareUrl,
  withAccount,
} from '../../../web/src/util';

describe('encodePath', () => {
  it('encodes segments while preserving separators and dropping empty segments', () => {
    expect(encodePath('a b/c#d/e?.txt')).toBe('a%20b/c%23d/e%3F.txt');
    expect(encodePath('报告/文件.txt')).toBe('%E6%8A%A5%E5%91%8A/%E6%96%87%E4%BB%B6.txt');
    expect(encodePath('/a//b/')).toBe('a/b');
    expect(encodePath('')).toBe('');
    expect(encodePath('/')).toBe('');
  });
});

describe('browseUrl', () => {
  it('builds public browse URLs and ignores the account scope', () => {
    expect(browseUrl('')).toBe('/');
    expect(browseUrl('a/b')).toBe('/browse/a/b');
    expect(browseUrl('a b')).toBe('/browse/a%20b');
    expect(browseUrl('a', 'public', 'owner')).toBe('/browse/a');
  });

  it('builds private browse URLs and appends the account scope', () => {
    expect(browseUrl('', 'private')).toBe('/private');
    expect(browseUrl('a/b', 'private')).toBe('/private/a/b');
    expect(browseUrl('a/b', 'private', 'owner')).toBe('/private/a/b?account=owner');
    expect(browseUrl('a/b', 'private', 'a b')).toBe('/private/a/b?account=a%20b');
  });
});

describe('driveApi', () => {
  it('routes public and private API calls', () => {
    expect(driveApi('public', 'files')).toBe('/api/v1/public/files');
    expect(driveApi('private', 'files')).toBe('/api/v1/private/files');
  });
});

describe('withAccount', () => {
  it('leaves the URL untouched without an account and preserves query strings', () => {
    expect(withAccount('/private')).toBe('/private');
    expect(withAccount('/private', '')).toBe('/private');
    expect(withAccount('/private', 'owner')).toBe('/private?account=owner');
    expect(withAccount('/private?x=1', 'owner')).toBe('/private?x=1&account=owner');
    expect(withAccount('/private', 'a&b')).toBe('/private?account=a%26b');
  });
});

describe('shareUrl', () => {
  it('encodes the share id', () => {
    expect(shareUrl('abc')).toBe('/share/abc');
    expect(shareUrl('a/b c')).toBe('/share/a%2Fb%20c');
  });
});

describe('fileUrl', () => {
  it('builds public and private URLs with inline and account options', () => {
    expect(fileUrl('a/b.txt')).toBe('/api/v1/public/files/a/b.txt');
    expect(fileUrl('a/b c.txt', true)).toBe('/api/v1/public/files/a/b%20c.txt?inline=1');
    expect(fileUrl('a/b.txt', false, 'private')).toBe('/api/v1/private/files/a/b.txt');
    expect(fileUrl('a/b.txt', true, 'private', 'owner')).toBe('/api/v1/private/files/a/b.txt?inline=1&account=owner');
    expect(fileUrl('a/b.txt', false, 'private', 'owner')).toBe('/api/v1/private/files/a/b.txt?account=owner');
  });
});

describe('path helpers', () => {
  it('joins paths, derives relative paths and computes parents and extensions', () => {
    expect(joinPath('', 'a.txt')).toBe('a.txt');
    expect(joinPath('dir', 'a.txt')).toBe('dir/a.txt');
    expect(relativePath('dir', 'a.txt')).toBe('dir/a.txt');
    expect(parentPath('a/b/c')).toBe('a/b');
    expect(parentPath('a')).toBe('');
    expect(parentPath('a/')).toBe('a');
    expect(fileExtension('A.TXT')).toBe('txt');
    expect(fileExtension('archive.tar.gz')).toBe('gz');
    expect(fileExtension('README')).toBe('');
    expect(fileExtension('.hidden')).toBe('hidden');
  });
});

describe('formatBytes', () => {
  it('returns an em dash for missing or non-finite values', () => {
    expect(formatBytes(undefined)).toBe('—');
    expect(formatBytes(Number.NaN)).toBe('—');
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe('—');
  });

  it('formats bytes below one kilobyte verbatim', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1023)).toBe('1023 B');
  });

  it('formats larger values with one decimal until 100 units and stops at terabytes', () => {
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 ** 2)).toBe('1.0 MB');
    expect(formatBytes(100 * 1024)).toBe('100 KB');
    expect(formatBytes(1024 ** 4)).toBe('1.0 TB');
    expect(formatBytes(1024 ** 5)).toBe('1024 TB');
  });
});

describe('formatDate helpers', () => {
  it('returns fallbacks for missing or invalid dates', () => {
    expect(formatDate(undefined)).toBe('—');
    expect(formatDate('not-a-date')).toBe('—');
    expect(formatFileModifiedDate(undefined)).toBeUndefined();
    expect(formatFileModifiedDate('not-a-date')).toBeUndefined();
  });

  it('formats valid dates with the zh-CN locale', () => {
    expect(formatDate('2024-01-02T03:04:00Z')).toContain('2024');
    expect(formatDate(0)).not.toBe('—');
  });

  it('uses local calendar days and retains the full timestamp', () => {
    vi.setSystemTime(new Date(2026, 0, 1, 0, 5));
    try {
      const today = new Date(2026, 0, 1, 0, 2).toISOString();
      expect(formatFileModifiedDate(today)).toEqual({ label: '今天 00:02', full: formatDate(today), dateTime: today });
      expect(formatFileModifiedDate(new Date(2025, 11, 31, 23, 58).toISOString())?.label).toBe('昨天 23:58');
      expect(formatFileModifiedDate(new Date(2025, 11, 30).toISOString())?.label).toBe('2025/12/30');
      expect(formatFileModifiedDate(new Date(2026, 1, 8).toISOString())?.label).toBe('2月8日');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('isPreviewable', () => {
  it('allows images, media, markdown, text and pdf but rejects archives and apks', () => {
    for (const kind of ['image', 'video', 'audio', 'markdown', 'text', 'pdf'] as const) {
      expect(isPreviewable(kind)).toBe(true);
    }
    for (const kind of ['folder', 'archive', 'apk', 'other'] as const) {
      expect(isPreviewable(kind)).toBe(false);
    }
  });

  it('rejects HEIC and HEIF images by name, case-insensitively', () => {
    expect(isPreviewable('image', 'photo.heic')).toBe(false);
    expect(isPreviewable('image', 'PHOTO.HEIF')).toBe(false);
    expect(isPreviewable('image', 'photo.png')).toBe(true);
    expect(isPreviewable('image')).toBe(true);
  });
});
