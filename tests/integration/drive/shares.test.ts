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
