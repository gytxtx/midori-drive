import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

const trash = '/api/v1/private/trash';
const entries = '/api/v1/private/entries';

describe('private trash', () => {
  let drive: DriveHarness;
  let owner: string;
  let mountId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    const { privateMount } = await drive.standardMounts(owner);
    mountId = privateMount.id;
  });

  afterAll(async () => {
    await drive.dispose();
  });

  const remove = (path: string, cookie = owner) =>
    drive.request(`${entries}?path=${encodeURIComponent(path)}`, 200, { method: 'DELETE', cookie });
  const list = async (cookie = owner) => (await drive.request(trash, 200, { cookie })).json();
  const restore = (id: string, status: number, data = {}, cookie = owner) =>
    drive.request(`${trash}/${id}/restore`, status, { method: 'POST', cookie, data });

  it('reserves a trashed object key against same-name uploads and restores without overwriting', async () => {
    const path = 'r2/trash-collision/report.txt';
    const key = 'uploads/admin/trash-collision/report.txt';
    await drive.uploadPrivate(owner, 'admin', 'trash-collision', 'report.txt', 'original');
    const overwrite = await drive.prepareUpload(owner, 'trash-collision', 'report.txt', 'old pending overwrite', true);
    await remove(path);
    await drive.request(`/api/v1/admin/storage/mounts/${mountId}/imports`, 200, {
      method: 'POST',
      cookie: owner,
      data: { accountId: 'owner' },
    });
    await drive.request(`/api/v1/private/files/${path}`, 404, { cookie: owner });
    expect(await (await drive.finishUpload(owner, overwrite, 409)).json()).toMatchObject({ error: 'DESTINATION_CHANGED' });
    await drive.finishUpload(owner, await drive.prepareUpload(owner, 'trash-collision', 'report.txt', 'replacement'));
    expect(await (await drive.privateBucket.get(key))?.text()).toBe('original');
    const { items } = await list();
    const { id } = items.find((item: { path: string }) => item.path === path);
    expect(await (await restore(id, 409)).json()).toMatchObject({ error: 'ALREADY_EXISTS' });
    expect(await (await drive.request(`/api/v1/private/files/${path}`, 200, { cookie: owner })).text()).toBe('replacement');
    await restore(id, 200, { folder: 'r2/trash-collision', name: 'restored.txt' });
    expect(await (await drive.request('/api/v1/private/files/r2/trash-collision/restored.txt', 200, { cookie: owner })).text()).toBe(
      'original',
    );
  });

  it('does not revive an old share after restoring the original path and revision', async () => {
    const path = 'r2/trash-share/shared.txt';
    const file = await drive.uploadPrivate(owner, 'admin', 'trash-share', 'shared.txt', 'shared content');
    const share = async () =>
      (
        await drive.request('/api/v1/shares', 201, {
          method: 'POST',
          cookie: owner,
          data: { path, version: file?.version },
        })
      ).json();
    const { id: oldShare } = await share();
    await drive.request(`/api/v1/shares/${oldShare}/content`, 200);
    await remove(path);
    await drive.request(`/api/v1/shares/${oldShare}/content`, 404);
    const { items } = await list();
    const { id } = items.find((item: { path: string }) => item.path === path);
    await drive.restartDriveState();
    expect(await (await restore(id, 200)).json()).toMatchObject({ path });
    await drive.request(`/api/v1/shares/${oldShare}/content`, 404);
    const { id: newShare } = await share();
    expect(await (await drive.request(`/api/v1/shares/${newShare}/content`, 200)).text()).toBe('shared content');
  });

  it('keeps a failed purge reserved and retries it after a restart', async () => {
    const fixture = '/__test/catalog-maintenance';
    const backend = '/api/v1/admin/storage/backends/trash-retry-backend';
    await drive.seedMount({
      id: 'mount-catalog-fault',
      space: 'private',
      name: 'trash-fault',
      backendId: 'trash-retry-backend',
      rootPrefix: 'trash-fault/',
    });
    await drive.request(fixture, 204, { method: 'POST', data: { available: true } });
    const key = await drive.uploadPrivateAt(owner, 'trash-fault', '', 'pending.txt', 'retry later');
    const path = 'trash-fault/pending.txt';
    await remove(path);
    const { items } = await list();
    const item = items.find((record: { path: string }) => record.path === path);
    await drive.request(fixture, 204, { method: 'POST', data: { available: false } });
    expect(await (await drive.request(trash, 200, { method: 'DELETE', cookie: owner })).json()).toMatchObject({ pending: 1 });
    expect(await list()).toMatchObject({ items: [], bytes: 11, purging: 1 });
    await restore(item.id, 404);
    expect(await drive.privateBucket.head(key)).not.toBeNull();
    await drive.request('/api/v1/admin/storage/mounts/mount-catalog-fault', 200, { method: 'DELETE', cookie: owner });
    expect(await (await drive.request(backend, 409, { method: 'DELETE', cookie: owner })).json()).toMatchObject({ error: 'TRASH_IN_USE' });
    await drive.restartDriveState();
    await drive.request(fixture, 204, { method: 'POST', data: { available: true } });
    await drive.request('/__test/cron', 204, { method: 'POST', data: { scheduledTime: Date.now() + 61 * 60_000 } });
    expect(await drive.privateBucket.head(key)).toBeNull();
    await drive.request(backend, 200, { method: 'DELETE', cookie: owner });
  });

  it('clears only the selected account and reclaims expired objects through Cron', async () => {
    const { cookie } = await drive.seedSession({ id: 'trash-member', username: 'trash-member', role: 'member' });
    const path = 'r2/cleanup-trash/data.txt';
    const adminKey = 'uploads/admin/cleanup-trash/data.txt';
    const memberKey = 'uploads/trash-member/cleanup-trash/data.txt';
    await drive.uploadPrivate(owner, 'admin', 'cleanup-trash', 'data.txt', 'clear now');
    await drive.uploadPrivate(cookie, 'trash-member', 'cleanup-trash', 'data.txt', 'expires later');
    await remove(path);
    await remove(path, cookie);
    const {
      items: [memberItem],
    } = await list(cookie);
    await restore(memberItem.id, 404);
    await drive.request(`${trash}?account=owner`, 403, { method: 'DELETE', cookie });
    await drive.request(trash, 200, { method: 'DELETE', cookie: owner });
    expect(await drive.privateBucket.head(adminKey)).toBeNull();
    expect(await drive.privateBucket.head(memberKey)).not.toBeNull();
    expect((await list()).items).toEqual([]);
    await drive.request('/__test/cron', 204, { method: 'POST', data: { scheduledTime: memberItem.expiresAt } });
    expect(await drive.privateBucket.head(memberKey)).toBeNull();
  });
});
