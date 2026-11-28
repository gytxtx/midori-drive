import { describe, expect, it } from 'vitest';
import { ApiError } from '../../../web/src/api';
import { errorMessage } from '../../../web/src/errors';

describe('errorMessage', () => {
  it('maps known API codes to localized messages', () => {
    expect(errorMessage(new ApiError(404, 'FILE_NOT_FOUND'), 'fallback')).toBe('文件不存在或已被删除。');
    expect(errorMessage(new ApiError(409, 'ALREADY_EXISTS'), 'fallback')).toBe('同名文件或文件夹已存在。');
    expect(errorMessage(new ApiError(401, 'UNAUTHORIZED'), 'fallback')).toBe('登录状态已失效，请重新登录。');
    expect(errorMessage(new ApiError(429, 'RATE_LIMITED'), 'fallback')).toBe('操作过于频繁，请稍后重试。');
  });

  it('prefers the localized message even when the server sends one', () => {
    expect(errorMessage(new ApiError(404, 'FILE_NOT_FOUND', 'custom server text'), 'fallback')).toBe(
      '文件不存在或已被删除。',
    );
  });

  it('uses an unmapped code message unless it merely repeats the code', () => {
    expect(errorMessage(new ApiError(400, 'SOME_NEW_CODE', '服务器补充说明'), 'fallback')).toBe(
      '服务器补充说明',
    );
    expect(errorMessage(new ApiError(400, 'SOME_NEW_CODE'), 'fallback')).toBe('fallback');
    expect(errorMessage(new ApiError(400, 'SOME_NEW_CODE', 'SOME_NEW_CODE'), 'fallback')).toBe('fallback');
  });

  it('treats an empty message as missing', () => {
    expect(errorMessage(new ApiError(400, 'SOME_NEW_CODE', ''), 'fallback')).toBe('fallback');
  });

  it('falls back to the message of generic errors', () => {
    expect(errorMessage(new Error('网络错误'), 'fallback')).toBe('网络错误');
    expect(errorMessage(new Error(''), 'fallback')).toBe('fallback');
  });

  it('returns the fallback for non-Error throwables', () => {
    expect(errorMessage('boom', 'fallback')).toBe('fallback');
    expect(errorMessage(undefined, 'fallback')).toBe('fallback');
    expect(errorMessage({ code: 'FILE_NOT_FOUND' }, 'fallback')).toBe('fallback');
  });

  it('does not leak unknown codes when the fallback is the only text', () => {
    const error = new ApiError(500, 'INTERNAL_ERROR');
    expect(errorMessage(error, '请重试')).toBe('服务器处理失败，请稍后重试。');
  });
});
