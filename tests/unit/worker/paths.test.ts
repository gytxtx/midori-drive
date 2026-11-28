import { describe, expect, it } from 'vitest';
import { HttpError } from '../../../worker/http';
import {
  accountSegment,
  assertObjectName,
  baseName,
  decodePath,
  keyFor,
  normalizeRel,
  parentRel,
} from '../../../worker/paths';

function failure(run: () => unknown): HttpError {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error('expected an HttpError to be thrown');
}

function encoderLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

describe('normalizeRel', () => {
  it('strips leading slashes, empty segments and trailing slashes', () => {
    expect(normalizeRel('/a//b/')).toBe('a/b');
    expect(normalizeRel('a/b')).toBe('a/b');
    expect(normalizeRel('///')).toBe('');
    expect(normalizeRel('')).toBe('');
  });

  it('rejects dot segments used for traversal', () => {
    for (const raw of ['..', 'a/../b', './a', 'a/.', 'a/..']) {
      const error = failure(() => normalizeRel(raw));
      expect(error.status).toBe(400);
      expect(error.code).toBe('BAD_PATH');
    }
  });

  it('rejects control characters, backslashes and overlong segments', () => {
    for (const raw of ['a\u0000b', 'a\u001fb', 'a\\b', 'line\nbreak', 'a'.repeat(256)]) {
      expect(failure(() => normalizeRel(raw)).code).toBe('BAD_PATH');
    }
    expect(normalizeRel('a'.repeat(255))).toHaveLength(255);
  });
});

describe('decodePath', () => {
  it('decodes percent encoded paths', () => {
    expect(decodePath('/file/a%20b/c.apk')).toBe('/file/a b/c.apk');
    expect(decodePath('%E6%8A%A5%E5%91%8A')).toBe('报告');
  });

  it('rejects malformed escapes instead of throwing URIError', () => {
    const error = failure(() => decodePath('%E0%A4%A'));
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(400);
    expect(error.code).toBe('BAD_PATH');
  });
});

describe('keyFor', () => {
  it('joins prefixes and normalized relative paths', () => {
    expect(keyFor('pfx/', 'a/b')).toBe('pfx/a/b');
    expect(keyFor('pfx', 'a/b')).toBe('pfxa/b');
    expect(keyFor('', 'a')).toBe('a');
    expect(keyFor('/', '/a//b/', true)).toBe('/a/b/');
    expect(failure(() => keyFor('', '../x')).code).toBe('BAD_PATH');
  });

  it('adds a trailing slash for non-root folders', () => {
    expect(keyFor('pfx/', 'a/b', true)).toBe('pfx/a/b/');
    expect(keyFor('pfx/', '', true)).toBe('pfx/');
  });

  it('rejects keys longer than 1024 encoded bytes', () => {
    // Four 255 character segments plus separators produce a 1023 byte key.
    const below = ['a'.repeat(255), 'b'.repeat(255), 'c'.repeat(255), 'd'.repeat(255)].join('/');
    expect(encoderLength(keyFor('', below))).toBe(1023);
    // Three 100 character CJK segments are 902 bytes; four exceed the limit.
    expect(() => keyFor('', Array.from({ length: 3 }, () => '报'.repeat(100)).join('/'))).not.toThrow();
    const error = failure(() => keyFor('', Array.from({ length: 4 }, () => '报'.repeat(100)).join('/')));
    expect(error.code).toBe('BAD_PATH');
  });
});

describe('assertObjectName', () => {
  it('trims and returns valid names', () => {
    expect(assertObjectName('  report.pdf  ')).toBe('report.pdf');
    expect(assertObjectName('报告')).toBe('报告');
    expect(assertObjectName('a'.repeat(255))).toHaveLength(255);
  });

  it('rejects empty, dot, separator, control and overlong names', () => {
    for (const name of ['', '   ', '.', '..', 'a/b', 'a\\b', 'a\u0000b', 'a\u001fb', 'a'.repeat(256)]) {
      const error = failure(() => assertObjectName(name));
      expect(error.status).toBe(400);
      expect(error.code).toBe('BAD_NAME');
    }
  });
});

describe('accountSegment', () => {
  it('percent encodes usernames', () => {
    expect(accountSegment('alice')).toBe('alice');
    expect(accountSegment('a b')).toBe('a%20b');
    expect(accountSegment('张三')).toBe('%E5%BC%A0%E4%B8%89');
    expect(accountSegment('a/b')).toBe('a%2Fb');
  });

  it('escapes bare dot segments so they cannot act as traversal', () => {
    expect(accountSegment('.')).toBe('%2E');
    expect(accountSegment('..')).toBe('%2E%2E');
  });
});

describe('parentRel and baseName', () => {
  it('splits relative paths at the last slash', () => {
    expect(parentRel('a/b/c')).toBe('a/b');
    expect(parentRel('a')).toBe('');
    expect(baseName('a/b/c')).toBe('c');
    expect(baseName('a')).toBe('a');
    expect(baseName('a/b/')).toBe('b');
  });

  it('normalizes before splitting', () => {
    expect(parentRel('/a//b/')).toBe('a');
    expect(baseName('/a//b/')).toBe('b');
    expect(failure(() => parentRel('a/../b')).code).toBe('BAD_PATH');
    expect(failure(() => baseName('..')).code).toBe('BAD_PATH');
  });
});
