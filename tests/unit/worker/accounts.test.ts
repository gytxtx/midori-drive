import { describe, expect, it } from 'vitest';
import {
  ADMIN_ACCOUNT_ID,
  assertDisplayName,
  assertPassword,
  assertQuotaBytes,
  assertUsername,
  normalizeUsername,
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  quotaExceeded,
} from '../../../worker/accounts';
import { HttpError } from '../../../worker/http';

function failure(run: () => unknown): HttpError {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error('expected an HttpError to be thrown');
}

describe('account constants', () => {
  it('pins the administrator account id and password bounds', () => {
    expect(ADMIN_ACCOUNT_ID).toBe('owner');
    expect(PASSWORD_MIN_LENGTH).toBe(10);
    expect(PASSWORD_MAX_LENGTH).toBe(128);
  });
});

describe('normalizeUsername', () => {
  it('trims, lowercases and coerces nullish input', () => {
    expect(normalizeUsername('  Alice  ')).toBe('alice');
    expect(normalizeUsername('张三')).toBe('张三');
    expect(normalizeUsername(undefined as unknown as string)).toBe('');
    expect(normalizeUsername(null as unknown as string)).toBe('');
  });
});

describe('assertUsername', () => {
  it('accepts 3 to 32 characters and normalizes them', () => {
    expect(assertUsername('  Alice ')).toBe('alice');
    expect(assertUsername('abc')).toBe('abc');
    expect(assertUsername('a'.repeat(32))).toHaveLength(32);
    expect(assertUsername('张三丰')).toBe('张三丰');
    expect(assertUsername('ÄBC')).toBe('äbc');
  });

  it('rejects names shorter than 3 or longer than 32 characters', () => {
    for (const name of ['ab', 'a'.repeat(33)]) {
      const error = failure(() => assertUsername(name));
      expect(error.status).toBe(400);
      expect(error.code).toBe('BAD_USERNAME');
    }
  });

  it('rejects whitespace, slashes, dot segments and control characters', () => {
    for (const name of ['a b', ' a b ', 'a/b', 'a\\b', '.', '..', 'ab\u0000c', 'ab\nc']) {
      expect(failure(() => assertUsername(name)).code).toBe('BAD_USERNAME');
    }
  });
});

describe('assertPassword', () => {
  it('accepts the inclusive length bounds and counts UTF-16 code units', () => {
    expect(assertPassword('a'.repeat(PASSWORD_MIN_LENGTH))).toHaveLength(PASSWORD_MIN_LENGTH);
    expect(assertPassword('a'.repeat(PASSWORD_MAX_LENGTH))).toHaveLength(PASSWORD_MAX_LENGTH);
    expect(assertPassword('密'.repeat(10))).toHaveLength(10);
  });

  it('rejects short and long passwords', () => {
    for (const password of ['a'.repeat(PASSWORD_MIN_LENGTH - 1), 'a'.repeat(PASSWORD_MAX_LENGTH + 1)]) {
      const error = failure(() => assertPassword(password));
      expect(error.status).toBe(400);
      expect(error.code).toBe('BAD_PASSWORD');
    }
  });

  it('does not trim or otherwise alter the password', () => {
    const password = `  ${'a'.repeat(8)}  `;
    expect(assertPassword(password)).toBe(password);
  });
});

describe('assertDisplayName', () => {
  it('returns null for missing or blank values and trims valid names', () => {
    expect(assertDisplayName(undefined)).toBeNull();
    expect(assertDisplayName(null as unknown as string)).toBeNull();
    expect(assertDisplayName('')).toBeNull();
    expect(assertDisplayName('   ')).toBeNull();
    expect(assertDisplayName('  张三  ')).toBe('张三');
  });

  it('rejects names over 40 characters or with control characters', () => {
    for (const value of ['a'.repeat(41), 'a\u0000b', 'a\nb']) {
      const error = failure(() => assertDisplayName(value));
      expect(error.status).toBe(400);
      expect(error.code).toBe('BAD_DISPLAY_NAME');
    }
    expect(assertDisplayName('a'.repeat(40))).toHaveLength(40);
  });
});

describe('assertQuotaBytes', () => {
  it('accepts null and non-negative safe integers', () => {
    expect(assertQuotaBytes(null)).toBeNull();
    expect(assertQuotaBytes(0)).toBe(0);
    expect(assertQuotaBytes(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER);
  });

  it('rejects negative, fractional, unsafe and non-numeric values', () => {
    for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '10', {}, undefined]) {
      const error = failure(() => assertQuotaBytes(value));
      expect(error.status).toBe(400);
      expect(error.code).toBe('BAD_QUOTA');
    }
  });
});

describe('quotaExceeded', () => {
  it('builds a 409 QUOTA_EXCEEDED error with a localized message', () => {
    const error = quotaExceeded();
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(409);
    expect(error.code).toBe('QUOTA_EXCEEDED');
    expect(error.message).not.toBe('QUOTA_EXCEEDED');
  });
});
