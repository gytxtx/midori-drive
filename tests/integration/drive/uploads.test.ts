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

  it('rejects browsing a public file as a directory', async () => {
    await drive.publicBucket.put('public/Enter The Nyangeon/Test.txt', 'test');
    const path = encodeURIComponent(mountPath('Enter The Nyangeon/Test.txt'));
    const response = await drive.request(`/api/v1/public/entries?browse=1&path=${path}`, 409);
    expect(await response.json()).toMatchObject({ error: 'NOT_A_DIRECTORY', message: '此路径是文件，无法作为目录打开。' });
  });

  it.each(['Test.txt', '2.webm'])('rejects uploading %s under a public file without offering overwrite', async (name) => {
    await drive.publicBucket.put('public/Enter The Nyangeon/Test.txt', 'test');
    const response = await drive.request('/api/v1/public/uploads', 409, {
      method: 'POST',
      cookie,
      data: { path: mountPath('Enter The Nyangeon/Test.txt'), name, size: 5 },
    });
    expect(await response.json()).toMatchObject({ error: 'NOT_A_DIRECTORY', message: '此路径是文件，无法作为目录打开。' });
  });

  it('preserves same-file overwrite in the parent directory', async () => {
    const key = 'public/overwrite/Test.txt';
    await drive.publicBucket.put(key, 'test');
    const data = { path: mountPath('overwrite'), name: 'Test.txt', size: 5 };
    const conflict = await drive.request('/api/v1/public/uploads', 409, { method: 'POST', cookie, data });
    expect(await conflict.json()).toMatchObject({ error: 'ALREADY_EXISTS' });

    const { token } = await (
      await drive.request('/api/v1/public/uploads', 200, { method: 'POST', cookie, data: { ...data, overwrite: true } })
    ).json();
    const route = `/api/v1/public/uploads/${encodeURIComponent(token)}`;
    await drive.request(`${route}/parts/1`, 200, { method: 'PUT', cookie, data: Buffer.from('newer') });
    await drive.request(`${route}/completion`, 200, { method: 'POST', cookie });
    expect(await (await drive.publicBucket.get(key))?.text()).toBe('newer');
  });

  it('rejects browsing or uploading under a private file', async () => {
    await drive.uploadPrivate(cookie, 'admin', 'private-file-path', 'Test.txt', 'test');
    const path = mountPath('private-file-path/Test.txt');
    const expected = { error: 'NOT_A_DIRECTORY', message: '此路径是文件，无法作为目录打开。' };
    for (const query of ['', '&browse=1']) {
      const response = await drive.request(`/api/v1/private/entries?path=${encodeURIComponent(path)}${query}`, 409, { cookie });
      expect(await response.json()).toMatchObject(expected);
    }
    const upload = await drive.request(PRIVATE_UPLOAD_ROUTE, 409, {
      method: 'POST',
      cookie,
      data: { path, name: '2.webm', size: 5, overwrite: true },
    });
    expect(await upload.json()).toMatchObject(expected);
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
