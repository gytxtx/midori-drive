import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

type BrowsePage = { entries: Array<{ name: string }>; cursor: string | null };

/**
 * F-15: a root private browse cursor must be bound to the accessible mount
 * set. The page size is 120, so 120 seeded mounts plus the standard `r2` mount
 * produce a cursor on the first page.
 */
describe('private browse cursor mount binding', () => {
  let drive: DriveHarness;
  let owner: string;
  let privateBackendId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    const mounted = await drive.standardMounts(owner);
    privateBackendId = mounted.privateBackend.id;
    for (let index = 1; index <= 120; index += 1) {
      const name = `bulk-${String(index).padStart(3, '0')}`;
      await drive.seedMount({
        id: name,
        space: 'private',
        name,
        backendId: privateBackendId,
        rootPrefix: `${name}/`,
      });
    }
  });

  afterAll(async () => {
    await drive.dispose();
  });

  const browseRoot = async (): Promise<BrowsePage> =>
    (await (await drive.request('/api/v1/private/entries?browse=1&path=', 200, { cookie: owner })).json()) as BrowsePage;

  const nextPage = (cursor: string) =>
    drive.request(`/api/v1/private/entries?browse=1&path=&cursor=${encodeURIComponent(cursor)}`, [200, 400], { cookie: owner });

  it('rejects the cursor when a mount is added between pages', async () => {
    const first = await browseRoot();
    expect(first.entries).toHaveLength(120);
    expect(first.cursor).toBeTruthy();

    await drive.seedMount({
      id: 'late-mount',
      space: 'private',
      name: 'zz-late',
      backendId: privateBackendId,
      rootPrefix: 'zz/',
    });

    const response = await nextPage(first.cursor!);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'BAD_CURSOR' });
  });

  it('rejects the cursor when a mount is disabled between pages', async () => {
    const first = await browseRoot();
    expect(first.cursor).toBeTruthy();

    // Give the mount catalog data so unmount keeps it as a disabled record
    // instead of deleting it: the cursor must notice the enabled flag too.
    await drive.uploadPrivateAt(owner, 'bulk-001', '', 'one.txt', 'x');
    const unmounted = await drive.request('/api/v1/admin/storage/mounts/bulk-001', 200, { method: 'DELETE', cookie: owner });
    expect(await unmounted.json()).toEqual({ ok: true, disabled: true });

    const response = await nextPage(first.cursor!);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'BAD_CURSOR' });

    // A cursor minted after the change still pages normally.
    const refreshed = await browseRoot();
    const page = await nextPage(refreshed.cursor!);
    expect(page.status).toBe(200);
  });

  it('keeps the single-mount cursor for subdirectories', async () => {
    const page = (await (
      await drive.request('/api/v1/private/entries?browse=1&path=bulk-002', 200, { cookie: owner })
    ).json()) as BrowsePage;
    expect(page.entries).toEqual([]);
    expect(page.cursor).toBeNull();
  });
});
