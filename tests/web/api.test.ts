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

  it('signals an account ban on 403 ACCOUNT_DISABLED without reusing the expiry signal', async () => {
    respond(403, { error: 'ACCOUNT_DISABLED', message: '账号已被禁用，请联系管理员。' });
    const disabled = vi.fn();
    const expired = vi.fn();
    window.addEventListener('md-account-disabled', disabled);
    window.addEventListener('md-session-expired', expired);
    try {
      await expect(api('/api/v1/private/entries')).rejects.toMatchObject({ status: 403, code: 'ACCOUNT_DISABLED' });
    } finally {
      window.removeEventListener('md-account-disabled', disabled);
      window.removeEventListener('md-session-expired', expired);
    }
    expect(disabled).toHaveBeenCalledTimes(1);
    expect(expired).not.toHaveBeenCalled();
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
