import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness, PRIVATE_UPLOAD_ROUTE } from '../../helpers/drive';

type JobView = { id: string; status: string; error: string | null };

describe('multipart lifecycle', () => {
  let drive: DriveHarness;
  let owner: string;
  let publicBackendId: string;
  let publicMountId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    const mounted = await drive.standardMounts(owner);
    publicBackendId = mounted.publicBackend.id;
    publicMountId = mounted.publicMount.id;
  });

  afterAll(async () => {
    await drive.dispose();
  });

  async function publishOne(sourceName: string, destinationName: string): Promise<JobView> {
    await drive.uploadPrivateAt(owner, 'r2', '', sourceName, `content of ${sourceName}`);
    const listing = await (await drive.request('/api/v1/private/entries?path=r2', 200, { cookie: owner })).json();
    const file = listing.entries.find((entry: { name: string }) => entry.name === sourceName);
    expect(file?.version).toBeTruthy();
    return (await (
      await drive.request('/api/v1/publish-jobs', 202, {
        method: 'POST',
        cookie: owner,
        data: { source: `r2/${sourceName}`, version: file.version, folder: 'r2', name: destinationName },
      })
    ).json()) as JobView;
  }

  it('queues the abandoned multipart before a retry clears the upload id', async () => {
    const job = await publishOne('retry.txt', 'retry-out.txt');
    expect((await drive.waitForJob(owner, job.id)).status).toBe('completed');

    await drive.suspendPublishQueue();
    await drive.patchPublishJob(job.id, { status: 'failed', error: 'COPY_FAILED', uploadId: 'retry-multipart', copied: 0 });
    await drive.request(`/api/v1/publish-jobs/${encodeURIComponent(job.id)}/retries`, 200, { method: 'POST', cookie: owner });

    expect(await drive.publishJob(job.id)).toMatchObject({ status: 'queued', error: null, uploadId: null });
    expect(await drive.pendingMultipartAborts()).toEqual([
      expect.objectContaining({
        uploadId: 'retry-multipart',
        objectKey: 'public/retry-out.txt',
        backendId: publicBackendId,
        attempts: 0,
      }),
    ]);

    await drive.clearMultipartAborts();
    await drive.resumePublishQueue();
    expect((await drive.waitForJob(owner, job.id)).status).toBe('completed');
  });

  it('queues aborts for expired failed jobs before deleting them', async () => {
    const job = await publishOne('cleanup.txt', 'cleanup-out.txt');
    expect((await drive.waitForJob(owner, job.id)).status).toBe('completed');
    await drive.patchPublishJob(job.id, {
      status: 'failed',
      error: 'COPY_FAILED',
      uploadId: 'cleanup-multipart',
      createdAt: Date.now() - 31 * 86_400_000,
    });

    const { count } = await drive.runPublishCleanup(Date.now());
    expect(count).toBeGreaterThanOrEqual(1);
    expect(await drive.publishJob(job.id)).toBeNull();
    const aborts = await drive.pendingMultipartAborts();
    expect(aborts.some((row) => row.uploadId === 'cleanup-multipart')).toBe(true);
    await drive.clearMultipartAborts();
  });

  it('aborts a real multipart upload through the durable queue', async () => {
    const key = 'public/orphaned-upload.bin';
    const multipart = await drive.publicBucket.createMultipartUpload(key);
    await drive.suspendPublishQueue();
    await drive.queueMultipartAbort({
      backendId: publicBackendId,
      mountId: publicMountId,
      objectKey: key,
      uploadId: multipart.uploadId,
    });
    expect((await drive.pendingMultipartAborts()).map((row) => row.uploadId)).toContain(multipart.uploadId);

    const drained = await drive.drainMultipartAborts(Date.now(), 8);
    expect(drained.processed).toBe(1);
    expect((await drive.pendingMultipartAborts()).map((row) => row.uploadId)).not.toContain(multipart.uploadId);
    await expect(multipart.uploadPart(1, new Uint8Array([1]))).rejects.toThrow();
    await drive.resumePublishQueue();
  });

  it('backs off a transient abort failure and eventually drops the row', async () => {
    await drive.suspendPublishQueue();
    await drive.queueMultipartAbort({
      backendId: 'transient-backend',
      mountId: null,
      objectKey: 'public/transient.bin',
      uploadId: 'transient-upload',
    });

    let now = Date.now();
    expect((await drive.drainMultipartAborts(now, 8)).processed).toBe(1);
    const [row] = await drive.pendingMultipartAborts();
    expect(row).toMatchObject({ uploadId: 'transient-upload', attempts: 1 });
    expect(row!.retryAt).toBeGreaterThan(now);

    // Eight consecutive failures is the cap; the row must not be retried forever.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const pending = await drive.pendingMultipartAborts();
      if (!pending.length) break;
      now = pending[0]!.retryAt;
      await drive.drainMultipartAborts(now, 8);
    }
    expect(await drive.pendingMultipartAborts()).toEqual([]);
    await drive.resumePublishQueue();
  });

  it('drops an abort whose backend no longer exists', async () => {
    await drive.suspendPublishQueue();
    await drive.queueMultipartAbort({
      backendId: 'deleted-backend',
      mountId: null,
      objectKey: 'public/gone.bin',
      uploadId: 'gone-upload',
    });
    expect((await drive.drainMultipartAborts(Date.now(), 8)).processed).toBe(1);
    expect(await drive.pendingMultipartAborts()).toEqual([]);
    await drive.resumePublishQueue();
  });

  it('aborts the multipart and closes the session when completion hits the quota', async () => {
    const bytes = Buffer.alloc(64, 0x62);
    const started = await (
      await drive.request(PRIVATE_UPLOAD_ROUTE, 200, {
        method: 'POST',
        cookie: owner,
        data: { path: 'r2', name: 'quota.txt', size: bytes.length },
      })
    ).json();
    const part = await (
      await drive.request(`${PRIVATE_UPLOAD_ROUTE}/${encodeURIComponent(started.token)}/parts/1`, 200, {
        method: 'PUT',
        cookie: owner,
        data: bytes,
      })
    ).json();
    const { uploadId } = await (await drive.request(`/__test/upload-provider-id?id=${started.token}`, 200)).json();
    const provider = drive.privateBucket.resumeMultipartUpload('uploads/admin/quota.txt', uploadId);

    await drive.request('/api/v1/admin/accounts/owner/quota', 200, {
      method: 'PUT',
      cookie: owner,
      data: { quotaBytes: 0 },
    });
    const response = await drive.request(`${PRIVATE_UPLOAD_ROUTE}/${encodeURIComponent(started.token)}/completion`, 409, {
      method: 'POST',
      cookie: owner,
      data: { parts: [part] },
    });
    expect(await response.json()).toMatchObject({ error: 'QUOTA_EXCEEDED' });

    // The failure path aborts the upload and ends the session instead of
    // leaving billable parts behind for a retry that can only 409 again.
    await expect(provider.uploadPart(2, new Uint8Array([1]))).rejects.toThrow();
    expect(await drive.uploadSessionRow(started.token)).toBeNull();
    await drive.request('/api/v1/admin/accounts/owner/quota', 200, {
      method: 'PUT',
      cookie: owner,
      data: { quotaBytes: 1_000_000_000 },
    });
  });

  it('ignores expired and canceling sessions when guarding backend deletion', async () => {
    const backend = await drive.createR2Backend(owner, 201, 'Deletable backend', 'BUCKET');
    const now = Date.now();
    const target = { typ: 'upload', k: 'public/locked.bin', u: 'locked-upload', m: publicMountId, exp: Math.floor(now / 1000) };

    await drive.seedUploadSession({
      id: 'session-active',
      backendId: backend.id,
      expiresAt: now + 3_600_000,
      retryAt: now,
      status: 'active',
      target,
    });
    await drive.request(`/api/v1/admin/storage/backends/${backend.id}`, 409, { method: 'DELETE', cookie: owner });

    await drive.seedUploadSession({
      id: 'session-active',
      backendId: backend.id,
      expiresAt: now - 1,
      retryAt: now,
      status: 'active',
      target,
    });
    await drive.request(`/api/v1/admin/storage/backends/${backend.id}`, 200, { method: 'DELETE', cookie: owner });
  });

  it('gives up on an abort that can never succeed and hands it to the publish queue', async () => {
    const now = Date.now();
    const target = { typ: 'upload', k: 'orphan/key.bin', u: 'orphan-upload', m: publicMountId, exp: Math.floor(now / 1000) };
    await drive.seedUploadSession({
      id: 'session-orphan',
      backendId: 'missing-backend',
      expiresAt: now - 3_600_000,
      retryAt: now - 3_600_000,
      status: 'canceling',
      target,
    });

    let clock = now;
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const row = await drive.uploadSessionRow('session-orphan');
      if (!row) break;
      expect((await drive.runUploadSessionCleanup(clock)).count).toBeGreaterThanOrEqual(1);
      const next = await drive.uploadSessionRow('session-orphan');
      if (next) clock = next.retryAt;
    }

    expect(await drive.uploadSessionRow('session-orphan')).toBeNull();
    expect((await drive.pendingMultipartAborts()).map((row) => row.uploadId)).toContain('orphan-upload');
    await drive.clearMultipartAborts();
  });

  it('keeps the session until a failed abort handoff succeeds after restart', async () => {
    const now = Date.now();
    const target = {
      typ: 'upload',
      k: 'orphan/retry-handoff.bin',
      u: 'retry-handoff-upload',
      m: publicMountId,
      exp: Math.floor(now / 1000),
    };
    await drive.seedUploadSession({
      id: 'session-handoff-retry',
      backendId: 'missing-backend',
      expiresAt: now - 3_600_000,
      retryAt: now - 3_600_000,
      status: 'canceling',
      abortAttempts: 7,
      target,
    });

    await drive.setAbortHandoffAvailable(false);
    expect((await drive.runUploadSessionCleanup(now)).count).toBeGreaterThanOrEqual(1);
    const pending = await drive.uploadSessionRow('session-handoff-retry');
    expect(pending).toMatchObject({ status: 'handoff_pending', abort_attempts: 8 });
    expect((await drive.pendingMultipartAborts()).map((row) => row.uploadId)).not.toContain('retry-handoff-upload');

    await drive.restartDriveState();
    await drive.setAbortHandoffAvailable(true);
    await drive.runUploadSessionCleanup(pending!.retryAt);
    expect(await drive.uploadSessionRow('session-handoff-retry')).toBeNull();
    expect((await drive.pendingMultipartAborts()).map((row) => row.uploadId)).toContain('retry-handoff-upload');
    await drive.clearMultipartAborts();
  });

  it('drains more than the old 32-session daily batch in one run', async () => {
    const now = Date.now();
    const target = { typ: 'upload', k: 'bulk/key.bin', u: 'bulk-upload', m: publicMountId, exp: Math.floor(now / 1000) };
    await drive.seedUploadSessions({
      backendId: 'missing-bulk-backend',
      count: 300,
      expiresAt: now - 3_600_000,
      retryAt: now - 3_600_000,
      target,
    });

    const { count } = await drive.runUploadSessionCleanup(now);
    expect(count).toBeGreaterThan(32);
    expect(count).toBeGreaterThanOrEqual(200);
  });
});
