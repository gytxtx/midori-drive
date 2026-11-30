import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness, mountPath, PRIVATE_UPLOAD_ROUTE } from '../../helpers/drive';

describe('upload sessions', () => {
  let drive: DriveHarness;
  let cookie: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    cookie = await drive.login();
    await drive.standardMounts(cookie);
  });

  afterAll(async () => {
    await drive.dispose();
  });

  it('resumes after reselecting a file and completes from server-confirmed parts', async () => {
    const { partSize } = await (await drive.request('/api/v1/config', 200)).json();
    const tail = Buffer.from('resume after restart');
    const file = { path: mountPath(''), name: 'resume.txt', size: partSize + tail.length, lastModified: 123 };
    const init = () => drive.request(PRIVATE_UPLOAD_ROUTE, 200, { method: 'POST', cookie, data: file });
    const started = await (await init()).json();
    const part = await (
      await drive.request(`${PRIVATE_UPLOAD_ROUTE}/${encodeURIComponent(started.token)}/parts/1`, 200, {
        method: 'PUT',
        cookie,
        data: Buffer.alloc(partSize, 0x61),
      })
    ).json();

    await drive.restartDriveState();
    const resumed = await (await init()).json();
    expect(resumed).toMatchObject({ token: started.token, parts: [part] });
    expect(resumed).not.toHaveProperty('uploadId');

    const finish = (status = 200) =>
      drive.request(`${PRIVATE_UPLOAD_ROUTE}/${encodeURIComponent(resumed.token)}/completion`, status, { method: 'POST', cookie });
    expect(await (await finish(400)).json()).toMatchObject({ error: 'BAD_PARTS' });
    await drive.request(`${PRIVATE_UPLOAD_ROUTE}/${encodeURIComponent(resumed.token)}/parts/2`, 200, { method: 'PUT', cookie, data: tail });
    expect(await (await finish()).json()).toEqual({ ok: true, path: mountPath('resume.txt') });
    expect(await (await finish()).json()).toEqual({ ok: true, path: mountPath('resume.txt') });
    const response = await drive.request(`/api/v1/private/files/${mountPath('resume.txt')}`, 206, {
      cookie,
      headers: { range: `bytes=${partSize}-` },
    });
    expect(await response.text()).toBe(tail.toString());
  });

  it('uses Cron to abort an expired multipart upload even after its mount is removed', async () => {
    const { mounts } = await drive.storageSnapshot(cookie);
    const backendId = mounts.find((item) => item.space === 'private')!.backendId;
    const mountId = 'expired-upload-mount';
    await drive.seedMount({ id: mountId, name: 'cleanup', space: 'private', backendId, rootPrefix: 'expired-uploads/' });
    const key = 'expired-uploads/admin/expired.txt';
    const started = await (
      await drive.request(PRIVATE_UPLOAD_ROUTE, 200, {
        method: 'POST',
        cookie,
        data: { path: 'cleanup', name: 'expired.txt', size: 1 },
      })
    ).json();
    const { uploadId } = await (await drive.request(`/__test/upload-provider-id?id=${started.token}`, 200)).json();
    const provider = drive.privateBucket.resumeMultipartUpload(key, uploadId);
    const cron = (scheduledTime: number) => drive.request('/__test/cron', 204, { method: 'POST', data: { scheduledTime } });
    const session = (status: number) => drive.request(`${PRIVATE_UPLOAD_ROUTE}/${encodeURIComponent(started.token)}`, status, { cookie });

    await cron(Date.now());
    expect(await (await session(200)).json()).toMatchObject({ status: 'active', parts: [] });
    await expect(provider.uploadPart(1, new Uint8Array([1]))).resolves.toMatchObject({ partNumber: 1 });

    const unmounted = await drive.request(`/api/v1/admin/storage/mounts/${mountId}`, 200, { method: 'DELETE', cookie });
    expect(await unmounted.json()).toEqual({ ok: true, disabled: false });
    await cron(Date.now() + 7 * 60 * 60 * 1000);
    await expect(provider.uploadPart(1, new Uint8Array([2]))).rejects.toThrow();
    expect(await (await session(401)).json()).toMatchObject({ error: 'BAD_UPLOAD_TOKEN' });
    expect(await (await drive.request(`/__test/upload-provider-id?id=${started.token}`, 200)).json()).toEqual({});
    expect(await drive.privateBucket.head(key)).toBeNull();
  });
});
