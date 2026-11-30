import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

interface JoinedMember {
  cookie: string;
  id: string;
  username: string;
  password: string;
}

describe('drive accounts', () => {
  let drive: DriveHarness;
  let owner: string;

  async function invite(): Promise<{ id: string; code: string }> {
    return (await drive.request('/api/v1/admin/invites', 201, { method: 'POST', cookie: owner, data: {} })).json();
  }

  async function join(username: string, password: string, displayName?: string): Promise<JoinedMember> {
    const code = await invite();
    const response = await drive.request('/api/v1/accounts', 201, {
      method: 'POST',
      data: { code: code.code, username, password, ...(displayName ? { displayName } : {}) },
    });
    const body = await response.json();
    return {
      cookie: response.headers.get('set-cookie')!.split(';', 1)[0]!,
      id: body.id,
      username,
      password,
    };
  }

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    await drive.standardMounts(owner);
    await drive.uploadPrivate(owner, 'admin', 'fixtures', 'private.txt', 'private file');
  });

  afterAll(async () => {
    await drive.dispose();
  });

  it('creates members through single-use invitations only', async () => {
    const code = await invite();
    expect(code.code).toBeTruthy();

    const response = await drive.request('/api/v1/accounts', 201, {
      method: 'POST',
      data: { code: code.code, username: 'invitee', password: 'invitee-password-1', displayName: '新成员' },
    });
    const joined = await response.json();
    expect(joined).toMatchObject({ username: 'invitee', role: 'member', mustChangePassword: false });
    const cookie = response.headers.get('set-cookie')!.split(';', 1)[0]!;
    expect(cookie).toMatch(/^md_session=/);

    const session = await (await drive.request('/api/v1/session', 200, { cookie })).json();
    expect(session).toMatchObject({ authenticated: true, username: 'invitee', displayName: '新成员', role: 'member' });

    const reused = await drive.request('/api/v1/accounts', 400, {
      method: 'POST',
      data: { code: code.code, username: 'invitee-two', password: 'invitee-password-2' },
    });
    expect((await reused.json()).error).toBe('INVITE_INVALID');

    const revoked = await invite();
    await drive.request(`/api/v1/admin/invites/${revoked.id}`, 200, { method: 'DELETE', cookie: owner, data: undefined });
    const revokedJoin = await drive.request('/api/v1/accounts', 400, {
      method: 'POST',
      data: { code: revoked.code, username: 'invitee-three', password: 'invitee-password-3' },
    });
    expect((await revokedJoin.json()).error).toBe('INVITE_INVALID');

    const accounts = await (await drive.request('/api/v1/admin/accounts', 200, { cookie: owner })).json();
    const { invites } = await (await drive.request('/api/v1/admin/invites', 200, { cookie: owner })).json();
    expect(invites.some((entry: { id: string; usedBy: string }) => entry.id === code.id && entry.usedBy === joined.id)).toBe(true);
  });

  it('isolates member trees and keeps administrator APIs out of reach', async () => {
    const member = await join('reader', 'reader-password-1');
    const session = await (await drive.request('/api/v1/session', 200, { cookie: member.cookie })).json();
    expect(session.permissions).toEqual([
      'private:read',
      'private:upload',
      'private:manage',
      'shares:manage',
      'passkeys:manage',
      'shortcuts:manage',
    ]);
    expect(session.passkeys).toEqual([]);

    // The owner's tree is invisible to the member, and impersonation is denied.
    expect(
      (await (await drive.request('/api/v1/private/entries?path=r2/fixtures', 200, { cookie: member.cookie })).json()).entries,
    ).toEqual([]);
    await drive.request('/api/v1/private/files/r2/fixtures/private.txt', 404, { cookie: member.cookie, method: 'HEAD' });
    await drive.request('/api/v1/private/files/r2/fixtures/private.txt?account=owner', 403, { cookie: member.cookie, method: 'HEAD' });

    await drive.uploadPrivate(member.cookie, 'reader', 'fixtures', 'member.txt', 'member file');
    const memberList = await (await drive.request('/api/v1/private/entries?path=r2/fixtures', 200, { cookie: member.cookie })).json();
    expect(memberList.entries.map(({ name }: { name: string }) => name)).toEqual(['member.txt']);

    const ownerList = await (await drive.request('/api/v1/private/entries?path=r2/fixtures', 200, { cookie: owner })).json();
    expect(ownerList.entries.some(({ name }: { name: string }) => name === 'member.txt')).toBe(false);

    // Administrators can operate on a member's tree only when they ask for it.
    const adminView = await (
      await drive.request(`/api/v1/private/entries?path=r2/fixtures&account=${member.id}`, 200, { cookie: owner })
    ).json();
    expect(adminView.entries.map(({ name }: { name: string }) => name)).toEqual(['member.txt']);
    const adminRead = await drive.request(`/api/v1/private/files/r2/fixtures/member.txt?account=${member.id}`, 200, { cookie: owner });
    expect(await adminRead.text()).toBe('member file');

    const searchPaths = async (path: string, cookie: string): Promise<string[]> =>
      (await (await drive.request(path, 200, { cookie })).json()).files.map(({ path: resultPath }: { path: string }) => resultPath);
    expect(await searchPaths('/api/v1/private/search?q=MEMBER', member.cookie)).toEqual(['r2/fixtures/member.txt']);
    expect(await searchPaths('/api/v1/private/search?q=MEMBER', owner)).toEqual([]);
    expect(await searchPaths(`/api/v1/private/search?q=MEMBER&account=${member.id}`, owner)).toEqual(['r2/fixtures/member.txt']);
    await drive.request(`/api/v1/private/search?q=MEMBER&account=owner`, 403, { cookie: member.cookie });

    for (const [method, endpoint] of [
      ['GET', '/api/v1/publish-jobs'],
      ['POST', '/api/v1/publish-jobs'],
      ['GET', '/api/v1/admin/storage'],
      ['POST', '/api/v1/admin/storage/backends'],
      ['GET', '/api/v1/admin/accounts'],
      ['POST', '/api/v1/admin/invites'],
    ]) {
      await drive.request(endpoint, 403, { method, cookie: member.cookie });
    }

    await drive.request('/api/v1/sessions/current', 200, { method: 'DELETE', cookie: member.cookie });
    await drive.request('/api/v1/private/entries', 401, { cookie: member.cookie });
  });

  it('resets passwords, forces a change and revokes old sessions', async () => {
    const member = await join('reset', 'reset-password-1');
    const reset = await (
      await drive.request(`/api/v1/admin/accounts/${member.id}/password-resets`, 200, { method: 'POST', cookie: owner, data: {} })
    ).json();
    expect(reset.password).toBeTruthy();

    expect((await (await drive.request('/api/v1/session', 200, { cookie: member.cookie })).json()).authenticated).toBe(false);
    await drive.request('/api/v1/sessions', 401, {
      method: 'POST',
      data: { username: member.username, password: member.password },
    });

    const tempLogin = await drive.request('/api/v1/sessions', 200, {
      method: 'POST',
      data: { username: member.username, password: reset.password },
    });
    const tempCookie = tempLogin.headers.get('set-cookie')!.split(';', 1)[0]!;
    const forced = await (await drive.request('/api/v1/session', 200, { cookie: tempCookie })).json();
    expect(forced.mustChangePassword).toBe(true);

    // Until the temporary password is replaced, only account self-service is reachable.
    const blockedRead = await drive.request('/api/v1/private/entries', 403, { cookie: tempCookie });
    expect(await blockedRead.json()).toMatchObject({ error: 'PASSWORD_CHANGE_REQUIRED' });
    const blockedPasskey = await drive.request('/api/v1/account/passkeys/challenges', 403, {
      method: 'POST',
      cookie: tempCookie,
    });
    expect(await blockedPasskey.json()).toMatchObject({ error: 'PASSWORD_CHANGE_REQUIRED' });
    await drive.request('/api/v1/account', 200, {
      method: 'PUT',
      cookie: tempCookie,
      data: { displayName: '临时成员' },
    });
    await drive.request('/api/v1/account/sessions', 200, { method: 'DELETE', cookie: tempCookie });

    const wrongCurrent = await drive.request('/api/v1/account/password', 403, {
      method: 'PUT',
      cookie: tempCookie,
      data: { currentPassword: 'not-the-password', newPassword: 'reset-password-2' },
    });
    expect((await wrongCurrent.json()).error).toBe('WRONG_PASSWORD');

    const nextPassword = 'reset-password-2';
    await drive.request('/api/v1/account/password', 200, {
      method: 'PUT',
      cookie: tempCookie,
      data: { currentPassword: reset.password, newPassword: nextPassword },
    });
    await drive.request('/api/v1/private/entries', 200, { cookie: tempCookie });
    expect((await (await drive.request('/api/v1/session', 200, { cookie: tempCookie })).json()).mustChangePassword).toBe(false);
    await drive.request('/api/v1/sessions', 401, {
      method: 'POST',
      data: { username: member.username, password: reset.password },
    });
    const relogin = await drive.request('/api/v1/sessions', 200, {
      method: 'POST',
      data: { username: member.username, password: nextPassword },
    });
    expect(relogin.headers.get('set-cookie')).toContain('md_session=');
  });

  it('disables, enables and promotes accounts while protecting the last administrator', async () => {
    const lastAdmin = await drive.request('/api/v1/admin/accounts/owner/status', 409, {
      method: 'PUT',
      cookie: owner,
      data: { status: 'disabled' },
    });
    expect((await lastAdmin.json()).error).toBe('LAST_ADMIN');
    const lastAdminRole = await drive.request('/api/v1/admin/accounts/owner/role', 409, {
      method: 'PUT',
      cookie: owner,
      data: { role: 'member' },
    });
    expect((await lastAdminRole.json()).error).toBe('LAST_ADMIN');

    const member = await join('managed', 'managed-password-1');
    await drive.request(`/api/v1/admin/accounts/${member.id}/status`, 200, { method: 'PUT', cookie: owner, data: { status: 'disabled' } });
    expect((await (await drive.request('/api/v1/session', 200, { cookie: member.cookie })).json()).authenticated).toBe(false);
    const disabledLogin = await drive.request('/api/v1/sessions', 403, {
      method: 'POST',
      data: { username: member.username, password: member.password },
    });
    expect((await disabledLogin.json()).error).toBe('ACCOUNT_DISABLED');

    await drive.request(`/api/v1/admin/accounts/${member.id}/status`, 200, { method: 'PUT', cookie: owner, data: { status: 'active' } });
    const relogin = await drive.request('/api/v1/sessions', 200, {
      method: 'POST',
      data: { username: member.username, password: member.password },
    });
    const cookie = relogin.headers.get('set-cookie')!.split(';', 1)[0]!;

    const promote = await (
      await drive.request(`/api/v1/admin/accounts/${member.id}/role`, 200, {
        method: 'PUT',
        cookie: owner,
        data: { role: 'administrator' },
      })
    ).json();
    expect(promote.ok).toBe(true);
    expect((await (await drive.request('/api/v1/session', 200, { cookie })).json()).role).toBe('administrator');

    const demote = await (
      await drive.request(`/api/v1/admin/accounts/${member.id}/role`, 200, {
        method: 'PUT',
        cookie: owner,
        data: { role: 'member' },
      })
    ).json();
    expect(demote.ok).toBe(true);
    expect((await (await drive.request('/api/v1/session', 200, { cookie })).json()).role).toBe('member');
  });

  it('enforces persisted per-account quotas on uploads, overwrites and imports', async () => {
    const member = await join('quota', 'quota-password-1');
    const accountPath = `/api/v1/admin/accounts/${member.id}`;
    const detail = async () => (await drive.request(accountPath, 200, { cookie: owner })).json();
    const setQuota = async (quotaBytes: unknown) => {
      const response = await drive.request(`${accountPath}/quota`, 200, {
        method: 'PUT',
        cookie: owner,
        data: { quotaBytes },
      });
      expect(await response.json()).toEqual({ quotaBytes });
    };

    expect((await detail()).quotaBytes).toBeNull();
    await drive.request(`${accountPath}/quota`, 403, { method: 'PUT', cookie: member.cookie, data: { quotaBytes: 7 } });
    for (const quotaBytes of [undefined, -1, 0.5, '7', Number.MAX_SAFE_INTEGER + 1]) {
      const invalid = await drive.request(`${accountPath}/quota`, 400, {
        method: 'PUT',
        cookie: owner,
        data: { quotaBytes },
      });
      expect((await invalid.json()).error).toBe('BAD_QUOTA');
    }

    await setQuota(7);
    await drive.restartDriveState();
    const listing = await (await drive.request('/api/v1/admin/accounts', 200, { cookie: owner })).json();
    expect(listing.accounts.find(({ id }: { id: string }) => id === member.id).quotaBytes).toBe(7);

    const tooBig = await drive.request(`/api/v1/private/uploads?account=${member.id}`, 409, {
      method: 'POST',
      cookie: owner,
      data: { path: 'r2', name: 'too-big.txt', size: 8 },
    });
    expect((await tooBig.json()).error).toBe('QUOTA_EXCEEDED');

    // Two uploads race for the remaining quota; exactly one may win.
    const first = await drive.prepareUpload(member.cookie, '', 'first.txt', '1234');
    const second = await drive.prepareUpload(member.cookie, '', 'second.txt', '5678');
    const results = await Promise.all([
      drive.finishUpload(member.cookie, first, [200, 409]),
      drive.finishUpload(member.cookie, second, [200, 409]),
    ]);
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect((await detail()).usage).toEqual({ bytes: 4, files: 1 });

    // Overwrites with fewer bytes are allowed even when the quota is full.
    await setQuota(0);
    const winner = results.findIndex(({ status }) => status === 200);
    const winnerPath = (await results[winner]!.json()).path as string;
    const name = winnerPath.split('/').at(-1)!;
    await drive.uploadPrivate(member.cookie, member.username, '', name, '12', true);
    expect((await detail()).usage).toEqual({ bytes: 2, files: 1 });

    // Imports are transactional: an over-quota batch is rejected as a whole.
    await drive.privateBucket.put(`uploads/${member.username}/import/a.txt`, 'abc', {
      httpMetadata: { contentType: 'text/plain' },
    });
    await drive.privateBucket.put(`uploads/${member.username}/import/b.txt`, 'abc', {
      httpMetadata: { contentType: 'text/plain' },
    });
    const mount = (await drive.storageSnapshot(owner)).mounts.find(({ space, name }) => space === 'private' && name === 'r2')!;
    const importPath = `/api/v1/admin/storage/mounts/${mount.id}/imports`;
    await setQuota(7);
    const rejected = await drive.request(importPath, 409, { method: 'POST', cookie: owner, data: { accountId: member.id } });
    expect((await rejected.json()).error).toBe('QUOTA_EXCEEDED');
    expect((await detail()).usage).toEqual({ bytes: 2, files: 1 });

    await setQuota(8);
    const imported = await drive.request(importPath, 200, { method: 'POST', cookie: owner, data: { accountId: member.id } });
    expect((await imported.json()).imported).toBe(2);
    expect((await detail()).usage).toEqual({ bytes: 8, files: 3 });
  });

  it('rate limits password changes by address and by account', async () => {
    const member = await join('pw-ip', 'pw-ip-password-1');
    const attempt = (cookie: string, ip: string) =>
      drive.request('/api/v1/account/password', 403, {
        method: 'PUT',
        ip,
        cookie,
        data: { currentPassword: 'wrong-password', newPassword: 'next-password-1' },
      });

    const ip = '203.0.113.10';
    for (let index = 0; index < 5; index += 1) {
      expect((await (await attempt(member.cookie, ip)).json()).error).toBe('WRONG_PASSWORD');
    }
    const ipLimited = await drive.request('/api/v1/account/password', 429, {
      method: 'PUT',
      ip,
      cookie: member.cookie,
      data: { currentPassword: 'wrong-password', newPassword: 'next-password-1' },
    });
    expect((await ipLimited.json()).error).toBe('RATE_LIMITED');
    expect(ipLimited.headers.get('retry-after')).toBe('60');

    // A different account is limited separately; distinct addresses skip the IP key.
    const other = await join('pw-account', 'pw-account-password-1');
    for (let index = 0; index < 10; index += 1) {
      await attempt(other.cookie, `198.18.0.${index + 1}`);
    }
    const accountLimited = await drive.request('/api/v1/account/password', 429, {
      method: 'PUT',
      ip: '198.18.0.200',
      cookie: other.cookie,
      data: { currentPassword: 'wrong-password', newPassword: 'next-password-1' },
    });
    expect((await accountLimited.json()).error).toBe('RATE_LIMITED');
    // PBKDF2 is intentionally expensive (100k iterations), and this case
    // performs fifteen failed verifications; the default 5s budget only holds
    // when the file runs alone.
  }, 30_000);
});
