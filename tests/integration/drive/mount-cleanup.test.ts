import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

type Stats = { bytes: number; files: number; folders: number; complete: boolean };
type ShareView = { id: string; status: string };

describe('private mount cleanup and quota accounting', () => {
  let drive: DriveHarness;
  let owner: string;
  let privateBackendId: string;
  let privateMountId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    const mounted = await drive.standardMounts(owner);
    privateBackendId = mounted.privateBackend.id;
    privateMountId = mounted.privateMount.id;
  });

  afterAll(async () => {
    await drive.dispose();
  });

  const privateSize = async (): Promise<Stats> =>
    (await (await drive.request('/api/v1/private/statistics?path=', 200, { cookie: owner })).json()) as Stats;

  const setQuota = async (quotaBytes: number) => {
    await drive.request('/api/v1/admin/accounts/owner/quota', 200, {
      method: 'PUT',
      cookie: owner,
      data: { quotaBytes },
    });
  };

  it('cascades share rows when unmounting a mount without catalog data', async () => {
    await drive.seedMount({
      id: 'shared-mount',
      space: 'private',
      name: 'shared',
      backendId: privateBackendId,
      rootPrefix: 'shared/',
    });
    await drive.uploadPrivateAt(owner, 'shared', '', 'kept.txt', 'share me');
    const shareId = await drive.createShare('shared/kept.txt', 7);

    // The active index is gone, but the retained object keeps the mount in place.
    await drive.request('/api/v1/private/entries?path=shared%2Fkept.txt', 200, {
      method: 'DELETE',
      cookie: owner,
    });

    const mountRoute = '/api/v1/admin/storage/mounts/shared-mount';
    const disabled = await drive.request(mountRoute, 200, { method: 'DELETE', cookie: owner });
    expect(await disabled.json()).toEqual({ ok: true, disabled: true });
    expect(await privateSize()).toMatchObject({ bytes: 8, files: 1 });

    await drive.request('/api/v1/private/trash', 200, { method: 'DELETE', cookie: owner });
    expect(await privateSize()).toMatchObject({ bytes: 0, files: 0 });
    const unmounted = await drive.request(mountRoute, 200, { method: 'DELETE', cookie: owner });
    expect(await unmounted.json()).toEqual({ ok: true, disabled: false });

    const { shares } = (await (await drive.request('/api/v1/shares', 200, { cookie: owner })).json()) as { shares: ShareView[] };
    expect(shares.find((share) => share.id === shareId)).toBeUndefined();

    const snapshot = await drive.storageSnapshot(owner);
    expect(snapshot.mounts.some((mount) => mount.id === 'shared-mount')).toBe(false);
  });

  it('reports quota progress from the same catalog that complete() enforces', async () => {
    await drive.seedMount({
      id: 'extra-mount',
      space: 'private',
      name: 'extra',
      backendId: privateBackendId,
      rootPrefix: 'extra/',
    });
    await drive.uploadPrivate(owner, 'admin', '', 'six.txt', '123456');
    await setQuota(10);

    // Unmounting keeps the catalog rows but hides them from listMounts(). The
    // root total must still count them, otherwise the sidebar shows 0 while
    // complete() has only 4 of 10 bytes left.
    const unmounted = await drive.request(`/api/v1/admin/storage/mounts/${privateMountId}`, 200, { method: 'DELETE', cookie: owner });
    expect(await unmounted.json()).toEqual({ ok: true, disabled: true });
    expect(await privateSize()).toMatchObject({ bytes: 6, files: 1 });

    const rejectedAfterUnmount = await drive.request('/api/v1/private/uploads', 409, {
      method: 'POST',
      cookie: owner,
      data: { path: 'extra', name: 'more.txt', size: 6 },
    });
    expect(await rejectedAfterUnmount.json()).toMatchObject({ error: 'QUOTA_EXCEEDED' });

    // A prefix switch moves the rows to private_inactive_entries. The quota
    // base already includes that table, so the sidebar must agree again.
    await drive.request(`/api/v1/admin/storage/mounts/${privateMountId}/restorations`, 200, { method: 'POST', cookie: owner });
    await drive.request(`/api/v1/admin/storage/mounts/${privateMountId}`, 200, {
      method: 'PUT',
      cookie: owner,
      data: { rootPrefix: 'uploads-v2/' },
    });
    expect(await privateSize()).toMatchObject({ bytes: 6, files: 1 });

    const rejectedAfterSwitch = await drive.request('/api/v1/private/uploads', 409, {
      method: 'POST',
      cookie: owner,
      data: { path: 'extra', name: 'after-switch.txt', size: 6 },
    });
    expect(await rejectedAfterSwitch.json()).toMatchObject({ error: 'QUOTA_EXCEEDED' });

    await setQuota(1_000_000_000);
  });
});
