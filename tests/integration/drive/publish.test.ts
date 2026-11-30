import { setTimeout as wait } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

type JobView = { id: string; source: string; status: string; error?: string };

describe('publish queue mount renames', () => {
  let drive: DriveHarness;
  let owner: string;
  let privateBackendId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    const mounted = await drive.standardMounts(owner);
    privateBackendId = mounted.privateBackend.id;
  });

  afterAll(async () => {
    await drive.dispose();
  });

  async function enqueue(mount: string, folder: string): Promise<JobView> {
    const listing = await (await drive.request(`/api/v1/private/entries?path=${mount}/docs`, 200, { cookie: owner })).json();
    const file = listing.entries.find(({ name }: { name: string }) => name === 'file.txt');
    expect(file?.version).toBeTruthy();
    return (await (
      await drive.request('/api/v1/publish-jobs', 202, {
        method: 'POST',
        cookie: owner,
        data: { source: `${mount}/docs/file.txt`, version: file.version, folder, name: 'file.txt' },
      })
    ).json()) as JobView;
  }

  async function jobView(id: string): Promise<JobView | undefined> {
    const { jobs } = await (await drive.request('/api/v1/publish-jobs', 200, { cookie: owner })).json();
    return jobs.find((candidate: JobView) => candidate.id === id);
  }

  it('drains a queued rename intent before copying the job', async () => {
    await drive.seedMount({
      id: 'mount-pending',
      space: 'private',
      name: 'stale',
      backendId: privateBackendId,
      rootPrefix: 'stale/',
    });
    await drive.uploadPrivateAt(owner, 'stale', 'docs', 'file.txt', 'pending rename content');

    // Suspend the queue so the job can be observed across the rename.
    await drive.suspendPublishQueue();
    const job = await enqueue('stale', 'r2/published');
    expect((await jobView(job.id))?.status).toBe('queued');

    await drive.request('/api/v1/admin/storage/mounts/mount-pending', 200, {
      method: 'PUT',
      cookie: owner,
      data: { name: 'renamed' },
    });
    // The queued alarm fires while suspended: the intent stays durable and the
    // job still carries the old logical path.
    await wait(800);
    expect(await drive.publishJobSource(job.id)).toBe('stale/docs/file.txt');

    await drive.resumePublishQueue();
    expect((await drive.waitForJob(owner, job.id)).status).toBe('completed');
    expect(await drive.publishJobSource(job.id)).toBe('renamed/docs/file.txt');
    expect(await (await drive.request('/api/v1/public/files/r2/published/file.txt', 200)).text()).toBe('pending rename content');
  });

  it('recovers the source path from the object key when the rewrite was lost', async () => {
    await drive.seedMount({
      id: 'mount-fallback',
      space: 'private',
      name: 'legacy',
      backendId: privateBackendId,
      rootPrefix: 'legacy/',
    });
    await drive.uploadPrivateAt(owner, 'legacy', 'docs', 'file.txt', 'fallback content');

    await drive.suspendPublishQueue();
    const job = await enqueue('legacy', 'r2/fallback');
    expect((await jobView(job.id))?.status).toBe('queued');

    await drive.request('/api/v1/admin/storage/mounts/mount-fallback', 200, {
      method: 'PUT',
      cookie: owner,
      data: { name: 'moved' },
    });
    await wait(800);
    // Simulate a lost rename intent: the job keeps the retired logical path.
    await drive.setPublishJobSource(job.id, 'legacy/docs/file.txt');
    await drive.clearMountRenames();

    await drive.resumePublishQueue();
    const finished = await drive.waitForJob(owner, job.id);
    expect(finished.error).toBeNull();
    expect(finished.status).toBe('completed');
    expect(await (await drive.request('/api/v1/public/files/r2/fallback/file.txt', 200)).text()).toBe('fallback content');
  });

  it('reports a source mount that disappeared as SOURCE_UNAVAILABLE', async () => {
    await drive.seedMount({
      id: 'mount-gone',
      space: 'private',
      name: 'gone',
      backendId: privateBackendId,
      rootPrefix: 'gone/',
    });
    await drive.uploadPrivateAt(owner, 'gone', 'docs', 'file.txt', 'gone content');

    await drive.suspendPublishQueue();
    const job = await enqueue('gone', 'r2/source-gone');
    expect((await jobView(job.id))?.status).toBe('queued');

    const unmounted = await drive.request('/api/v1/admin/storage/mounts/mount-gone', 200, {
      method: 'DELETE',
      cookie: owner,
    });
    expect(await unmounted.json()).toEqual({ ok: true, disabled: true });

    await drive.resumePublishQueue();
    const finished = await drive.waitForJob(owner, job.id);
    expect(finished.status).toBe('failed');
    expect(finished.error).toBe('SOURCE_UNAVAILABLE');
  });
});
