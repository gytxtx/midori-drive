import { afterAll, expect, it } from 'vitest';
import { apiRoutes, DEFAULT_DOWNLOAD_SETTINGS } from '../../../shared/api';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

let drive: DriveHarness;
afterAll(async () => drive?.dispose());

it('applies separate direct-download settings after authorization and preserves versioning', { timeout: 15_000 }, async () => {
  const endpoint = 'https://0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com';
  let storageHeads = 0;
  drive = await createDriveHarness({
    r2DownloadSigning: JSON.stringify({ endpoint, bucket: 'private-test', accessKeyId: 'test-key', secretAccessKey: 'test-secret' }),
    outboundService: async (request) => {
      const url = new URL(request.url);
      if (request.method !== 'HEAD' || url.origin !== endpoint || !url.pathname.startsWith('/private-test/')) {
        return new Response(null, { status: 404 });
      }
      storageHeads++;
      const object = await drive.privateBucket.head(decodeURIComponent(url.pathname.slice('/private-test/'.length)));
      if (!object) return new Response(null, { status: 404 });
      return new Response(null, {
        headers: {
          'content-length': String(object.size),
          'content-disposition': object.httpMetadata?.contentDisposition ?? '',
          'cache-control': object.httpMetadata?.cacheControl ?? '',
          etag: object.httpEtag,
          'x-amz-meta-midoriuploadid': object.customMetadata?.midoriUploadId ?? '',
        },
      });
    },
  });
  const cookie = await drive.login();
  await drive.standardMounts(cookie);
  const route = apiRoutes.adminDownloadSettings;
  const settings = { privateDirect: true, shareDirect: false, minimumMiB: 1, expirySeconds: 60 };
  const save = (data: unknown, status = 200) => drive.request(route, status, { method: 'PUT', cookie, data });
  await drive.request(route, 401);
  expect(await (await drive.request(route, 200, { cookie })).json()).toEqual(DEFAULT_DOWNLOAD_SETTINGS);
  await save({ ...settings, expirySeconds: -1 }, 400);
  const bytes = new Uint8Array(1024 ** 2).fill(97);
  await drive.finishUpload(cookie, await drive.prepareUpload(cookie, '', 'legacy.txt', bytes));
  expect(await (await save(settings)).json()).toEqual(settings);
  await drive.restartDriveState();
  expect(await (await drive.request(route, 200, { cookie })).json()).toEqual(settings);

  await drive.finishUpload(cookie, await drive.prepareUpload(cookie, '', 'large.txt', bytes));
  const fileRoute = '/api/v1/private/files/r2/large.txt';
  await drive.request(fileRoute, 401);
  await drive.request('/api/v1/private/files/r2/legacy.txt', 200, { cookie });
  await drive.request(`${fileRoute}?inline=1`, 200, { cookie });
  await drive.request(fileRoute, 200, { method: 'HEAD', cookie });
  expect(storageHeads).toBe(0);

  const [object] = (await drive.privateBucket.list({ prefix: 'uploads/admin/.versions/', include: ['customMetadata', 'httpMetadata'] }))
    .objects;
  expect(object?.httpMetadata?.contentDisposition).toContain('attachment');
  const redirect = await drive.request(fileRoute, [200, 302], { cookie });
  expect(storageHeads).toBe(1);
  expect(redirect.status).toBe(302);
  expect(redirect.headers.get('cache-control')).toBe('private, no-store');
  const direct = new URL(redirect.headers.get('location')!);
  expect(direct.origin).toBe(endpoint);
  expect(direct.pathname).toMatch(/^\/private-test\/uploads\/admin\/\.versions\/[0-9a-f-]{36}$/);
  expect(direct.searchParams.get('X-Amz-Expires')).toBe('60');
  expect(direct.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);

  const share = await (
    await drive.request(apiRoutes.shares, 201, {
      method: 'POST',
      cookie,
      data: { kind: 'file', path: 'r2/large.txt', version: object!.version, days: 1, password: 'share-password' },
    })
  ).json();
  const shareRoute = apiRoutes.share(share.id);
  const content = `${shareRoute}/content`;
  const unlock = await drive.request(`${shareRoute}/unlock`, 200, { method: 'POST', data: { password: 'share-password' } });
  const shareCookie = unlock.headers.get('set-cookie')!.split(';', 1)[0];
  await drive.request(content, 200, { cookie: shareCookie });

  await save({ ...settings, privateDirect: false, shareDirect: true });
  await drive.request(fileRoute, 200, { cookie });
  await drive.request(content, 401);
  await drive.request(content, 302, { cookie: shareCookie });
  await drive.request(shareRoute, 200, { method: 'DELETE', cookie });
  await drive.request(content, 404, { cookie: shareCookie });

  await save(settings);
  await drive.finishUpload(cookie, await drive.prepareUpload(cookie, '', 'large.txt', bytes.fill(98), true));
  const overwritten = await drive.request(fileRoute, 302, { cookie });
  expect(new URL(overwritten.headers.get('location')!).pathname).not.toBe(direct.pathname);
});
