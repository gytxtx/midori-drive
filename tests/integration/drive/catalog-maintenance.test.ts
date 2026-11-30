import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

const FAULTED_MOUNT = 'mount-catalog-fault';
const FIXTURE = '/__test/catalog-maintenance';

describe('private catalog maintenance', () => {
  let drive: DriveHarness;
  let owner: string;
  let healthyMountId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    const { privateBackend, privateMount } = await drive.standardMounts(owner);
    healthyMountId = privateMount.id;
    await drive.seedMount({
      id: FAULTED_MOUNT,
      space: 'private',
      name: 'recovery',
      backendId: privateBackend.id,
      rootPrefix: 'recovery/',
    });
  });

  afterAll(async () => {
    await drive.dispose();
  });

  it('recovers an interrupted upload without blocking public browsing or other accounts', async () => {
    const { cookie: member } = await drive.seedSession({ id: 'member-recovery', username: 'member-recovery', role: 'member' });
    const path = 'recovery/finished.txt';
    const objectKey = 'recovery/admin/finished.txt';
    const writeId = 'interrupted-upload';
    await drive.privateBucket.put(objectKey, 'finished before restart', { customMetadata: { midoriUploadId: writeId } });
    await drive.request(FIXTURE, 204, {
      method: 'POST',
      data: { pending: { ownerId: 'owner', path, objectKey, writeId, mountId: FAULTED_MOUNT } },
    });
    await drive.restartDriveState();

    expect(await (await drive.request('/api/v1/public/entries', 200)).json()).toMatchObject({
      path: '',
      entries: [{ type: 'folder', name: 'r2' }],
    });
    const session = await (await drive.request('/api/v1/session', 200, { cookie: owner })).json();
    expect(session).toMatchObject({ authenticated: true, username: 'admin' });
    expect(await (await drive.request('/api/v1/private/entries?browse=1&path=r2', 200, { cookie: member })).json()).toEqual({
      path: 'r2',
      entries: [],
      cursor: null,
    });
    // The fixture backend throws outside any HttpError. The catalog maps that
    // to the 503 BACKEND_UNAVAILABLE contract instead of leaking the RPC error
    // through the catch-all as a generic 500.
    expect(await (await drive.request('/api/v1/private/entries?browse=1&path=recovery', 503, { cookie: owner })).json()).toMatchObject({
      error: 'BACKEND_UNAVAILABLE',
    });

    await drive.request(FIXTURE, 204, { method: 'POST', data: { available: true } });
    const listing = await (await drive.request('/api/v1/private/entries?browse=1&path=recovery', 200, { cookie: owner })).json();
    expect(listing.entries).toMatchObject([{ type: 'file', name: 'finished.txt' }]);
    expect(await (await drive.request(`/api/v1/private/files/${path}`, 200, { cookie: owner })).text()).toBe('finished before restart');
  });

  it('continues cleanup on healthy mounts and keeps failed entries deferred across restarts', async () => {
    const failedKey = 'recovery/admin/superseded-0.txt';
    const withinBatch = 'uploads/admin/superseded-within-batch.txt';
    const afterBatch = 'uploads/admin/superseded-after-batch.txt';
    await Promise.all([failedKey, withinBatch, afterBatch].map((key) => drive.privateBucket.put(key, 'superseded')));
    await drive.request(FIXTURE, 204, {
      method: 'POST',
      data: {
        available: false,
        cleanup: [
          ...Array.from({ length: 99 }, (_, index) => ({ mountId: FAULTED_MOUNT, objectKey: `recovery/admin/superseded-${index}.txt` })),
          { mountId: healthyMountId, objectKey: withinBatch },
          { mountId: healthyMountId, objectKey: afterBatch },
        ],
      },
    });

    const now = Date.now() + 60_000;
    const cron = (scheduledTime: number) => drive.request('/__test/cron', 204, { method: 'POST', data: { scheduledTime } });
    await cron(now);
    expect(await drive.privateBucket.head(withinBatch)).toBeNull();
    expect(await drive.privateBucket.head(afterBatch)).not.toBeNull();

    await drive.restartDriveState();
    await drive.request(FIXTURE, 204, { method: 'POST', data: { available: true } });
    await cron(now);
    expect(await drive.privateBucket.head(afterBatch)).toBeNull();
    expect(await drive.privateBucket.head(failedKey)).not.toBeNull();

    await cron(now + 60 * 60_000);
    expect(await drive.privateBucket.head(failedKey)).toBeNull();
  });
});
