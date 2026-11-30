import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api';

function respond(status: number, body: Record<string, unknown>): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })),
  );
}

describe('api error signals', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('signals a forced password change on 403 PASSWORD_CHANGE_REQUIRED', async () => {
    respond(403, { error: 'PASSWORD_CHANGE_REQUIRED', message: '请先修改密码。' });
    const listener = vi.fn();
    window.addEventListener('md-password-change-required', listener);
    try {
      await expect(api('/api/v1/private/entries')).rejects.toBeInstanceOf(ApiError);
    } finally {
      window.removeEventListener('md-password-change-required', listener);
    }
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps the 401 session-expired signal separate from other 403 codes', async () => {
    respond(403, { error: 'FORBIDDEN' });
    const expired = vi.fn();
    const password = vi.fn();
    window.addEventListener('md-session-expired', expired);
    window.addEventListener('md-password-change-required', password);
    try {
      await expect(api('/api/v1/admin/accounts')).rejects.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    } finally {
      window.removeEventListener('md-session-expired', expired);
      window.removeEventListener('md-password-change-required', password);
    }
    expect(expired).not.toHaveBeenCalled();
    expect(password).not.toHaveBeenCalled();
  });
});
