import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness, passwordHash, type SessionPayload } from '../../helpers/drive';

const PRIVATE_FILE = 'r2/fixtures/private.txt';

describe('drive auth', () => {
  let drive: DriveHarness;
  let owner: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    await drive.standardMounts(owner);
    await drive.uploadPrivate(owner, 'admin', 'fixtures', 'private.txt', 'private file');
  });

  afterAll(async () => {
    await drive.dispose();
  });

  it('issues a session on login and revokes only that session on logout', async () => {
    const second = await drive.login();
    expect(second).toMatch(/^md_session=/);
    expect(second).not.toBe(owner);

    const session = await (await drive.request('/api/v1/session', 200, { cookie: second })).json();
    expect(session).toMatchObject({ authenticated: true, username: 'admin', role: 'administrator' });
    expect(session.permissions).toContain('accounts:manage');

    await drive.request('/api/v1/sessions/current', 200, { method: 'DELETE', cookie: second });
    const signedOut = await (await drive.request('/api/v1/session', 200, { cookie: second })).json();
    expect(signedOut.authenticated).toBe(false);
    await drive.request('/api/v1/private/files/' + PRIVATE_FILE, 401, { cookie: second });

    await drive.request('/api/v1/private/files/' + PRIVATE_FILE, 200, { method: 'HEAD', cookie: owner });
  });

  it('protects private reads and keeps public files anonymous', async () => {
    await drive.publicBucket.put('public/fixtures/public.txt', 'public file', {
      httpMetadata: { contentType: 'text/plain' },
    });

    for (const endpoint of [
      '/api/v1/private/entries',
      '/api/v1/private/statistics',
      '/api/v1/private/readme',
      '/api/v1/shares',
      '/api/v1/publish-jobs',
    ]) {
      const denied = await drive.request(endpoint, 401);
      expect(denied.headers.get('cache-control')).toMatch(/no-store/);
    }
    await drive.request('/api/v1/private/files/' + PRIVATE_FILE, 401, { method: 'HEAD' });

    const authorized = await drive.request('/api/v1/private/files/' + PRIVATE_FILE, 200, { cookie: owner });
    expect(await authorized.text()).toBe('private file');
    expect(authorized.headers.get('cache-control')).toMatch(/no-store/);

    const published = await drive.request('/api/v1/public/files/r2/fixtures/public.txt', 200);
    expect(await published.text()).toBe('public file');
  });

  it('treats malformed session cookies as signed out', async () => {
    const response = await drive.request('/api/v1/session', 200, { cookie: 'md_session=a.b' });
    expect((await response.json()).authenticated).toBe(false);

    // A correctly shaped token with a broken signature is rejected too.
    const payload: SessionPayload = {
      typ: 'session-v3',
      id: 'forged',
      sub: 'owner',
      exp: Math.floor(Date.now() / 1000) + 60,
    };
    const forged = drive.sessionCookie(payload).slice(0, -4) + 'AAAA';
    const forgedSession = await drive.request('/api/v1/session', 200, { cookie: forged });
    expect((await forgedSession.json()).authenticated).toBe(false);
  });

  it('allows a WebAuthn challenge to be consumed only once', async () => {
    const optionsResponse = await drive.request('/api/v1/account/passkeys/challenges', 200, {
      method: 'POST',
      cookie: owner,
    });
    const challengeCookie = optionsResponse.headers.get('set-cookie')!.split(';', 1)[0]!;
    expect(challengeCookie).toContain('md_chal=');

    const body = {
      id: 'not-a-real-credential',
      response: {
        clientDataJSON: Buffer.from('{}').toString('base64url'),
        attestationObject: Buffer.from('a').toString('base64url'),
      },
    };
    const first = await drive.request('/api/v1/account/passkeys/registrations', 400, {
      method: 'POST',
      cookie: `${owner}; ${challengeCookie}`,
      data: body,
    });
    expect((await first.json()).error).toBeTruthy();
    const second = await drive.request('/api/v1/account/passkeys/registrations', 401, {
      method: 'POST',
      cookie: `${owner}; ${challengeCookie}`,
      data: body,
    });
    expect((await second.json()).error).toBe('CHALLENGE_REUSED');
  });

  it('upgrades a legacy password hash after a successful login without touching sessions or the password-change flag', async () => {
    const username = 'legacy-user';
    const password = 'legacy-password-1';
    const seeded = await drive.seedSession({
      id: 'legacy-user',
      username,
      role: 'member',
      passwordHash: passwordHash(password),
      mustChangePassword: false,
    });
    expect((await drive.accountHash(username)).hash).toContain(':10000:');

    const cookie = await drive.login(username, password);
    const upgraded = await drive.accountHash(username);
    expect(upgraded.hash).toMatch(/^pbkdf2-sha256:100000:/);
    expect(upgraded.mustChangePassword).toBe(false);

    // The session created by the upgrading login is still valid.
    const session = await (await drive.request('/api/v1/session', 200, { cookie })).json();
    expect(session.authenticated).toBe(true);
    // Other sessions are not revoked by the opportunistic rehash.
    expect((await (await drive.request('/api/v1/session', 200, { cookie: seeded.cookie })).json()).authenticated).toBe(true);
  });

  it('rejects wrong passwords with INVALID_CREDENTIALS and disabled accounts with ACCOUNT_DISABLED', async () => {
    const wrong = await drive.request('/api/v1/sessions', 401, {
      method: 'POST',
      data: { username: 'admin', password: 'definitely-wrong' },
    });
    expect((await wrong.json()).error).toBe('INVALID_CREDENTIALS');

    const invite = await (await drive.request('/api/v1/admin/invites', 201, { method: 'POST', cookie: owner, data: {} })).json();
    const memberPassword = 'blocked-password-1';
    const join = await drive.request('/api/v1/accounts', 201, {
      method: 'POST',
      data: { code: invite.code, username: 'blocked', password: memberPassword },
    });
    const memberCookie = join.headers.get('set-cookie')!.split(';', 1)[0]!;
    expect((await (await drive.request('/api/v1/session', 200, { cookie: memberCookie })).json()).authenticated).toBe(true);

    const accounts = await (await drive.request('/api/v1/admin/accounts', 200, { cookie: owner })).json();
    const member = accounts.accounts.find((account: { username: string }) => account.username === 'blocked');
    expect(member).toBeTruthy();

    await drive.request(`/api/v1/admin/accounts/${member.id}/status`, 200, { method: 'PUT', cookie: owner, data: { status: 'disabled' } });
    const disabledLogin = await drive.request('/api/v1/sessions', 403, {
      method: 'POST',
      data: { username: 'blocked', password: memberPassword },
    });
    expect((await disabledLogin.json()).error).toBe('ACCOUNT_DISABLED');
    // A wrong password on a disabled account still looks like a normal bad login.
    const disabledWrongPassword = await drive.request('/api/v1/sessions', 401, {
      method: 'POST',
      data: { username: 'blocked', password: 'definitely-wrong' },
    });
    expect((await disabledWrongPassword.json()).error).toBe('INVALID_CREDENTIALS');

    const disabledSession = await (await drive.request('/api/v1/session', 200, { cookie: memberCookie })).json();
    expect(disabledSession.authenticated).toBe(false);
    expect(disabledSession.accountDisabled).toBe(true);
    const bannedAccess = await drive.request('/api/v1/private/files/' + PRIVATE_FILE, 403, { cookie: memberCookie });
    expect((await bannedAccess.json()).error).toBe('ACCOUNT_DISABLED');
    // Anonymous callers keep their plain 401.
    await drive.request('/api/v1/private/files/' + PRIVATE_FILE, 401);

    await drive.request(`/api/v1/admin/accounts/${member.id}/status`, 200, { method: 'PUT', cookie: owner, data: { status: 'active' } });
    const enabledLogin = await drive.request('/api/v1/sessions', 200, {
      method: 'POST',
      data: { username: 'blocked', password: memberPassword },
    });
    expect(enabledLogin.headers.get('set-cookie')).toContain('md_session=');
  });

  it('requires an allowed Origin for writes but not for read-only browser GETs', async () => {
    const missingOrigin = await drive.request('/api/v1/sessions', 403, {
      origin: null,
      method: 'POST',
      data: { username: 'admin', password: drive.password },
    });
    expect((await missingOrigin.json()).error).toBe('ORIGIN_REQUIRED');

    const wrongOrigin = await drive.request('/api/v1/sessions', 403, {
      origin: 'https://evil.example',
      method: 'POST',
      data: { username: 'admin', password: drive.password },
    });
    expect((await wrongOrigin.json()).error).toBe('ORIGIN_NOT_ALLOWED');

    // Private writes assert Origin before authentication.
    const privateWrite = await drive.request('/api/v1/private/directories', 403, {
      origin: null,
      method: 'POST',
      data: { path: 'r2', name: 'nope' },
    });
    expect((await privateWrite.json()).error).toBe('ORIGIN_REQUIRED');

    const logoutWithoutOrigin = await drive.request('/api/v1/sessions/current', 403, {
      origin: null,
      method: 'DELETE',
      cookie: owner,
    });
    expect((await logoutWithoutOrigin.json()).error).toBe('ORIGIN_REQUIRED');
    // The rejected logout must not revoke the session.
    await drive.request('/api/v1/private/files/' + PRIVATE_FILE, 200, { method: 'HEAD', cookie: owner });

    const browserList = await drive.request('/api/v1/admin/accounts', 200, { origin: null, cookie: owner });
    expect(browserList.status).toBe(200);
  });

  it('rejects password hashes above the runtime PBKDF2 limit without failing the request', async () => {
    const username = 'unsupported-hash-user';
    const password = 'unsupported-hash-password-1';
    await drive.seedSession({
      id: 'unsupported-hash-user',
      username,
      role: 'member',
      passwordHash: passwordHash(password, 210_000),
      mustChangePassword: false,
    });

    const response = await drive.request('/api/v1/sessions', 401, {
      method: 'POST',
      data: { username, password },
    });
    expect((await response.json()).error).toBe('INVALID_CREDENTIALS');
  });

  it.each([10_000, 210_000])('recovers an administrator hash with %i iterations from the supported bootstrap hash', async (iterations) => {
    await drive.seedSession({
      id: 'owner',
      username: 'admin',
      role: 'administrator',
      passwordHash: passwordHash('old-admin-password-1', iterations),
      mustChangePassword: false,
    });
    await drive.restartDriveState();

    const cookie = await drive.login();
    const session = await (await drive.request('/api/v1/session', 200, { cookie })).json();
    expect(session.authenticated).toBe(true);
    expect((await drive.accountHash('admin')).hash).toMatch(/^pbkdf2-sha256:100000:/);
  });

  it('returns 429 with Retry-After after repeated login attempts from one address', async () => {
    const ip = '198.51.100.7';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const response = await drive.request('/api/v1/sessions', 401, {
        method: 'POST',
        ip,
        data: { username: 'admin', password: 'wrong-password' },
      });
      expect((await response.json()).error).toBe('INVALID_CREDENTIALS');
    }

    const limited = await drive.request('/api/v1/sessions', 429, {
      method: 'POST',
      ip,
      data: { username: 'admin', password: 'wrong-password' },
    });
    expect((await limited.json()).error).toBe('RATE_LIMITED');
    expect(limited.headers.get('retry-after')).toBe('60');

    // A different address and account are unaffected by the window.
    await drive.seedSession({
      id: 'rate-limit-user',
      username: 'rate-limit-user',
      role: 'member',
      passwordHash: passwordHash(drive.password),
      mustChangePassword: false,
    });
    const otherIp = await drive.request('/api/v1/sessions', 200, {
      method: 'POST',
      ip: '198.51.100.8',
      data: { username: 'rate-limit-user', password: drive.password },
    });
    expect(otherIp.headers.get('set-cookie')).toContain('md_session=');
  });
});
