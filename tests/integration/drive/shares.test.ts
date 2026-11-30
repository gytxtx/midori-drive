import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

type ShareView = { id: string; views: number; status: string };

async function shareViews(drive: DriveHarness, cookie: string): Promise<ShareView[]> {
  const { shares } = (await (await drive.request('/api/v1/shares', 200, { cookie })).json()) as { shares: ShareView[] };
  return shares;
}

describe('drive shares', () => {
  let drive: DriveHarness;
  let owner: string;
  let shareId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    await drive.standardMounts(owner);
    await drive.uploadPrivate(owner, 'admin', 'fixtures', 'shared.txt', 'shared file');
    shareId = await drive.createShare('r2/fixtures/shared.txt');
  });

  afterAll(async () => {
    await drive.dispose();
  });

  it('counts at most one view per address and share inside the dedupe window', async () => {
    const ip = '203.0.113.20';
    await drive.request(`/api/v1/shares/${shareId}`, 200, { ip });
    await drive.request(`/api/v1/shares/${shareId}`, 200, { ip });

    let views = (await shareViews(drive, owner)).find((share) => share.id === shareId)?.views;
    expect(views).toBe(1);

    await drive.request(`/api/v1/shares/${shareId}`, 200, { ip: '203.0.113.21' });
    views = (await shareViews(drive, owner)).find((share) => share.id === shareId)?.views;
    expect(views).toBe(2);
  });

  it('keeps a protected directory link on move and rename, while excluding a file moved out of the subtree', async () => {
    const file = await drive.uploadPrivate(owner, 'admin', 'folder-link/nested', 'shared.txt', 'shared contents');
    await drive.uploadPrivate(owner, 'admin', 'folder-link/nested', 'remaining.txt', 'still shared');
    await drive.uploadPrivate(owner, 'admin', 'folder-link-target', 'private.txt', 'outside the share');
    const created = await drive.request('/api/v1/shares', 201, {
      method: 'POST',
      cookie: owner,
      data: { kind: 'directory', path: 'r2/folder-link', days: 1, password: 'open-sesame' },
    });
    const link = await created.json();
    expect(link).toMatchObject({ kind: 'directory', passwordProtected: true });
    expect(link.expiresAt - link.createdAt).toBe(86_400_000);
    const url = `/api/v1/shares/${link.id}`;
    const download = `${url}/content?path=nested%2Fshared.txt`;
    await drive.request(url, 401);
    await drive.request(`${url}/entries?path=nested`, 401);
    await drive.request(download, 401);
    const unlocked = await drive.request(`${url}/unlock`, 200, { method: 'POST', data: { password: 'open-sesame' } });
    const cookie = unlocked.headers.get('set-cookie')!.split(';', 1)[0];
    expect(await (await drive.request(url, 200, { cookie })).json()).toEqual({ directory: { name: 'folder-link' } });
    expect(await (await drive.request(download, 200, { cookie })).text()).toBe('shared contents');

    await drive.request('/api/v1/private/moves', 200, {
      method: 'POST',
      cookie: owner,
      data: { folder: 'r2/folder-link-target', directory: { path: 'r2/folder-link', name: 'renamed' } },
    });
    await drive.restartDriveState();
    expect(await (await drive.request(url, 200, { cookie })).json()).toEqual({ directory: { name: 'renamed' } });
    expect(await (await drive.request(download, 200, { cookie })).text()).toBe('shared contents');
    await drive.request(`${url}/content?path=..%2Fprivate.txt`, 400, { cookie });
    await drive.request('/api/v1/private/moves', 200, {
      method: 'POST',
      cookie: owner,
      data: {
        folder: 'r2/folder-link-target',
        files: [{ path: 'r2/folder-link-target/renamed/nested/shared.txt', version: file?.version }],
      },
    });
    await drive.request(download, 404, { cookie });
    await drive.request(`${url}/content?path=shared.txt`, 404, { cookie });
    expect(await (await drive.request(`${url}/entries?path=nested`, 200, { cookie })).json()).toMatchObject({
      entries: [{ type: 'file', name: 'remaining.txt' }],
    });
    await drive.request(url, 200, { method: 'DELETE', cookie: owner });
    await drive.request(`${url}/entries`, 404, { cookie });
    await drive.request(`${url}/content?path=nested%2Fremaining.txt`, 404, { cookie });
  });

  it('does not grant an old link access to a new directory at the same path', async () => {
    const path = 'r2/recreated-folder';
    const mkdir = () =>
      drive.request('/api/v1/private/directories', 200, {
        method: 'POST',
        cookie: owner,
        data: { path: 'r2', name: 'recreated-folder' },
      });
    const share = async () =>
      (
        await (
          await drive.request('/api/v1/shares', 201, {
            method: 'POST',
            cookie: owner,
            data: { kind: 'directory', path },
          })
        ).json()
      ).id as string;
    await mkdir();
    const old = `/api/v1/shares/${await share()}`;
    expect(await (await drive.request(`${old}/entries`, 200)).json()).toEqual({ entries: [], cursor: null });
    await drive.request(`/api/v1/private/entries?path=${encodeURIComponent(path)}&type=folder`, 200, { method: 'DELETE', cookie: owner });
    await mkdir();
    await drive.uploadPrivate(owner, 'admin', 'recreated-folder', 'new.txt', 'new private data');
    await drive.request(old, 404);
    await drive.request(`${old}/entries`, 404);
    await drive.request(`${old}/content?path=new.txt`, 404);
    expect(await (await drive.request(`/api/v1/shares/${await share()}/content?path=new.txt`, 200)).text()).toBe('new private data');
  });

  it('suspends a directory link while its mount is unavailable and preserves its identity across prefix switches', async () => {
    await drive.uploadPrivate(owner, 'admin', 'parked-share', 'old.txt', 'original prefix');
    const share = await drive.request('/api/v1/shares', 201, {
      method: 'POST',
      cookie: owner,
      data: { kind: 'directory', path: 'r2/parked-share' },
    });
    const { id } = await share.json();
    const url = `/api/v1/shares/${id}`;
    const mount = (await drive.storageSnapshot(owner)).mounts.find(({ name, space }) => name === 'r2' && space === 'private')!;
    const route = `/api/v1/admin/storage/mounts/${mount.id}`;
    await drive.request(route, 200, { method: 'DELETE', cookie: owner });
    await drive.request(`${url}/entries`, 404);
    await drive.request(`${url}/content?path=old.txt`, 404);
    await drive.request(`${route}/restorations`, 200, { method: 'POST', cookie: owner });
    const switchPrefix = (rootPrefix: string) => drive.request(route, 200, { method: 'PUT', cookie: owner, data: { rootPrefix } });
    await switchPrefix('folder-share-other-prefix/');
    await drive.uploadPrivateAt(owner, 'r2', 'parked-share', 'old.txt', 'different prefix');
    await drive.request(`${url}/entries`, 404);
    await drive.request(`${url}/content?path=old.txt`, 404);
    await switchPrefix(mount.rootPrefix);
    expect(await (await drive.request(`${url}/content?path=old.txt`, 200)).text()).toBe('original prefix');
  });

  it('rate limits the share list per account', async () => {
    const member = await drive.seedSession({ id: 'member-shares', username: 'member-shares', role: 'member' });
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await drive.request('/api/v1/shares', 200, { cookie: member.cookie });
    }
    const limited = await drive.request('/api/v1/shares', 429, { cookie: member.cookie });
    expect((await limited.json()).error).toBe('RATE_LIMITED');

    // The administrator has a separate bucket and is unaffected.
    await drive.request('/api/v1/shares', 200, { cookie: owner });
  });
});
