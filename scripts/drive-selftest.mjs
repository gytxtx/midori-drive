import assert from 'node:assert/strict';
import { createHmac, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const { build } = wranglerRequire('esbuild');
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire('miniflare');
const origin = 'http://localhost';
const folder = 'fixtures';
const source = `${folder}/private.txt`;
const mountPath = (path) => (path ? `r2/${path}` : 'r2');
const sourcePath = mountPath(source);

test('drive authorization and background publishing', async (t) => {
  const bundle = await build({
    stdin: {
      contents: `
        export { PublishQueue, RateLimiter } from './worker/index.ts';
        import { backendForMount } from './worker/storage-runtime.ts';
        export { backendForMount };
        import worker, { DriveState as Store } from './worker/index.ts';
        export default {
          async fetch(request, env, ctx) {
            const pathname = new URL(request.url).pathname;
            if (pathname === '/__test/mount') {
              const body = await request.json();
              await env.DRIVE_STATE.getByName('owner').seedMount(body);
              return new Response(null, { status: 204 });
            }
            if (pathname === '/__test/prepare-storage-upgrade') {
              await env.DRIVE_STATE.getByName('owner').prepareStorageUpgrade();
              return new Response(null, { status: 204 });
            }
            if (pathname === '/__test/restart-drive-state') {
              await env.DRIVE_STATE.getByName('owner').restart().catch(() => undefined);
              return new Response(null, { status: 204 });
            }
            if (pathname === '/__test/backend-secret') {
              const id = new URL(request.url).searchParams.get('id') ?? '';
              const ciphertext = await env.DRIVE_STATE.getByName('owner').rawBackendSecret(id);
              return Response.json({ ciphertext });
            }
            if (pathname === '/__test/credentials') {
              const id = new URL(request.url).searchParams.get('id') ?? '';
              return Response.json(await env.DRIVE_STATE.getByName('owner').backendCredentials(id));
            }
            if (pathname === '/__test/mount-backend') {
              const params = new URL(request.url).searchParams;
              const mount = await env.DRIVE_STATE.getByName('owner').resolveMount(params.get('space') ?? 'public', params.get('name') ?? '');
              if (!mount) return new Response(null, { status: 404 });
              const backend = await backendForMount(env, mount);
              return Response.json({ capabilities: [...backend.capabilities] });
            }
            if (pathname === '/__test/private-entries') {
              return Response.json(await env.DRIVE_STATE.getByName('owner').dumpPrivateEntries());
            }
            if (pathname !== '/__test/fixtures') return worker.fetch(request, env, ctx);
            const { account, id, expires, path, version, legacy } = await request.json();
            const state = env.DRIVE_STATE.getByName('owner');
            if (account) {
              await state.seedSession(account, id, expires);
              return new Response(null, { status: 204 });
            }
            const reference = legacy ? null : await state.privateFile('owner', path);
            const { id: shareId } = await state.createShare('owner', path, version, legacy ? 7 : -1, 'owner', reference?.objectKey ?? null, reference?.mountId ?? 'mount-r2-private');
            return Response.json({ id: shareId });
          }
        };
        export class DriveState extends Store {
          seedSession(account, id, expires) {
            this.ctx.storage.sql.exec('INSERT OR REPLACE INTO accounts (id, username, role, password_hash) VALUES (?, ?, ?, ?)',
              account.id, account.username, account.role, account.passwordHash ?? null);
            this.addSession(id, expires, account.id);
          }
          seedMount({ id, space, name, backendId, rootPrefix, backendName = 'R2 附加' }) {
            const binding = space === 'public' ? 'BUCKET' : 'PRIVATE_BUCKET';
            this.ctx.storage.sql.exec("INSERT OR IGNORE INTO backends (id, kind, name, config, createdAt) VALUES (?, 'r2', ?, ?, ?)",
              backendId, backendName, JSON.stringify({ binding }), Date.now());
            this.ctx.storage.sql.exec(
              'INSERT INTO mounts (id, space, name, backendId, rootPrefix, writable, sortOrder, createdAt) VALUES (?, ?, ?, ?, ?, 1, 1, ?)',
              id, space, name, backendId, rootPrefix, Date.now(),
            );
          }
          prepareStorageUpgrade() {
            this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
            this.ctx.storage.sql.exec("INSERT OR REPLACE INTO settings (key, value) VALUES ('storage.version', '2')");
          }
          restart() {
            this.ctx.abort('Test DriveState restart');
          }
          dumpPrivateEntries() {
            return this.ctx.storage.sql.exec(
              'SELECT ownerId, path, parent, name, type, mountId FROM private_entries ORDER BY ownerId, path',
            ).toArray();
          }
          rawBackendSecret(id) {
            return this.ctx.storage.sql.exec('SELECT ciphertext FROM backend_secrets WHERE backendId = ?', id)
              .toArray()[0]?.ciphertext ?? null;
          }
        }
      `,
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    external: ['cloudflare:workers'],
    write: false,
  });
  const password = randomBytes(24).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const storageSecret = randomBytes(32).toString('hex');
  const salt = randomBytes(16);
  const passwordHash = pbkdf2Sync(password, salt, 10_000, 32, 'sha256').toString('hex');
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'drive-selftest',
          compatibilityDate: '2026-11-01',
          modules: true,
          script: bundle.outputFiles[0].text,
          bindings: {
            ADMIN_USERNAME: 'admin',
            ADMIN_PASSWORD_HASH: `pbkdf2-sha256:10000:${salt.toString('hex')}:${passwordHash}`,
            SESSION_SECRET: secret,
            STORAGE_SECRET: storageSecret,
            ALLOWED_ORIGINS: origin,
          },
          kvNamespaces: ['AUTH'],
          r2Buckets: ['BUCKET', 'PRIVATE_BUCKET'],
          durableObjects: {
            DRIVE_STATE: { className: 'DriveState', useSQLite: true },
            PUBLISH_QUEUE: { className: 'PublishQueue', useSQLite: true },
            LIMITER: { className: 'RateLimiter', useSQLite: true },
          },
        },
      ],
    }),
  );
  t.after(() => mf.dispose());

  const options = (cookie, data, method = 'POST') => ({ cookie, data, method });
  const decodeToken = (token) => JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
  const signToken = (payload) => {
    const value = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`;
  };
  const sessionCookie = (payload) => 'md_session=' + signToken(payload);

  let requestIp = 1;
  async function request(path, status, { cookie, data, method = 'GET', headers } = {}) {
    const binary = data instanceof Uint8Array;
    const response = await mf.dispatchFetch(origin + path, {
      method,
      body: binary || data === undefined ? data : JSON.stringify(data),
      headers: {
        origin,
        'CF-Connecting-IP': '192.0.2.' + ((requestIp++ % 250) + 1),
        ...(binary ? { 'content-length': String(data.length) } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
    });
    const expected = Array.isArray(status) ? status : [status];
    assert.ok(expected.includes(response.status), `${method} ${path} (expected ${status}, got ${response.status})`);
    return response;
  }
  async function login() {
    const response = await request('/api/admin/login', 200, options(null, { username: 'admin', password }));
    return response.headers.get('set-cookie').split(';', 1)[0];
  }
  const [publicBucket, privateBucket, owner, secondSession] = await Promise.all([
    mf.getR2Bucket('BUCKET'),
    mf.getR2Bucket('PRIVATE_BUCKET'),
    login(),
    login(),
  ]);
  const privateFileUrl = `/api/private/file/${sourcePath}`;
  const ownerPayload = decodeToken(owner.slice('md_session='.length));
  const metadata = { httpMetadata: { contentType: 'text/plain' } };
  const uploadRoute = '/api/private/upload';
  async function prepareUpload(cookie, path, name, data, overwrite = false) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const response = await request(
      uploadRoute + '/init',
      200,
      options(cookie, {
        path: mountPath(path),
        name,
        size: bytes.length,
        contentType: 'text/plain',
        overwrite,
      }),
    );
    const { token, partSize } = await response.json();
    const parts = [];
    for (let offset = 0; offset < bytes.length; offset += partSize) {
      const partNumber = offset / partSize + 1;
      const uploaded = await request(
        uploadRoute + '/part?part=' + partNumber + '&token=' + token,
        200,
        options(cookie, bytes.subarray(offset, offset + partSize), 'PUT'),
      );
      parts.push(await uploaded.json());
    }
    return { token, parts };
  }
  async function finishUpload(cookie, { token, parts }, status = 200) {
    return request(uploadRoute + '/complete?token=' + token, status, options(cookie, { parts }));
  }
  async function uploadPrivate(cookie, username, path, name, data, overwrite = false) {
    const prepared = await prepareUpload(cookie, path, name, data, overwrite);
    const key = `uploads/${username}/${path ? path + '/' : ''}${name}`;
    const { path: returned } = await (await finishUpload(cookie, prepared)).json();
    assert.equal(returned, mountPath(path ? `${path}/${name}` : name));
    const object = await privateBucket.head(key);
    assert.ok(object, `uploaded object missing at ${key}`);
    return object;
  }
  async function uploadPrivateAt(cookie, mount, path, name, data, overwrite = false) {
    const bytes = Buffer.from(data);
    const init = await request(
      '/api/private/upload/init',
      200,
      options(cookie, {
        path: path ? `${mount}/${path}` : mount,
        name,
        size: bytes.length,
        contentType: 'text/plain',
        overwrite,
      }),
    );
    const { token, partSize } = await init.json();
    const parts = [];
    for (let offset = 0; offset < bytes.length; offset += partSize) {
      const partNumber = offset / partSize + 1;
      const uploaded = await request(
        '/api/private/upload/part?part=' + partNumber + '&token=' + token,
        200,
        options(cookie, bytes.subarray(offset, offset + partSize), 'PUT'),
      );
      parts.push(await uploaded.json());
    }
    await finishUpload(cookie, { token, parts });
    const { mounts } = await storageSnapshot();
    const target = mounts.find((item) => item.space === 'private' && item.name === (mount || '/'));
    assert.ok(target);
    const key = `${target.rootPrefix}admin/${path ? path + '/' : ''}${name}`;
    assert.ok(await privateBucket.head(key), `uploaded object missing at ${key}`);
    return key;
  }

  const storageSnapshot = async () => (await request('/api/admin/storage', 200, { cookie: owner })).json();
  const createR2Backend = async (status, name, binding, mount) =>
    (
      await request(
        '/api/admin/storage/backends',
        status,
        options(owner, {
          kind: 'r2',
          name,
          config: { binding },
          mount,
        }),
      )
    ).json();

  await t.test('fresh storage stays empty until an administrator adds backends and mounts', async () => {
    const publicRoot = async () => (await (await request('/api/list', 200)).json()).entries;
    const privateRoot = async () => (await (await request('/api/private/list', 200, { cookie: owner })).json()).entries;
    const createBackend = (status, binding, mount) => createR2Backend(status, '手动添加的 R2', binding, mount);

    const objectKey = 'public/manual.txt';
    await publicBucket.put(objectKey, 'explicitly public', metadata);
    await request('/__test/restart-drive-state', 204);
    assert.deepEqual(await storageSnapshot(), { backends: [], mounts: [] });
    assert.deepEqual(await publicRoot(), []);
    assert.deepEqual(await privateRoot(), []);
    await request('/file/r2/manual.txt', 404);

    const unmounted = await createBackend(201, 'BUCKET');
    assert.equal(unmounted.mountCount, 0);
    assert.deepEqual(await publicRoot(), []);
    assert.deepEqual(await privateRoot(), []);

    const mismatch = await createBackend(400, 'PRIVATE_BUCKET', { space: 'public', name: 'wrong', rootPrefix: 'uploads' });
    assert.equal(mismatch.error, 'MOUNT_SPACE_MISMATCH');
    assert.deepEqual(
      (await storageSnapshot()).backends.map(({ id }) => id),
      [unmounted.id],
    );

    const privateBackend = await createBackend(201, 'PRIVATE_BUCKET', { space: 'private', name: 'personal', rootPrefix: 'uploads' });
    assert.equal(privateBackend.mountCount, 1);
    assert.deepEqual(await publicRoot(), []);
    assert.deepEqual(await privateRoot(), [{ type: 'folder', name: 'personal' }]);
    await request('/api/private/list?path=personal', 401);
    await request('/file/personal/manual.txt', 404);

    const publicBackend = await createBackend(201, 'BUCKET', { space: 'public', name: 'published', rootPrefix: 'public' });
    assert.equal(publicBackend.mountCount, 1);
    assert.deepEqual(await publicRoot(), [{ type: 'folder', name: 'published' }]);
    assert.equal(await (await request('/file/published/manual.txt', 200)).text(), 'explicitly public');

    for (const mount of (await storageSnapshot()).mounts) {
      await request('/api/admin/storage/mounts/' + mount.id, 200, options(owner, undefined, 'DELETE'));
    }
    for (const backend of [unmounted, privateBackend, publicBackend]) {
      await request('/api/admin/storage/backends/' + backend.id, 200, options(owner, undefined, 'DELETE'));
    }
    await publicBucket.delete(objectKey);
  });

  await t.test('storage upgrades preserve seeded and manual mounts, file paths and shares', async () => {
    const legacyPublicMount = 'mount-r2-public';
    const legacyPrivateMount = 'mount-r2-private';
    const legacyPublicBackend = 'backend-r2-public';
    const legacyPrivateBackend = 'backend-r2-private';
    await request(
      '/__test/mount',
      204,
      options(null, {
        id: legacyPublicMount,
        space: 'public',
        name: 'old-public',
        backendId: legacyPublicBackend,
        rootPrefix: 'old-public/',
        backendName: 'R2 公开区',
      }),
    );
    await request(
      '/__test/mount',
      204,
      options(null, {
        id: legacyPrivateMount,
        space: 'private',
        name: 'r2',
        backendId: legacyPrivateBackend,
        rootPrefix: 'old-private/',
        backendName: 'R2 私有区',
      }),
    );
    const legacyPublicKey = 'old-public/old.txt';
    await publicBucket.put(legacyPublicKey, 'legacy public data', metadata);
    const legacyPrivateKey = await uploadPrivateAt(owner, 'r2', '', 'old.txt', 'legacy private data');
    const legacyPrivateFile = await privateBucket.head(legacyPrivateKey);
    const legacyShare = await (
      await request(
        '/api/shares',
        201,
        options(owner, {
          path: 'r2/old.txt',
          version: legacyPrivateFile.version,
        }),
      )
    ).json();
    const protectedShare = await (
      await request(
        '/api/shares',
        201,
        options(owner, {
          path: 'r2/old.txt',
          version: legacyPrivateFile.version,
          password: 'legacy-share-password',
        }),
      )
    ).json();
    const unlock = await request(
      `/api/share/${protectedShare.id}/unlock`,
      200,
      options(null, {
        password: 'legacy-share-password',
      }),
    );
    const shareCookie = unlock.headers.get('set-cookie').split(';')[0];
    const legacyPath = 'r2/renamed.txt';
    const legacyFileUrl = '/api/private/file/' + legacyPath;
    await request(
      '/api/private/move',
      200,
      options(owner, {
        folder: 'r2',
        files: [{ path: 'r2/old.txt', version: legacyPrivateFile.version, name: 'renamed.txt' }],
      }),
    );

    await createR2Backend(201, 'R2 公开区', 'BUCKET', {
      space: 'public',
      name: 'manual-public',
      rootPrefix: 'manual-public/',
    });
    await request(
      '/api/admin/storage/mounts',
      201,
      options(owner, {
        space: 'private',
        name: 'manual-private',
        backendId: legacyPrivateBackend,
        rootPrefix: 'retained/',
      }),
    );
    const retainedKey = await uploadPrivateAt(owner, 'manual-private', '', 'keep.txt', 'retained private data');
    const retainedFile = await privateBucket.head(retainedKey);
    const retainedShare = await (
      await request(
        '/api/shares',
        201,
        options(owner, {
          path: 'manual-private/keep.txt',
          version: retainedFile.version,
        }),
      )
    ).json();
    await request('/api/folder-shortcuts', 200, options(owner, { space: 'public', path: 'old-public', action: 'favorite' }));
    await request('/api/folder-shortcuts', 200, options(owner, { space: 'private', path: 'manual-private', action: 'favorite' }));
    await request(
      `/api/admin/storage/mounts/${legacyPublicMount}`,
      200,
      options(
        owner,
        {
          writable: false,
          sortOrder: 12,
        },
        'PUT',
      ),
    );
    assert.equal(await (await request('/file/old-public/old.txt', 200)).text(), 'legacy public data');
    await request(legacyFileUrl, 200, { cookie: owner });
    const before = await storageSnapshot();

    await request('/__test/prepare-storage-upgrade', 204);
    await request('/__test/restart-drive-state', 204);
    const after = await storageSnapshot();
    assert.deepEqual(after, before);
    const publicList = await (await request('/api/list?path=old-public&browse=1', 200)).json();
    assert.deepEqual(
      publicList.entries.map(({ name }) => name),
      ['old.txt'],
    );
    const privateList = await (await request('/api/private/list?path=r2&browse=1', 200, { cookie: owner })).json();
    assert.deepEqual(
      privateList.entries.map(({ name, version }) => ({ name, version })),
      [{ name: 'renamed.txt', version: legacyPrivateFile.version }],
    );
    assert.equal(await (await request('/file/old-public/old.txt', 200)).text(), 'legacy public data');
    assert.equal(await (await request(legacyFileUrl, 200, { cookie: owner })).text(), 'legacy private data');
    await request(legacyFileUrl, 401);
    await request('/api/private/file/r2/old.txt', 404, { cookie: owner });
    assert.equal(await (await request(`/api/share/${legacyShare.id}/file`, 200)).text(), 'legacy private data');
    await request(`/api/share/${protectedShare.id}/file`, 401);
    assert.equal(await (await request(`/api/share/${protectedShare.id}/file`, 200, { cookie: shareCookie })).text(), 'legacy private data');
    assert.equal(await (await publicBucket.get(legacyPublicKey)).text(), 'legacy public data');
    assert.equal(await (await privateBucket.get(legacyPrivateKey)).text(), 'legacy private data');
    assert.equal(await (await request(`/api/share/${retainedShare.id}/file`, 200)).text(), 'retained private data');
    const entries = await (await request('/__test/private-entries', 200)).json();
    assert.ok(entries.some(({ mountId, path }) => mountId === legacyPrivateMount && path === legacyPath));
    const shortcuts = await (await request('/api/folder-shortcuts', 200, { cookie: owner })).json();
    assert.deepEqual(
      shortcuts.favorites.sort((a, b) => a.space.localeCompare(b.space)),
      [
        { space: 'private', path: 'manual-private' },
        { space: 'public', path: 'old-public' },
      ],
    );
    await request('/__test/restart-drive-state', 204);
    assert.deepEqual(await storageSnapshot(), after);
    assert.equal(await (await request(`/api/share/${legacyShare.id}/file`, 200)).text(), 'legacy private data');

    const privateMountRoute = `/api/admin/storage/mounts/${legacyPrivateMount}`;
    await request(privateMountRoute, 200, options(owner, undefined, 'DELETE'));
    const detached = await storageSnapshot();
    assert.equal(detached.mounts.find(({ id }) => id === legacyPrivateMount).enabled, false);
    await request('/__test/restart-drive-state', 204);
    assert.deepEqual(await storageSnapshot(), detached);
    await request(legacyFileUrl, 404, { cookie: owner });
    await request(`/api/share/${legacyShare.id}/file`, 404);
    await request(privateMountRoute + '/restore', 200, options(owner, {}));
    assert.equal(await (await request(`/api/share/${legacyShare.id}/file`, 200)).text(), 'legacy private data');

    for (const mount of after.mounts) {
      await request('/api/admin/storage/mounts/' + mount.id, 200, options(owner, undefined, 'DELETE'));
    }
    for (const backend of after.backends) {
      await request('/api/admin/storage/backends/' + backend.id, 200, options(owner, undefined, 'DELETE'));
    }

    const reattached = await createR2Backend(201, 'Reattached private R2', 'PRIVATE_BUCKET', {
      space: 'private',
      name: 'recovered',
      rootPrefix: 'old-private/',
      writable: false,
    });
    const reattachedMount = (await storageSnapshot()).mounts.find(({ backendId }) => backendId === reattached.id);
    const recoveredUrl = '/api/private/file/recovered/old.txt';
    await request(recoveredUrl, 404, { cookie: owner });
    const restored = await request(
      `/api/admin/storage/mounts/${reattachedMount.id}/import`,
      200,
      options(owner, {
        accountId: 'owner',
      }),
    );
    assert.deepEqual(await restored.json(), { imported: 1, existing: 0, skipped: 0, cursor: null });
    assert.equal(await (await request(recoveredUrl, 200, { cookie: owner })).text(), 'legacy private data');
    assert.equal((await privateBucket.head(legacyPrivateKey)).version, legacyPrivateFile.version);
    await request(`/api/admin/storage/mounts/${reattachedMount.id}`, 200, options(owner, undefined, 'DELETE'));
    await request(`/api/admin/storage/backends/${reattached.id}`, 200, options(owner, undefined, 'DELETE'));
    await request('/__test/restart-drive-state', 204);
    assert.deepEqual(await storageSnapshot(), { backends: [], mounts: [] });
  });

  const publicBackend = await createR2Backend(201, 'Test public R2', 'BUCKET', {
    space: 'public',
    name: 'r2',
    rootPrefix: 'public/',
  });
  const privateBackend = await createR2Backend(201, 'Test private R2', 'PRIVATE_BUCKET', {
    space: 'private',
    name: 'r2',
    rootPrefix: 'uploads/',
  });
  const publicMount = (await storageSnapshot()).mounts.find(({ space }) => space === 'public');

  const privateFile = await uploadPrivate(owner, 'admin', folder, 'private.txt', 'private file');
  await publicBucket.put(`public/${source}`, 'public file', metadata);

  await t.test('private quotas persist and serialize uploads, overwrites and imports', async () => {
    const account = { id: 'quota-test', username: 'quota-user', role: 'member' };
    const payload = { typ: 'session-v3', id: randomUUID(), sub: account.id, exp: ownerPayload.exp };
    await request('/__test/fixtures', 204, options(null, { account, id: payload.id, expires: payload.exp * 1000 }));
    const member = sessionCookie(payload);
    const accountPath = `/api/admin/accounts/${account.id}`;
    const detail = async () => (await request(accountPath, 200, { cookie: owner })).json();
    const setQuota = async (quotaBytes) => {
      const response = await request(`${accountPath}/quota`, 200, options(owner, { quotaBytes }));
      assert.deepEqual(await response.json(), { quotaBytes });
    };

    assert.equal((await detail()).quotaBytes, null);
    await request(`${accountPath}/quota`, 403, options(member, { quotaBytes: 7 }));
    for (const quotaBytes of [undefined, -1, 0.5, '7', Number.MAX_SAFE_INTEGER + 1]) {
      const invalid = await request(`${accountPath}/quota`, 400, options(owner, { quotaBytes }));
      assert.equal((await invalid.json()).error, 'BAD_QUOTA');
    }
    await setQuota(7);
    await request('/__test/restart-drive-state', 204);
    const listing = await (await request('/api/admin/accounts', 200, { cookie: owner })).json();
    assert.equal(listing.accounts.find(({ id }) => id === account.id).quotaBytes, 7);

    const tooBig = await request(
      `${uploadRoute}/init?account=${account.id}`,
      409,
      options(owner, {
        path: mountPath(''),
        name: 'too-big.txt',
        size: 8,
      }),
    );
    assert.equal((await tooBig.json()).error, 'QUOTA_EXCEEDED');

    const first = await prepareUpload(member, '', 'first.txt', '1234');
    const second = await prepareUpload(member, '', 'second.txt', '5678');
    const partMismatch = await request(
      `${uploadRoute}/part?part=1&token=${first.token}`,
      400,
      options(member, Buffer.from('too large'), 'PUT'),
    );
    assert.equal((await partMismatch.json()).error, 'BAD_PART_SIZE');
    await finishUpload(member, { token: first.token, parts: [{ ...first.parts[0], partNumber: 2 }] }, 400);

    const results = await Promise.all([first, second].map((upload) => finishUpload(member, upload, [200, 409])));
    assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
    const winner = results.findIndex(({ status }) => status === 200);
    const path = (await results[winner].json()).path;
    assert.equal((await results[1 - winner].json()).error, 'QUOTA_EXCEEDED');
    assert.deepEqual((await detail()).usage, { bytes: 4, files: 1 });

    await setQuota(0);
    await finishUpload(member, [first, second][winner]);
    const name = path.split('/').at(-1);
    await uploadPrivate(member, account.username, '', name, '12', true);
    assert.deepEqual((await detail()).usage, { bytes: 2, files: 1 });
    await request('/api/private/file', 200, options(member, { path }, 'DELETE'));
    await setQuota(4);
    await finishUpload(member, [first, second][1 - winner]);
    assert.deepEqual((await detail()).usage, { bytes: 4, files: 1 });

    const mount = (await storageSnapshot()).mounts.find(({ backendId }) => backendId === privateBackend.id);
    const importPath = `/api/admin/storage/mounts/${mount.id}/import`;
    await Promise.all(['a.txt', 'b.txt'].map((name) => privateBucket.put(`uploads/${account.username}/import/${name}`, 'abc', metadata)));
    await setQuota(8);
    const rejected = await request(importPath, 409, options(owner, { accountId: account.id }));
    assert.equal((await rejected.json()).error, 'QUOTA_EXCEEDED');
    assert.deepEqual((await detail()).usage, { bytes: 4, files: 1 });
    await setQuota(10);
    const imported = await request(importPath, 200, options(owner, { accountId: account.id }));
    assert.equal((await imported.json()).imported, 2);
    assert.deepEqual((await detail()).usage, { bytes: 10, files: 3 });

    await setQuota(null);
    const legacyKey = `uploads/${account.username}/unlimited.txt`;
    const writeId = 'old-client-upload';
    const legacyUpload = await privateBucket.createMultipartUpload(legacyKey, { customMetadata: { midoriUploadId: writeId } });
    const legacyPart = await legacyUpload.uploadPart(1, 'unlimited');
    const legacy = {
      typ: 'upload',
      k: legacyKey,
      u: legacyUpload.uploadId,
      m: mount.id,
      prefixRevision: mount.prefixRevision,
      space: 'private',
      accountId: account.id,
      ownerId: account.id,
      exp: Math.floor(Date.now() / 1000) + 60,
      privateUpload: { ownerId: account.id, path: mountPath('unlimited.txt'), expectedVersion: null, writeId, mountId: mount.id },
    };
    await setQuota(10);
    const restart = await finishUpload(member, { parts: [legacyPart], token: signToken(legacy) }, 401);
    assert.equal((await restart.json()).error, 'BAD_UPLOAD_TOKEN');
    await setQuota(null);
    await uploadPrivate(member, account.username, '', 'unlimited.txt', 'unlimited');
  });

  await t.test('private reads and logout are scoped to an active session', async () => {
    assert.equal(ownerPayload.sub, 'owner');
    const previousCookie = sessionCookie({ ...ownerPayload, typ: 'session-v2', sub: 'admin' });
    await request(privateFileUrl, 200, { cookie: previousCookie, method: 'HEAD' });
    for (const endpoint of [
      '/api/private/list',
      '/api/private/size',
      '/api/private/readme',
      privateFileUrl,
      '/api/shares',
      '/api/publish',
    ]) {
      const denied = await request(endpoint, 401);
      assert.match(denied.headers.get('cache-control'), /no-store/);
    }
    await request(privateFileUrl, 401, { method: 'HEAD', headers: { 'if-none-match': privateFile.httpEtag } });
    const authorized = await request(privateFileUrl, 200, { cookie: owner });
    assert.equal(await authorized.text(), 'private file');
    assert.match(authorized.headers.get('cache-control'), /no-store/);
    assert.equal(await (await request(`/file/${sourcePath}`, 200)).text(), 'public file');
    assert.notEqual(owner, secondSession);
    await request('/api/admin/logout', 200, options(secondSession));
    await request(privateFileUrl, 401, { cookie: secondSession });
    await request(privateFileUrl, 200, { cookie: owner, method: 'HEAD' });
  });

  await t.test('malformed session cookies are treated as signed out', async () => {
    const response = await request('/api/admin/session', 200, { cookie: 'md_session=a.b' });
    assert.equal((await response.json()).authenticated, false);
  });

  await t.test('WebAuthn challenges are single-use', async () => {
    const optionsResponse = await request('/api/admin/passkey/register/options', 200, options(owner));
    const challengeCookie = optionsResponse.headers.get('set-cookie').split(';', 1)[0];
    const body = {
      id: 'not-a-real-credential',
      response: {
        clientDataJSON: Buffer.from('{}').toString('base64url'),
        attestationObject: Buffer.from('a').toString('base64url'),
      },
    };
    await request('/api/admin/passkey/register/verify', 400, {
      cookie: `${owner}; ${challengeCookie}`,
      data: body,
      method: 'POST',
    });
    await request('/api/admin/passkey/register/verify', 401, {
      cookie: `${owner}; ${challengeCookie}`,
      data: body,
      method: 'POST',
    });
  });

  await t.test('legacy passkeys migrate to the owner account index', async () => {
    const kv = await mf.getKVNamespace('AUTH');
    const credential = {
      id: 'legacy-passkey',
      jwk: { kty: 'EC', crv: 'P-256', x: 'AA', y: 'AA' },
      alg: -7,
      signCount: 0,
      createdAt: new Date().toISOString(),
      label: '旧密钥',
    };
    await kv.put('passkey:legacy-passkey', JSON.stringify(credential));
    await kv.put('passkeys:index', JSON.stringify(['legacy-passkey']));

    const session = await (await request('/api/admin/session', 200, { cookie: owner })).json();
    assert.ok(session.passkeys.some((item) => item.id === 'legacy-passkey'));
    const migrated = await kv.get('passkey:legacy-passkey', 'json');
    assert.equal(migrated.accountId, 'owner');
    assert.equal(await kv.get('passkeys:index'), null);
    const index = await kv.get('passkeys:index:owner', 'json');
    assert.ok(index.includes('legacy-passkey'));
  });

  await t.test('members have isolated spaces and can manage their own files', async () => {
    const memberPassword = randomBytes(18).toString('hex');
    const memberSalt = randomBytes(16);
    const memberHash = pbkdf2Sync(memberPassword, memberSalt, 10_000, 32, 'sha256').toString('hex');
    const account = {
      id: 'readonly-account',
      username: 'reader',
      role: 'member',
      passwordHash: `pbkdf2-sha256:10000:${memberSalt.toString('hex')}:${memberHash}`,
    };
    const payload = { typ: 'session-v3', id: randomUUID(), sub: account.id, exp: ownerPayload.exp };
    await request('/__test/fixtures', 204, options(null, { account, id: payload.id, expires: payload.exp * 1000 }));
    const cookie = sessionCookie(payload);

    const loginResponse = await request(
      '/api/admin/login',
      200,
      options(null, {
        username: account.username,
        password: memberPassword,
      }),
    );
    assert.ok(loginResponse.headers.get('set-cookie').includes('md_session='));

    const session = await (await request('/api/admin/session', 200, { cookie })).json();
    assert.equal(session.username, 'reader');
    assert.deepEqual(session.permissions, [
      'private:read',
      'private:upload',
      'private:manage',
      'shares:manage',
      'passkeys:manage',
      'shortcuts:manage',
    ]);
    assert.deepEqual(session.passkeys, []);

    // The owner's files are not part of the member's tree.
    const empty = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie })).json();
    assert.deepEqual(empty.entries, []);
    await request(privateFileUrl, 404, { cookie, method: 'HEAD' });
    await request(privateFileUrl + '?account=owner', 403, { cookie, method: 'HEAD' });

    const memberFile = await uploadPrivate(cookie, 'reader', folder, 'member.txt', 'member file');
    assert.ok(memberFile);
    const memberPath = mountPath(`${folder}/member.txt`);
    const memberList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie })).json();
    assert.deepEqual(
      memberList.entries.map(({ name }) => name),
      ['member.txt'],
    );
    const memberVersion = memberList.entries[0].version;

    const ownerList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: owner })).json();
    assert.ok(!ownerList.entries.some(({ name }) => name === 'member.txt'));

    // The administrator can inspect and operate on the member's tree explicitly.
    const adminView = await (
      await request(`/api/private/list?path=${mountPath(folder)}&account=${account.id}`, 200, { cookie: owner })
    ).json();
    assert.deepEqual(
      adminView.entries.map(({ name }) => name),
      ['member.txt'],
    );
    const adminRead = await request(`/api/private/file/${memberPath}?account=${account.id}`, 200, { cookie: owner });
    assert.equal(await adminRead.text(), 'member file');

    const memberSearch = '/api/private/search?q=MEMBER';
    const searchPaths = async (path, cookie) => (await (await request(path, 200, { cookie })).json()).files.map((file) => file.path);
    assert.deepEqual(await searchPaths(memberSearch, cookie), [memberPath]);
    assert.deepEqual(await searchPaths(memberSearch, owner), []);
    assert.deepEqual(await searchPaths(`${memberSearch}&account=${account.id}`, owner), [memberPath]);
    await request(memberSearch + '&account=owner', 403, { cookie });

    const share = await (
      await request(
        '/api/shares',
        201,
        options(cookie, {
          path: memberPath,
          version: memberVersion,
        }),
      )
    ).json();
    assert.equal(share.owner, 'reader');
    const ownerShares = await (await request('/api/shares', 200, { cookie: owner })).json();
    assert.ok(ownerShares.shares.some(({ id, owner: shareOwner }) => id === share.id && shareOwner === 'reader'));

    // Member management APIs stay administrator-only.
    for (const [method, endpoint] of [
      ['GET', '/api/publish'],
      ['POST', '/api/publish'],
      ['POST', '/api/publish/retry'],
      ['GET', '/api/admin/storage'],
      ['POST', '/api/admin/storage/backends'],
      ['POST', '/api/admin/storage/mounts'],
      ['GET', '/api/admin/accounts'],
      ['POST', `/api/admin/storage/mounts/${publicMount.id}/import`],
      ['POST', '/api/admin/invites'],
    ]) {
      await request(endpoint, 403, { method, cookie });
    }
    await request('/api/shares', 200, options(cookie, { id: share.id }, 'DELETE'));
    await request('/api/private/file', 200, options(cookie, { path: memberPath, folder: false }, 'DELETE'));
    await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie }).then(async (response) => {
      assert.deepEqual((await response.json()).entries, []);
    });
    await request('/api/share/' + share.id + '/file', 404);
    await request('/api/admin/logout', 200, options(cookie));
    await request(privateFileUrl, 401, { cookie });
  });

  await t.test('administrators create invite-only accounts and manage their lifecycle', async () => {
    const lastAdmin = await request('/api/admin/accounts/owner/disable', 409, options(owner, {}, 'POST'));
    assert.equal((await lastAdmin.json()).error, 'LAST_ADMIN');

    const invite = await (await request('/api/admin/invites', 201, options(owner, {}))).json();
    assert.ok(invite.code);

    const memberPassword = 'newbie-password-1';
    const join = await request(
      '/api/join',
      201,
      options(null, {
        code: invite.code,
        username: 'newbie',
        password: memberPassword,
        displayName: '新成员',
      }),
    );
    const newbieCookie = join.headers.get('set-cookie').split(';', 1)[0];
    assert.ok(newbieCookie.startsWith('md_session='));
    await request(
      '/api/join',
      400,
      options(null, {
        code: invite.code,
        username: 'newbie2',
        password: memberPassword,
      }),
    );

    const newbieSession = await (await request('/api/admin/session', 200, { cookie: newbieCookie })).json();
    assert.equal(newbieSession.username, 'newbie');
    assert.equal(newbieSession.displayName, '新成员');
    assert.equal(newbieSession.role, 'member');
    assert.equal(newbieSession.mustChangePassword, false);

    // The invited member cannot read the owner's tree or impersonate it.
    await request(privateFileUrl, 404, { cookie: newbieCookie, method: 'HEAD' });
    await request(privateFileUrl + '?account=owner', 403, { cookie: newbieCookie, method: 'HEAD' });

    const accounts = await (await request('/api/admin/accounts', 200, { cookie: owner })).json();
    const newbie = accounts.accounts.find((account) => account.username === 'newbie');
    assert.ok(newbie);
    assert.equal(newbie.role, 'member');
    assert.equal(newbie.status, 'active');
    assert.equal(newbie.usage.files, 0);
    assert.ok(accounts.invites.some((entry) => entry.id === invite.id && entry.usedBy === newbie.id));

    // Browser GETs do not send an Origin header; read-only account endpoints must
    // still work without the CSRF check.
    const browserList = await mf.dispatchFetch(origin + '/api/admin/accounts', { headers: { cookie: owner } });
    assert.equal(browserList.status, 200);
    const browserDetail = await mf.dispatchFetch(origin + `/api/admin/accounts/${newbie.id}`, { headers: { cookie: owner } });
    assert.equal(browserDetail.status, 200);
    assert.equal((await browserDetail.json()).username, 'newbie');

    const reset = await (await request(`/api/admin/accounts/${newbie.id}/reset-password`, 200, options(owner, {}))).json();
    assert.ok(reset.password);
    await request('/api/admin/session', 200, { cookie: newbieCookie }).then(async (response) => {
      assert.equal((await response.json()).authenticated, false);
    });
    const tempLogin = await request('/api/admin/login', 200, options(null, { username: 'newbie', password: reset.password }));
    const tempCookie = tempLogin.headers.get('set-cookie').split(';', 1)[0];
    const forced = await (await request('/api/admin/session', 200, { cookie: tempCookie })).json();
    assert.equal(forced.mustChangePassword, true);
    const nextPassword = 'newbie-password-2';
    await request(
      '/api/admin/password',
      200,
      options(tempCookie, {
        currentPassword: reset.password,
        newPassword: nextPassword,
      }),
    );
    await request('/api/admin/login', 401, options(null, { username: 'newbie', password: memberPassword }));
    const relogin = await request('/api/admin/login', 200, options(null, { username: 'newbie', password: nextPassword }));
    const reloginCookie = relogin.headers.get('set-cookie').split(';', 1)[0];

    await request(`/api/admin/accounts/${newbie.id}/disable`, 200, options(owner, {}));
    await request('/api/admin/session', 200, { cookie: reloginCookie }).then(async (response) => {
      assert.equal((await response.json()).authenticated, false);
    });
    await request('/api/admin/login', 401, options(null, { username: 'newbie', password: nextPassword }));
    await request(`/api/admin/accounts/${newbie.id}/enable`, 200, options(owner, {}));
    await request('/api/admin/login', 200, options(null, { username: 'newbie', password: nextPassword }));

    const promote = await (await request(`/api/admin/accounts/${newbie.id}/role`, 200, options(owner, { role: 'administrator' }))).json();
    assert.equal(promote.ok, true);
    const demote = await (await request(`/api/admin/accounts/${newbie.id}/role`, 200, options(owner, { role: 'member' }))).json();
    assert.equal(demote.ok, true);

    const revoked = await (await request('/api/admin/invites', 201, options(owner, {}))).json();
    await request(`/api/admin/invites/${revoked.id}`, 200, options(owner, {}, 'DELETE'));
    await request(
      '/api/join',
      400,
      options(null, {
        code: revoked.code,
        username: 'newbie3',
        password: memberPassword,
      }),
    );
  });

  await t.test('the old files prefix and grants remain outside the new catalog', async () => {
    const legacyPath = mountPath(`${folder}/legacy.txt`);
    const legacyKey = `files/${folder}/legacy.txt`;
    const object = await privateBucket.put(legacyKey, 'legacy file', metadata);
    const legacy = await (
      await request(
        '/__test/fixtures',
        200,
        options(null, {
          path: legacyPath,
          version: object.version,
          legacy: true,
        }),
      )
    ).json();
    await request('/api/private/file/' + legacyPath, 404, { cookie: owner });
    await request('/api/share/' + legacy.id, 404);
    await request('/api/share/' + legacy.id + '/file', 404, { method: 'HEAD' });
    const list = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: owner })).json();
    assert.ok(!list.entries.some(({ name }) => name === 'legacy.txt'));
    assert.equal(await (await privateBucket.get(legacyKey)).text(), 'legacy file');
  });

  await t.test('shared empty folders appear by logical path and can be deleted', async () => {
    const path = mountPath('子目录');
    await request('/api/private/mkdir', 200, options(owner, { path, name: '空目录' }));
    const root = await (await request(`/api/private/list?path=${mountPath('')}`, 200, { cookie: owner })).json();
    assert.deepEqual(
      root.entries.find(({ name }) => name === '子目录'),
      { type: 'folder', name: '子目录' },
    );
    const list = await (await request('/api/private/list?path=' + encodeURIComponent(path), 200, { cookie: owner })).json();
    assert.deepEqual(list.entries, [{ type: 'folder', name: '空目录' }]);
    await request('/api/private/file', 409, options(owner, { path, folder: true }, 'DELETE'));
    await request('/api/private/file', 200, options(owner, { path: path + '/空目录', folder: true }, 'DELETE'));
    const after = await (await request(`/api/private/list?path=${mountPath('')}`, 200, { cookie: owner })).json();
    assert.ok(!after.entries.some(({ name }) => name === '子目录'));
  });

  await t.test('the root lists mounts and cross-mount moves are rejected', async () => {
    await request(
      '/__test/mount',
      204,
      options(null, {
        id: 'mount-m2',
        space: 'private',
        name: 'm2',
        backendId: privateBackend.id,
        rootPrefix: 'm2/',
      }),
    );
    const publicRoot = await (await request('/api/list', 200)).json();
    assert.deepEqual(publicRoot.entries, [{ type: 'folder', name: 'r2' }]);
    const privateRoot = await (await request('/api/private/list', 200, { cookie: owner })).json();
    assert.deepEqual(privateRoot.entries, [
      { type: 'folder', name: 'r2' },
      { type: 'folder', name: 'm2' },
    ]);

    const bytes = Buffer.from('m2 content');
    const init = await (
      await request(
        '/api/private/upload/init',
        200,
        options(owner, {
          path: 'm2',
          name: 'm2.txt',
          size: bytes.length,
          contentType: 'text/plain',
        }),
      )
    ).json();
    const part = await request('/api/private/upload/part?part=1&token=' + init.token, 200, options(owner, bytes, 'PUT'));
    const completed = await request(
      '/api/private/upload/complete?token=' + init.token,
      200,
      options(owner, {
        parts: [await part.json()],
      }),
    );
    assert.equal((await completed.json()).path, 'm2/m2.txt');
    assert.ok(await privateBucket.head('m2/admin/m2.txt'));
    assert.equal(await (await request('/api/private/file/m2/m2.txt', 200, { cookie: owner })).text(), 'm2 content');
    const m2List = await (await request('/api/private/list?path=m2', 200, { cookie: owner })).json();
    const m2Version = m2List.entries.find(({ name }) => name === 'm2.txt').version;
    const share = await (await request('/api/shares', 201, options(owner, { path: 'm2/m2.txt', version: m2Version }))).json();
    assert.equal(await (await request('/api/share/' + share.id + '/file', 200)).text(), 'm2 content');

    const r2File = await uploadPrivate(owner, 'admin', '', 'r2-file.txt', 'r2 content');
    const moved = await request(
      '/api/private/move',
      400,
      options(owner, {
        folder: 'm2',
        files: [{ path: 'r2/r2-file.txt', version: r2File.version }],
      }),
    );
    assert.equal((await moved.json()).error, 'CROSS_MOUNT_MOVE');
    assert.equal(await (await request('/api/private/file/r2/r2-file.txt', 200, { cookie: owner })).text(), 'r2 content');
  });

  await t.test('mounts can be renamed and restored without moving objects', async () => {
    const m2List = await (await request('/api/private/list?path=m2', 200, { cookie: owner })).json();
    const version = m2List.entries.find(({ name }) => name === 'm2.txt').version;
    const share = await (await request('/api/shares', 201, options(owner, { path: 'm2/m2.txt', version }))).json();
    await request(
      '/api/folder-shortcuts',
      200,
      options(owner, {
        space: 'private',
        path: 'm2',
        action: 'favorite',
      }),
    );

    await request('/api/admin/storage/mounts/mount-m2', 200, options(owner, { name: 'm2ren' }, 'PUT'));
    await request('/api/private/file/m2/m2.txt', 404, { cookie: owner });
    assert.equal(await (await request('/api/private/file/m2ren/m2.txt', 200, { cookie: owner })).text(), 'm2 content');
    assert.equal(await (await request('/api/share/' + share.id + '/file', 200)).text(), 'm2 content');

    const shortcuts = await (await request('/api/folder-shortcuts', 200, { cookie: owner })).json();
    assert.ok(shortcuts.favorites.some(({ path }) => path === 'm2ren'));
    const root = await (await request('/api/private/list', 200, { cookie: owner })).json();
    assert.deepEqual(
      root.entries.map(({ name }) => name),
      ['r2', 'm2ren'],
    );

    await request(
      '/api/admin/storage/mounts/mount-m2',
      200,
      options(
        owner,
        {
          rootPrefix: 'elsewhere/',
        },
        'PUT',
      ),
    );
    await request('/api/private/file/m2ren/m2.txt', 404, { cookie: owner });
    await request('/api/share/' + share.id + '/file', 404);
    assert.equal(await (await privateBucket.get('m2/admin/m2.txt')).text(), 'm2 content');
    await request('/api/admin/storage/mounts/mount-m2', 200, options(owner, { rootPrefix: 'm2/' }, 'PUT'));

    await request('/api/admin/storage/mounts/mount-m2', 200, options(owner, {}, 'DELETE'));
    await request('/api/private/file/m2ren/m2.txt', 404, { cookie: owner });
    const hidden = await (await request('/api/private/list', 200, { cookie: owner })).json();
    assert.deepEqual(
      hidden.entries.map(({ name }) => name),
      ['r2'],
    );

    await request('/api/admin/storage/mounts/mount-m2/restore', 200, options(owner, {}, 'POST'));
    assert.equal(await (await request('/api/private/file/m2ren/m2.txt', 200, { cookie: owner })).text(), 'm2 content');
    await request(
      '/api/folder-shortcuts',
      200,
      options(owner, {
        space: 'private',
        path: 'm2ren',
        action: 'unfavorite',
      }),
    );
    const cleaned = await (await request('/api/folder-shortcuts', 200, { cookie: owner })).json();
    assert.ok(!cleaned.favorites.some(({ path }) => path === 'm2ren'), JSON.stringify(cleaned));
  });

  await t.test('storage administration encrypts secrets and guards mounts', async () => {
    const snapshot = await (await request('/api/admin/storage', 200, { cookie: owner })).json();
    assert.equal(snapshot.backends.length, 2);
    assert.equal(snapshot.mounts.length, 3);
    assert.ok(snapshot.backends.every((backend) => backend.config.accessKeyId === undefined));

    const created = await (
      await request(
        '/api/admin/storage/backends',
        201,
        options(owner, {
          kind: 's3',
          name: '测试 S3',
          config: {
            endpoint: 'https://s3.example.invalid',
            region: 'auto',
            bucket: 'midori-test',
            addressingMode: 'path',
          },
          credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'super-secret-value' },
        }),
      )
    ).json();
    assert.equal(created.hasSecret, true);
    assert.equal(created.config.bucket, 'midori-test');
    assert.equal(JSON.stringify(created).includes('super-secret-value'), false);

    const raw = await (await request('/__test/backend-secret?id=' + created.id, 200)).json();
    assert.ok(raw.ciphertext.startsWith('v1.'));
    assert.equal(raw.ciphertext.includes('super-secret-value'), false);
    assert.equal(raw.ciphertext.includes('AKIAEXAMPLE'), false);

    const mount = await (
      await request(
        '/api/admin/storage/mounts',
        201,
        options(owner, {
          space: 'public',
          name: 's3m',
          backendId: created.id,
          rootPrefix: 's3m/',
        }),
      )
    ).json();
    assert.equal(mount.name, 's3m');

    const credentials = await (await request('/__test/credentials?id=' + created.id, 200)).json();
    assert.equal(credentials.accessKeyId, 'AKIAEXAMPLE');
    assert.equal(credentials.secretAccessKey, 'super-secret-value');
    const capabilities = await (await request('/__test/mount-backend?space=public&name=s3m', 200)).json();
    assert.deepEqual(capabilities.capabilities.sort(), ['batchDelete', 'multipart', 'serverSideCopy']);

    const root = await (await request('/api/list', 200)).json();
    assert.deepEqual(
      root.entries.map(({ name }) => name),
      ['r2', 's3m'],
    );

    const overlap = await request(
      '/api/admin/storage/mounts',
      409,
      options(owner, {
        space: 'public',
        name: 's3m2',
        backendId: created.id,
        rootPrefix: 's3m/nested/',
      }),
    );
    assert.equal((await overlap.json()).error, 'MOUNT_PREFIX_OVERLAP');

    const mismatch = await request(
      '/api/admin/storage/mounts',
      400,
      options(owner, {
        space: 'public',
        name: 'leak',
        backendId: privateBackend.id,
        rootPrefix: 'leak/',
      }),
    );
    assert.equal((await mismatch.json()).error, 'MOUNT_SPACE_MISMATCH');

    const inUse = await request('/api/admin/storage/backends/' + created.id, 409, options(owner, {}, 'DELETE'));
    assert.equal((await inUse.json()).error, 'BACKEND_IN_USE');

    await request(`/api/admin/storage/backends/${publicBackend.id}/test`, 200, options(owner, {}, 'POST'));

    await request('/api/admin/storage/mounts/' + mount.id, 200, options(owner, {}, 'DELETE'));
    await request('/api/admin/storage/backends/' + created.id, 200, options(owner, {}, 'DELETE'));

    const unmounted = await request(`/api/admin/storage/mounts/${publicMount.id}`, 200, options(owner, undefined, 'DELETE'));
    assert.equal((await unmounted.json()).disabled, true);
    await request(`/file/${sourcePath}`, 404);
    await request(`/api/admin/storage/mounts/${publicMount.id}/restore`, 200, options(owner, {}));
    assert.equal(await (await request(`/file/${sourcePath}`, 200)).text(), 'public file');
  });

  await t.test('mount renames are case-sensitive and rewrite the root row exactly', async () => {
    await request(
      '/__test/mount',
      204,
      options(null, {
        id: 'mount-mm',
        space: 'private',
        name: 'mm',
        backendId: privateBackend.id,
        rootPrefix: 'mm/',
      }),
    );
    await request(
      '/__test/mount',
      204,
      options(null, {
        id: 'mount-MM',
        space: 'private',
        name: 'MM',
        backendId: privateBackend.id,
        rootPrefix: 'MM/',
      }),
    );
    assert.equal(await uploadPrivateAt(owner, 'mm', '', 'a.txt', 'mm content'), 'mm/admin/a.txt');
    assert.equal(await uploadPrivateAt(owner, 'MM', '', 'keep.txt', 'upper content'), 'MM/admin/keep.txt');

    await request('/api/admin/storage/mounts/mount-mm', 200, options(owner, { name: 'mm-renamed' }, 'PUT'));

    const upper = await (await request('/api/private/list?path=MM', 200, { cookie: owner })).json();
    assert.deepEqual(
      upper.entries.map(({ name }) => name),
      ['keep.txt'],
    );
    assert.equal(await (await request('/api/private/file/MM/keep.txt', 200, { cookie: owner })).text(), 'upper content');

    const stats = await (await request('/api/private/size?path=mm-renamed', 200, { cookie: owner })).json();
    assert.deepEqual({ files: stats.files, folders: stats.folders }, { files: 1, folders: 0 });

    const rows = await (await request('/__test/private-entries', 200)).json();
    const root = rows.find((row) => row.mountId === 'mount-mm' && row.type === 'folder');
    assert.deepEqual(root, {
      ownerId: 'owner',
      path: 'mm-renamed',
      parent: '',
      name: 'mm-renamed',
      type: 'folder',
      mountId: 'mount-mm',
    });
    assert.equal(
      rows.some((row) => row.path === 'mm-renamed/'),
      false,
    );
    assert.equal(
      rows.some((row) => row.path === 'mm-renamed/keep.txt'),
      false,
    );
  });

  await t.test('unmount, read-only and share policies are enforced consistently', async () => {
    const listed = await (await request('/api/private/list?path=mm-renamed', 200, { cookie: owner })).json();
    const version = listed.entries.find(({ name }) => name === 'a.txt').version;
    const share = await (
      await request(
        '/api/shares',
        201,
        options(owner, {
          path: 'mm-renamed/a.txt',
          version,
        }),
      )
    ).json();

    const unmounted = await request('/api/admin/storage/mounts/mount-mm', 200, options(owner, {}, 'DELETE'));
    assert.equal((await unmounted.json()).disabled, true);
    await request(`/api/share/${share.id}`, 404);
    await request(`/api/share/${share.id}/file`, 404);
    await request('/api/private/file/mm-renamed/a.txt', 404, { cookie: owner });
    await request('/api/private/file', 404, options(owner, { path: 'mm-renamed/a.txt' }, 'DELETE'));

    await request('/api/admin/storage/mounts/mount-mm/restore', 200, options(owner, {}, 'POST'));
    assert.equal(await (await request('/api/private/file/mm-renamed/a.txt', 200, { cookie: owner })).text(), 'mm content');
    await request('/api/admin/storage/mounts/mount-mm', 200, options(owner, { writable: false }, 'PUT'));
    await request('/api/private/file', 403, options(owner, { path: 'mm-renamed/a.txt' }, 'DELETE'));
    assert.equal(await (await request('/api/private/file/mm-renamed/a.txt', 200, { cookie: owner })).text(), 'mm content');

    const readOnlyPublic = await request(
      '/api/admin/storage/mounts',
      201,
      options(owner, {
        space: 'public',
        name: 'ropub',
        backendId: publicBackend.id,
        rootPrefix: 'ropub/',
        writable: false,
      }),
    );
    assert.equal((await readOnlyPublic.json()).name, 'ropub');
    const sourceList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: owner })).json();
    const sourceVersion = sourceList.entries.find(({ name }) => name === 'private.txt').version;
    const publish = await request(
      '/api/publish',
      403,
      options(owner, {
        source: sourcePath,
        version: sourceVersion,
        folder: 'ropub',
        name: 'published.txt',
      }),
    );
    assert.equal((await publish.json()).error, 'DESTINATION_READ_ONLY');

    await request('/api/admin/storage/mounts/mount-mm', 200, options(owner, { writable: true }, 'PUT'));
  });

  await t.test('backend connection settings are locked while mounts reference them', async () => {
    const locked = await request(
      `/api/admin/storage/backends/${publicBackend.id}`,
      409,
      options(
        owner,
        {
          config: { binding: 'PRIVATE_BUCKET' },
        },
        'PUT',
      ),
    );
    assert.equal((await locked.json()).error, 'BACKEND_IN_USE');
    const snapshot = await (await request('/api/admin/storage', 200, { cookie: owner })).json();
    assert.equal(snapshot.backends.find(({ id }) => id === publicBackend.id).config.binding, 'BUCKET');

    const duplicate = await (
      await request(
        '/api/admin/storage/backends',
        201,
        options(owner, {
          kind: 'r2',
          name: 'duplicate public',
          config: { binding: 'BUCKET' },
        }),
      )
    ).json();
    const overlap = await request(
      '/api/admin/storage/mounts',
      409,
      options(owner, {
        space: 'public',
        name: 'duplicate-root',
        backendId: duplicate.id,
        rootPrefix: 'public/sub/',
      }),
    );
    assert.equal((await overlap.json()).error, 'MOUNT_PREFIX_OVERLAP');
    await request(`/api/admin/storage/backends/${duplicate.id}`, 200, options(owner, {}, 'DELETE'));
  });

  await t.test('deleting a backend removes disabled private index rows without deleting objects', async () => {
    const backend = await (
      await request(
        '/api/admin/storage/backends',
        201,
        options(owner, {
          kind: 'r2',
          name: 'orphan backend',
          config: { binding: 'PRIVATE_BUCKET' },
        }),
      )
    ).json();
    const mount = await (
      await request(
        '/api/admin/storage/mounts',
        201,
        options(owner, {
          space: 'private',
          name: 'orph',
          backendId: backend.id,
          rootPrefix: 'orph/',
        }),
      )
    ).json();
    assert.equal(await uploadPrivateAt(owner, 'orph', '', 'data.txt', 'orphan data'), 'orph/admin/data.txt');

    await request(`/api/admin/storage/mounts/${mount.id}`, 200, options(owner, {}, 'DELETE'));
    await request(`/api/admin/storage/backends/${backend.id}`, 200, options(owner, {}, 'DELETE'));
    const rows = await (await request('/__test/private-entries', 200)).json();
    assert.equal(
      rows.some((row) => row.mountId === mount.id),
      false,
    );
    assert.ok(await privateBucket.head('orph/admin/data.txt'));
    await request('/api/private/file/orph/data.txt', 404, { cookie: owner });

    // The catalog must still accept writes after the mount disappeared.
    await uploadPrivate(owner, 'admin', '', 'after-cascade.txt', 'after cascade');
  });

  await t.test('files and folders cannot share a logical path', async () => {
    await request('/api/private/mkdir', 200, options(owner, { path: mountPath(''), name: 'collision-folder' }));
    await request(
      '/api/private/upload/init',
      409,
      options(owner, {
        path: mountPath(''),
        name: 'collision-folder',
        size: 1,
        contentType: 'text/plain',
      }),
    );
    await uploadPrivate(owner, 'admin', '', 'collision-file.txt', 'file');
    await request('/api/private/mkdir', 409, options(owner, { path: mountPath(''), name: 'collision-file.txt' }));
    await request(
      '/api/private/upload/init',
      409,
      options(owner, {
        path: mountPath('collision-file.txt'),
        name: 'child.txt',
        size: 1,
        contentType: 'text/plain',
      }),
    );
    await request('/api/private/mkdir', 409, options(owner, { path: mountPath('collision-file.txt'), name: 'child' }));
  });

  await t.test('private R2 import is paginated, account-scoped and safe to replay', async () => {
    const backend = await createR2Backend(201, 'Import test R2', 'PRIVATE_BUCKET', {
      space: 'private',
      name: 'restore',
      rootPrefix: 'restore/',
    });
    const mount = (await storageSnapshot()).mounts.find(({ backendId }) => backendId === backend.id);
    const route = `/api/admin/storage/mounts/${mount.id}/import`;
    const importPage = async (status, accountId, cursor) =>
      (
        await request(
          route,
          status,
          options(owner, {
            accountId,
            cursor,
          }),
        )
      ).json();
    const batchSize = 155;
    const accountPrefix = 'restore/admin/';
    await Promise.all(
      Array.from({ length: batchSize }, (_, index) =>
        privateBucket.put(`${accountPrefix}archive/${index}.txt`, index === batchSize - 1 ? 'larger archived file' : 'archived', metadata),
      ),
    );
    const existingKey = await uploadPrivateAt(owner, 'restore', '', 'source.txt', 'indexed content');
    const existingObject = await privateBucket.head(existingKey);
    await request(
      '/api/private/move',
      200,
      options(owner, {
        folder: 'restore',
        files: [
          {
            path: 'restore/source.txt',
            name: 'renamed.txt',
            version: existingObject.version,
          },
        ],
      }),
    );
    await Promise.all([
      privateBucket.put(accountPrefix + 'renamed.txt', 'path collision', metadata),
      privateBucket.put(accountPrefix + 'renamed.txt/child.txt', 'file ancestor collision', metadata),
      privateBucket.put(accountPrefix + '.versions/opaque', 'internal object', metadata),
      privateBucket.put(accountPrefix + 'placeholder/', '', metadata),
      privateBucket.put(accountPrefix + 'invalid//name.txt', 'unnormalized path', metadata),
      privateBucket.put(accountPrefix + 'new-folder/child.txt', 'creates a folder', metadata),
      privateBucket.put('restore/reader/another.txt', 'another account', metadata),
      privateBucket.put('restore/admin-other/outside.txt', 'similar account prefix', metadata),
    ]);

    const { token } = await (
      await request(
        uploadRoute + '/init',
        200,
        options(owner, {
          path: 'restore',
          name: 'new-folder',
          size: 1,
        }),
      )
    ).json();
    const part = await (await request(uploadRoute + '/part?part=1&token=' + token, 200, options(owner, Buffer.from('x'), 'PUT'))).json();

    assert.equal((await importPage(400, 'owner', 'invalid')).error, 'BAD_CURSOR');
    await request(`/api/admin/storage/mounts/${publicMount.id}/import`, 400, options(owner, { accountId: 'owner' }));
    await request(route, 401, options(null, { accountId: 'owner' }));
    const first = await importPage(200, 'owner');
    assert.ok(first.cursor);
    assert.equal((await importPage(400, 'readonly-account', first.cursor)).error, 'BAD_CURSOR');
    const replay = await importPage(200, 'owner');
    assert.equal(replay.imported, 0);
    assert.equal(replay.existing, first.existing + first.imported);
    const last = await importPage(200, 'owner', first.cursor);
    assert.equal(last.cursor, null);
    assert.equal(first.imported + last.imported, batchSize + 1);
    assert.equal(first.existing + last.existing, 1);
    assert.equal(first.skipped + last.skipped, 5);
    await finishUpload(owner, { token, parts: [part] }, 409);

    const archived = await (await request('/api/private/list?path=restore/archive', 200, { cookie: owner })).json();
    assert.equal(archived.entries.length, batchSize);
    assert.equal(archived.entries[0].contentType, 'text/plain');
    const browseRoute = '/api/private/list?path=restore/archive&browse=1&filter=doc';
    const browse = async (path) => (await request(path, 200, { cookie: owner })).json();
    const page = await browse(browseRoute);
    assert.deepEqual(
      page.entries.map(({ name }) => name),
      Array.from({ length: 120 }, (_, index) => `${index}.txt`),
    );
    const pageCursor = '&cursor=' + encodeURIComponent(page.cursor);
    const more = await browse(browseRoute + pageCursor);
    assert.deepEqual(
      more.entries.map(({ name }) => name),
      Array.from({ length: 35 }, (_, index) => `${120 + index}.txt`),
    );
    assert.equal(more.cursor, null);
    assert.deepEqual((await browse(`${browseRoute}&folders=first${pageCursor}`)).entries, more.entries);
    await request(browseRoute + '&order=desc' + pageCursor, 400, { cookie: owner });
    const largestFirst = await browse(browseRoute + '&sort=size&order=desc');
    assert.equal(largestFirst.entries[0].name, `${batchSize - 1}.txt`);
    const folders = await browse('/api/private/list?path=restore&browse=1&filter=folder&sort=size&order=desc');
    assert.deepEqual(
      folders.entries.map(({ name }) => name),
      ['archive', 'new-folder'],
    );

    await request('/api/private/mkdir', 200, options(owner, { path: 'restore/archive', name: '119' }));
    const mixedRoute = '/api/private/list?path=restore/archive&browse=1';
    const mixedPage = await browse(`${mixedRoute}&folders=mixed`);
    assert.deepEqual(mixedPage.entries.at(-1), { type: 'folder', name: '119' });
    const mixedCursor = `&cursor=${encodeURIComponent(mixedPage.cursor)}`;
    const mixedMore = await browse(`${mixedRoute}&folders=mixed${mixedCursor}`);
    assert.deepEqual(
      mixedMore.entries.map(({ name }) => name),
      Array.from({ length: batchSize - 119 }, (_, index) => `${119 + index}.txt`),
    );
    assert.equal(mixedMore.cursor, null);
    await request(mixedRoute + mixedCursor, 400, { cookie: owner });

    const searchRoute = '/api/private/search?path=restore/archive&q=txt';
    const firstSearch = await browse(searchRoute);
    assert.equal(firstSearch.complete, false);
    assert.equal(firstSearch.files.length, 150);
    const restSearch = await browse(searchRoute + '&cursor=' + encodeURIComponent(firstSearch.cursor));
    assert.equal(restSearch.complete, true);
    assert.equal(new Set([...firstSearch.files, ...restSearch.files].map(({ path }) => path)).size, batchSize);
    assert.equal(await (await request('/api/private/file/restore/renamed.txt', 200, { cookie: owner })).text(), 'indexed content');
    for (const path of ['source.txt', '.versions/opaque', 'another.txt', 'outside.txt', 'renamed.txt/child.txt']) {
      await request(`/api/private/file/restore/${path}`, 404, { cookie: owner });
    }

    const other = await importPage(200, 'readonly-account');
    assert.deepEqual(other, { imported: 1, existing: 0, skipped: 0, cursor: null });
    assert.equal(
      await (
        await request('/api/private/file/restore/another.txt?account=readonly-account', 200, {
          cookie: owner,
        })
      ).text(),
      'another account',
    );
    await request('/api/private/file/restore/another.txt', 404, { cookie: owner });
    await request('/file/restore/another.txt', 404);
    await request(`/api/admin/storage/mounts/${mount.id}`, 200, options(owner, undefined, 'DELETE'));
    await request(searchRoute, 404, { cookie: owner });
    await request(browseRoute, 404, { cookie: owner });
    await importPage(404, 'owner');
    await request(`/api/admin/storage/backends/${backend.id}`, 200, options(owner, undefined, 'DELETE'));
  });

  await t.test('uploads and shares stay inside each account tree', async () => {
    const account = { id: 'other-admin', username: 'other', role: 'administrator' };
    const payload = { typ: 'session-v3', id: randomUUID(), sub: account.id, exp: ownerPayload.exp };
    await request('/__test/fixtures', 204, options(null, { account, id: payload.id, expires: payload.exp * 1000 }));
    const otherCookie = sessionCookie(payload);

    const uploadPath = '/api/private/upload';
    const { token } = await (
      await request(
        uploadPath + '/init',
        200,
        options(owner, {
          path: mountPath(''),
          name: 'upload.txt',
          size: 1,
        }),
      )
    ).json();
    const abortPath = uploadPath + '/abort?token=';
    const forbidden = await request(abortPath + token, 401, options(otherCookie));
    assert.equal((await forbidden.json()).error, 'BAD_UPLOAD_TOKEN');
    await request(abortPath + token, 200, options(owner));

    const name = 'cross-account.txt';
    const path = mountPath(`${folder}/${name}`);
    const ownerUpload = await prepareUpload(owner, folder, name, 'first account');
    const otherUpload = await prepareUpload(otherCookie, folder, name, 'second account');
    const ownerKey = `uploads/admin/${folder}/${name}`;
    const otherKey = `uploads/other/${folder}/${name}`;
    await finishUpload(owner, ownerUpload);
    await finishUpload(otherCookie, otherUpload);
    const ownerHead = await privateBucket.head(ownerKey);
    const otherHead = await privateBucket.head(otherKey);
    assert.ok(ownerHead);
    assert.ok(otherHead);

    const share = await (
      await request(
        '/api/shares',
        201,
        options(owner, {
          path,
          version: ownerHead.version,
        }),
      )
    ).json();
    const otherOverwrite = await prepareUpload(otherCookie, folder, name, 'second account v2', true);
    await finishUpload(otherCookie, otherOverwrite);

    // Each account keeps its own file, and the owner's share is untouched.
    const ownerList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: owner })).json();
    assert.equal(ownerList.entries.find((entry) => entry.name === name).version, ownerHead.version);
    const otherList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: otherCookie })).json();
    assert.notEqual(otherList.entries.find((entry) => entry.name === name).version, ownerHead.version);
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: owner })).text(), 'first account');
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: otherCookie })).text(), 'second account v2');
    assert.equal(
      await (await request('/api/private/file/' + path + `?account=${account.id}`, 200, { cookie: owner })).text(),
      'second account v2',
    );
    assert.equal(await (await request('/api/share/' + share.id + '/file', 200)).text(), 'first account');

    await request('/api/private/file', 200, options(owner, { path }, 'DELETE'));
    assert.equal(await privateBucket.head(`uploads/admin/${folder}/${name}`), null);
    assert.ok(await privateBucket.head(otherKey));
    await request('/api/share/' + share.id + '/file', 404);
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: otherCookie })).text(), 'second account v2');
    await request('/api/private/file', 200, options(otherCookie, { path }, 'DELETE'));
  });

  await t.test('shares expire, revoke independently, and reject replacement of identical bytes', async () => {
    const makeShare = (days) =>
      request('/api/shares', 201, options(owner, { path: sourcePath, version: privateFile.version, days })).then((r) => r.json());
    const [first, second] = await Promise.all([makeShare(), makeShare(30)]);
    assert.equal(first.expiresAt - first.createdAt, 7 * 86_400_000);
    assert.notEqual(first.id, second.id);
    assert.equal(first.createdBy, 'owner');
    const firstUrl = `/api/share/${first.id}`;
    const secondUrl = `/api/share/${second.id}`;
    const { file } = await (await request(firstUrl, 200)).json();
    assert.deepEqual(file, { name: 'private.txt', size: 12, contentType: 'text/plain' });
    const headers = { range: 'bytes=0-6' };
    const response = await request(firstUrl + '/file', 206, { headers });
    assert.equal(await response.text(), 'private');
    assert.match(response.headers.get('cache-control'), /no-store/);

    await request('/api/shares', 200, options(owner, { id: first.id }, 'DELETE'));
    await request(firstUrl + '/file', 404, { method: 'HEAD', headers: { 'if-none-match': privateFile.httpEtag } });
    await request(secondUrl, 200);
    const expired = await (
      await request('/__test/fixtures', 200, options(null, { path: sourcePath, version: privateFile.version }))
    ).json();
    await request(`/api/share/${expired.id}`, 404);
    await uploadPrivate(owner, 'admin', folder, 'private.txt', 'private file', true);
    await request(secondUrl + '/file', 404, { headers });
  });

  async function waitForJob(id) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const { jobs } = await (await request('/api/publish', 200, { cookie: owner })).json();
      const job = jobs.find((candidate) => candidate.id === id);
      if (job?.status === 'completed' || job?.status === 'failed') return job;
      await wait(250);
    }
    assert.fail('Publish job did not reach a terminal state');
  }

  await t.test('public filename search includes descendants and respects the public prefix and scope', async () => {
    await publicBucket.put('public/search/one/Finder notes.txt', 'hit', metadata);
    await publicBucket.put('public/search/other/Finder notes.txt', 'outside folder', metadata);
    await publicBucket.put('uploads/search/one/Finder notes.txt', 'outside public prefix', metadata);
    await privateBucket.put('uploads/admin/search/one/Finder notes.txt', 'private', metadata);
    const query = new URLSearchParams({ path: mountPath('search/one'), q: 'finder NOTES' });
    const { files, complete } = await (await request('/api/search?' + query, 200)).json();
    assert.equal(complete, true);
    assert.deepEqual(
      files.map((file) => file.path),
      [mountPath('search/one/Finder notes.txt')],
    );
    const fromRoot = await (await request('/api/search?q=finder%20notes', 200)).json();
    assert.deepEqual(
      fromRoot.files.map(({ path }) => path),
      [mountPath('search/one/Finder notes.txt'), mountPath('search/other/Finder notes.txt')],
    );
    await request('/api/private/search?' + query, 401);
  });

  await t.test('public browsing bounds each scan and resumes without changing the legacy page size', async () => {
    const prefix = 'public/large-directory/';
    async function seed(from, to) {
      for (let start = from; start < to; start += 100) {
        await Promise.all(
          Array.from({ length: Math.min(100, to - start) }, (_, index) =>
            publicBucket.put(prefix + String(start + index).padStart(4, '0') + '.txt', 'x', metadata),
          ),
        );
      }
    }
    await seed(0, 500);
    const route = '/api/list?path=' + mountPath('large-directory');
    const legacy = await (await request(route, 200)).json();
    assert.ok(legacy.entries.length > 0 && legacy.entries.length <= 500);
    const scanSize = legacy.entries.length * 5;
    await seed(500, scanSize);
    await publicBucket.put(prefix + 'photo.png', 'x');
    const firstScan = await (await request(route + '&browse=1', 200)).json();
    assert.equal(firstScan.entries.length, scanSize);
    assert.ok(firstScan.cursor);
    const cursor = '&cursor=' + encodeURIComponent(firstScan.cursor);
    await request('/api/list?path=' + mountPath('elsewhere') + '&browse=1' + cursor, 400);
    const rest = await (await request(route + '&browse=1' + cursor, 200)).json();
    assert.deepEqual(
      rest.entries.map(({ name }) => name),
      ['photo.png'],
    );
    assert.equal(rest.cursor, null);
  });

  await t.test('private moves keep share links and reject uploads that could overwrite a moved object', async () => {
    const path = mountPath('move-origin/item.txt');
    const before = await uploadPrivate(owner, 'admin', 'move-origin', 'item.txt', 'keep this file');
    const another = await uploadPrivate(owner, 'admin', 'move-origin', 'second.txt', 'second item');
    const inflight = await prepareUpload(owner, 'move-origin', 'item.txt', 'obsolete upload', true);
    const { id } = await (await request('/api/shares', 201, options(owner, { path, version: before.version }))).json();
    await request('/api/private/mkdir', 200, options(owner, { path: mountPath(''), name: 'move-target' }));
    const moves = [
      { path, version: before.version, name: 'renamed.txt' },
      { path: mountPath('move-origin/second.txt'), version: another.version, name: 'conflict.txt' },
    ];
    await uploadPrivate(owner, 'admin', 'move-target', 'conflict.txt', 'existing');
    await request('/api/private/move', 409, options(owner, { folder: mountPath('move-target'), files: moves }));
    await request('/api/private/file/' + mountPath('move-target/renamed.txt'), 404, { cookie: owner });
    await request(
      '/api/private/move',
      200,
      options(owner, {
        folder: mountPath('move-target'),
        files: [moves[0], { path: moves[1].path, version: another.version }],
      }),
    );
    await request('/api/private/file/' + path, 404, { cookie: owner });
    await finishUpload(owner, inflight, 409);
    const reusedPath = await prepareUpload(owner, 'move-origin', 'item.txt', 'new file at the old path');
    await finishUpload(owner, reusedPath);
    assert.equal((await privateBucket.head(before.key)).version, before.version);
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: owner })).text(), 'new file at the old path');
    assert.equal(
      await (await request('/api/private/file/' + mountPath('move-target/second.txt'), 200, { cookie: owner })).text(),
      'second item',
    );
    const { file } = await (await request('/api/share/' + id, 200)).json();
    assert.equal(file.name, 'renamed.txt');
    assert.equal(await (await request('/api/share/' + id + '/file', 200)).text(), 'keep this file');
  });

  await t.test('password protected shares scope the unlock cookie and count successful opens', async () => {
    const path = mountPath('move-origin/item.txt');
    const directory = await (
      await request('/api/private/list?path=' + encodeURIComponent(mountPath('move-origin')), 200, { cookie: owner })
    ).json();
    const version = directory.entries.find(({ name }) => name === 'item.txt').version;
    const link = await (await request('/api/shares', 201, options(owner, { path, version, password: 'separate password' }))).json();
    const other = await (await request('/api/shares', 201, options(owner, { path, version, password: 'separate password' }))).json();
    assert.equal(link.passwordProtected, true);
    assert.equal(link.views, 0);
    assert.equal(link.passwordProof, undefined);
    const url = '/api/share/' + link.id;
    await request(url, 401);
    await request(url, 401, { cookie: 'md_share_' + link.id + '=a.a' });
    await request(url + '/file', 401, { method: 'HEAD' });
    await request(url + '/file', 401, { headers: { range: 'bytes=0-2' } });
    await request(url + '/unlock', 403, options(null, { password: 'wrong' }));
    const unlocked = await request(url + '/unlock', 200, options(null, { password: 'separate password' }));
    const grant = unlocked.headers.get('set-cookie');
    assert.ok(grant.includes('Path=' + url));
    assert.match(grant, /HttpOnly/);
    const cookie = grant.split(';')[0];
    await request('/api/share/' + other.id, 401, {
      cookie: cookie.replace(link.id, other.id),
    });
    await request(url, 200, { cookie });
    await request(url + '/file', 206, { cookie, headers: { range: 'bytes=0-2' } });
    const { shares } = await (await request('/api/shares', 200, { cookie: owner })).json();
    assert.equal(shares.find(({ id }) => id === link.id).views, 1);
    await request('/api/shares', 200, options(owner, { id: link.id }, 'DELETE'));
    await request(url + '/file', 404, { cookie });
  });

  await t.test('folder shortcuts require authentication and clear recent visits independently of favorites', async () => {
    const endpoint = '/api/folder-shortcuts';
    await request(endpoint, 401);
    const folder = { space: 'private', path: mountPath('move-target') };
    await request(endpoint, 200, options(owner, { ...folder, action: 'visit' }));
    await request(endpoint, 200, options(owner, { ...folder, action: 'favorite' }));
    assert.deepEqual(await (await request(endpoint, 200, { cookie: await login() })).json(), { favorites: [folder], recent: [folder] });
    await request(endpoint, 200, options(owner, { ...folder, action: 'clear-recent' }));
    assert.deepEqual(await (await request(endpoint, 200, { cookie: owner })).json(), { favorites: [folder], recent: [] });
  });

  await t.test('public multipart completion is idempotent after an ambiguous retry', async () => {
    const data = Buffer.from('idempotent public upload');
    const init = await request(
      '/api/upload/init',
      200,
      options(owner, {
        path: mountPath(''),
        name: 'idempotent.txt',
        size: data.length,
        contentType: 'text/plain',
      }),
    );
    const { token, partSize } = await init.json();
    assert.ok(data.length <= partSize);
    const uploaded = await request('/api/upload/part?part=1&token=' + token, 200, options(owner, data, 'PUT'));
    const parts = [await uploaded.json()];
    await request('/api/upload/complete?token=' + token, 200, options(owner, { parts }));
    // The first response could have been lost; the retry must still succeed.
    await request('/api/upload/complete?token=' + token, 200, options(owner, { parts }));
    assert.equal(await (await request(`/file/${mountPath('idempotent.txt')}`, 200)).text(), data.toString());
  });

  await t.test('multipart publishing commits atomically and requires the approved destination version', async () => {
    const bytes = Buffer.alloc(26 * 1024 * 1024, 0x61);
    bytes.write('end', bytes.length - 3);
    const large = await uploadPrivate(owner, 'admin', folder, 'large.txt', bytes);
    const body = { source: mountPath(`${folder}/large.txt`), version: large.version, folder: mountPath(folder), name: 'private.txt' };
    const conflict = await (await request('/api/publish', 409, options(owner, body))).json();
    assert.equal(conflict.error, 'ALREADY_EXISTS');
    const queued = await (await request('/api/publish', 202, options(owner, { ...body, overwriteVersion: conflict.version }))).json();
    assert.equal(queued.status, 'queued');
    assert.equal(await (await request(`/file/${sourcePath}`, 200)).text(), 'public file');

    const job = await waitForJob(queued.id);
    assert.equal(job.status, 'completed', JSON.stringify(job));
    assert.equal(job.copied, bytes.length);
    assert.equal(job.createdBy, 'owner');
    const publicResult = await request(`/file/${sourcePath}`, 206, { headers: { range: 'bytes=-3' } });
    assert.equal(await publicResult.text(), 'end');
    assert.equal((await privateBucket.head(`uploads/admin/${folder}/large.txt`)).version, large.version);
  });

  await t.test('a queued copy cannot overwrite a newer destination', async () => {
    const current = await privateBucket.head(`uploads/admin/${source}`);
    const body = { source: sourcePath, version: current.version, folder: mountPath(folder), name: 'competing.txt' };
    const job = await (await request('/api/publish', 202, options(owner, body))).json();
    await publicBucket.put(`public/${folder}/competing.txt`, 'new public content', metadata);
    const result = await waitForJob(job.id);
    assert.equal(result.status, 'failed');
    assert.equal(result.error, 'DESTINATION_CHANGED');
    assert.equal(await (await request(`/file/${mountPath(`${folder}/competing.txt`)}`, 200)).text(), 'new public content');
  });

  await t.test('root mounts expose their files directly while preserving named mount paths', async () => {
    const rootPublic = await createR2Backend(201, 'Root public R2', 'BUCKET', {
      space: 'public',
      name: '/',
      rootPrefix: 'root-public/',
    });
    const rootPrivate = await createR2Backend(201, 'Root private R2', 'PRIVATE_BUCKET', {
      space: 'private',
      name: 'recovered',
      rootPrefix: 'root-private/',
    });
    const snapshot = await storageSnapshot();
    const publicRootMount = snapshot.mounts.find(({ backendId }) => backendId === rootPublic.id);
    const privateRootMount = snapshot.mounts.find(({ backendId }) => backendId === rootPrivate.id);
    const privateMountRoute = `/api/admin/storage/mounts/${privateRootMount.id}`;
    const publicRootRoute = `/api/admin/storage/mounts/${publicRootMount.id}`;
    const namedPublicRoute = `/api/admin/storage/mounts/${publicMount.id}`;
    const duplicate = await createR2Backend(409, 'Duplicate root', 'BUCKET', {
      space: 'public',
      name: '/',
      rootPrefix: 'other-root/',
    });
    assert.equal(duplicate.error, 'MOUNT_NAME_TAKEN');

    await Promise.all([
      publicBucket.put('root-public/README.md', 'root readme', metadata),
      publicBucket.put('root-public/archive/direct.txt', 'root public data', metadata),
      publicBucket.put('root-public/r2', 'shadowed file', metadata),
      publicBucket.put('root-public/r2/direct.txt', 'shadowed folder', metadata),
      privateBucket.put('root-private/admin/r2/shadowed.txt', 'shadowed private data', metadata),
    ]);
    let listing = await (await request('/api/list', 200)).json();
    assert.deepEqual(listing.rootMount, { writable: true, namedMounts: ['r2', 'ropub'] });
    assert.deepEqual(
      listing.entries.filter(({ name }) => name === 'r2'),
      [{ type: 'folder', name: 'r2' }],
    );
    assert.equal(await (await request('/file/archive/direct.txt', 200)).text(), 'root public data');
    assert.equal((await (await request('/api/readme', 200)).json()).content, 'root readme');
    const search = await (await request('/api/search?q=direct', 200)).json();
    assert.deepEqual(
      search.files.map(({ path }) => path),
      ['archive/direct.txt'],
    );
    await request('/file/r2/direct.txt', 404);
    await request('/api/mkdir', 409, options(owner, { path: '/', name: 'r2' }));
    await request('/api/mkdir', 200, options(owner, { path: '/', name: 'root-folder' }));
    await request('/api/file', 200, options(owner, { path: 'root-folder', folder: true }, 'DELETE'));
    await request(namedPublicRoute, 200, options(owner, undefined, 'DELETE'));
    await request('/file/r2/direct.txt', 404);
    await request(namedPublicRoute + '/restore', 200, options(owner, {}));
    await request('/file/r2/idempotent.txt', 200);

    const bytes = Buffer.from('public root upload');
    const upload = await (
      await request(
        '/api/upload/init',
        200,
        options(owner, {
          path: '/',
          name: 'root-upload.txt',
          size: bytes.length,
          contentType: 'text/plain',
        }),
      )
    ).json();
    const part = await (await request('/api/upload/part?part=1&token=' + upload.token, 200, options(owner, bytes, 'PUT'))).json();
    const uploaded = await (await request('/api/upload/complete?token=' + upload.token, 200, options(owner, { parts: [part] }))).json();
    assert.equal(uploaded.path, 'root-upload.txt');

    const savedKey = await uploadPrivateAt(owner, 'recovered', 'archive', 'saved.txt', 'root private data');
    const savedObject = await privateBucket.head(savedKey);
    const share = await (
      await request(
        '/api/shares',
        201,
        options(owner, {
          path: 'recovered/archive/saved.txt',
          version: savedObject.version,
        }),
      )
    ).json();
    await request(
      '/api/folder-shortcuts',
      200,
      options(owner, {
        space: 'private',
        path: 'recovered/archive',
        action: 'favorite',
      }),
    );
    await request(privateMountRoute, 200, options(owner, { name: '/' }, 'PUT'));
    listing = await (await request('/api/private/list', 200, { cookie: owner })).json();
    assert.ok(listing.rootMount.writable);
    assert.ok(listing.entries.some(({ name }) => name === 'archive'));
    assert.ok(listing.entries.some(({ name }) => name === 'r2'));
    await request('/api/private/file/recovered/archive/saved.txt', 404, { cookie: owner });
    await request('/api/private/file/archive/saved.txt', 401);
    assert.equal(await (await request('/api/private/file/archive/saved.txt', 200, { cookie: owner })).text(), 'root private data');
    assert.equal(await (await request(`/api/share/${share.id}/file`, 200)).text(), 'root private data');
    const shortcuts = await (await request('/api/folder-shortcuts', 200, { cookie: owner })).json();
    assert.ok(shortcuts.favorites.some(({ space, path }) => space === 'private' && path === 'archive'));

    const privateKey = await uploadPrivateAt(owner, '', '', 'private-root.txt', 'private root upload');
    assert.equal(privateKey, 'root-private/admin/private-root.txt');
    await privateBucket.put('root-private/admin/old.txt', 'imported into root', metadata);
    const imported = await (await request(privateMountRoute + '/import', 200, options(owner, { accountId: 'owner' }))).json();
    assert.deepEqual(imported, { imported: 1, existing: 2, skipped: 1, cursor: null });
    assert.equal(await (await request('/api/private/file/old.txt', 200, { cookie: owner })).text(), 'imported into root');
    await request(
      '/api/private/move',
      200,
      options(owner, {
        folder: '/',
        files: [{ path: 'archive/saved.txt', name: 'moved.txt', version: savedObject.version }],
      }),
    );
    assert.equal(
      (await (await request('/api/shares', 200, { cookie: owner })).json()).shares.find(({ id }) => id === share.id).path,
      'moved.txt',
    );
    const queued = await (
      await request(
        '/api/publish',
        202,
        options(owner, {
          source: 'moved.txt',
          folder: '/',
          name: 'published-from-root.txt',
          version: savedObject.version,
        }),
      )
    ).json();
    assert.equal((await waitForJob(queued.id)).status, 'completed');
    assert.equal(await (await request('/file/published-from-root.txt', 200)).text(), 'root private data');

    await request(privateMountRoute, 200, options(owner, { writable: false }, 'PUT'));
    assert.equal((await (await request('/api/private/list', 200, { cookie: owner })).json()).rootMount.writable, false);
    await request('/api/private/mkdir', 403, options(owner, { path: '/', name: 'read-only-folder' }));
    await request(privateMountRoute, 200, options(owner, { name: 'relocated' }, 'PUT'));
    await request(publicRootRoute, 200, options(owner, { name: 'relocated' }, 'PUT'));
    assert.equal(await (await request('/api/private/file/relocated/moved.txt', 200, { cookie: owner })).text(), 'root private data');
    assert.equal(await (await request('/file/relocated/published-from-root.txt', 200)).text(), 'root private data');
    assert.equal(await (await request(`/api/share/${share.id}/file`, 200)).text(), 'root private data');
    assert.equal((await privateBucket.head(savedKey)).version, savedObject.version);
  });

  await t.test('switching a populated private prefix preserves its index and rejects stale uploads', async () => {
    const backend = await createR2Backend(201, 'Private prefix test', 'PRIVATE_BUCKET', {
      space: 'private',
      name: '旧挂载',
      rootPrefix: 'prefix-private/old/',
    });
    const mount = (await storageSnapshot()).mounts.find(({ backendId }) => backendId === backend.id);
    const route = `/api/admin/storage/mounts/${mount.id}`;
    const oldKey = await uploadPrivateAt(owner, '旧挂载', 'docs', 'original.txt', 'original private file');
    const oldObject = await privateBucket.head(oldKey);
    const ownerUsage = async () => (await (await request('/api/admin/accounts/owner', 200, { cookie: owner })).json()).usage;
    const oldUsage = await ownerUsage();
    await request(
      '/api/private/move',
      200,
      options(owner, {
        folder: '旧挂载/docs',
        files: [{ path: '旧挂载/docs/original.txt', name: 'moved.txt', version: oldObject.version }],
      }),
    );
    const share = await (
      await request(
        '/api/shares',
        201,
        options(owner, {
          path: '旧挂载/docs/moved.txt',
          version: oldObject.version,
        }),
      )
    ).json();
    const shareFile = `/api/share/${share.id}/file`;
    const { token } = await (
      await request(
        uploadRoute + '/init',
        200,
        options(owner, {
          path: '旧挂载',
          name: 'pending.txt',
          size: 1,
        }),
      )
    ).json();
    const part = await (await request(uploadRoute + '/part?part=1&token=' + token, 200, options(owner, Buffer.from('x'), 'PUT'))).json();

    const updated = await (await request(route, 200, options(owner, { name: '新挂载', rootPrefix: 'prefix-private/' }, 'PUT'))).json();
    assert.equal(updated.rootPrefix, 'prefix-private/');
    assert.equal(updated.prefixRevision, mount.prefixRevision + 1);
    assert.equal((await (await request('/api/private/list?path=新挂载', 200, { cookie: owner })).json()).entries.length, 0);
    assert.deepEqual(await ownerUsage(), oldUsage);
    await request('/api/admin/accounts/owner/quota', 200, options(owner, { quotaBytes: oldUsage.bytes }));
    const full = await request(
      uploadRoute + '/init',
      409,
      options(owner, {
        path: '新挂载',
        name: 'pending.txt',
        size: 1,
      }),
    );
    assert.equal((await full.json()).error, 'QUOTA_EXCEEDED');
    await request('/api/admin/accounts/owner/quota', 200, options(owner, { quotaBytes: null }));
    await request(shareFile, 404);
    const stale = await finishUpload(owner, { token, parts: [part] }, 409);
    assert.equal((await stale.json()).error, 'DESTINATION_CHANGED');
    await request(uploadRoute + '/abort?token=' + token, 200, options(owner, {}));

    const newKey = await uploadPrivateAt(owner, '新挂载', 'docs', 'moved.txt', 'current private file');
    assert.equal(newKey, 'prefix-private/admin/docs/moved.txt');
    assert.equal(await (await request('/api/private/file/新挂载/docs/moved.txt', 200, { cookie: owner })).text(), 'current private file');
    await request(shareFile, 404);
    await request(route, 200, options(owner, { rootPrefix: 'prefix-private/old/' }, 'PUT'));
    assert.equal(await (await request('/api/private/file/新挂载/docs/moved.txt', 200, { cookie: owner })).text(), 'original private file');
    assert.equal(await (await request(shareFile, 200)).text(), 'original private file');
    assert.equal((await privateBucket.head(oldKey)).version, oldObject.version);
    assert.equal(await (await privateBucket.get(newKey)).text(), 'current private file');

    const overlap = await request(route, 409, options(owner, { rootPrefix: 'uploads/nested/' }, 'PUT'));
    assert.equal((await overlap.json()).error, 'MOUNT_PREFIX_OVERLAP');
    assert.equal(await (await request(shareFile, 200)).text(), 'original private file');
  });

  await t.test('switching a populated public prefix does not retarget uploads or queued publishes', async () => {
    const backend = await createR2Backend(201, 'Public prefix test', 'BUCKET', {
      space: 'public',
      name: 'switch-public',
      rootPrefix: 'prefix-public/old/',
    });
    const mount = (await storageSnapshot()).mounts.find(({ backendId }) => backendId === backend.id);
    const route = `/api/admin/storage/mounts/${mount.id}`;
    const oldKey = 'prefix-public/old/same.txt';
    await publicBucket.put(oldKey, 'original public file', metadata);
    await publicBucket.put('prefix-public/same.txt', 'current public file', metadata);
    assert.equal(await (await request('/file/switch-public/same.txt', 200)).text(), 'original public file');
    const { token } = await (
      await request(
        '/api/upload/init',
        200,
        options(owner, {
          path: 'switch-public',
          name: 'pending.txt',
          size: 1,
        }),
      )
    ).json();
    const part = await (await request('/api/upload/part?part=1&token=' + token, 200, options(owner, Buffer.from('x'), 'PUT'))).json();
    const sourceObject = await privateBucket.head(`uploads/admin/${source}`);
    const queued = await (
      await request(
        '/api/publish',
        202,
        options(owner, {
          source: sourcePath,
          version: sourceObject.version,
          folder: 'switch-public',
          name: 'queued.txt',
        }),
      )
    ).json();
    await request(route, 200, options(owner, { rootPrefix: 'prefix-public/' }, 'PUT'));
    assert.equal(await (await request('/file/switch-public/same.txt', 200)).text(), 'current public file');
    assert.equal(await (await publicBucket.get(oldKey)).text(), 'original public file');

    const stale = await request('/api/upload/complete?token=' + token, 409, options(owner, { parts: [part] }));
    assert.equal((await stale.json()).error, 'DESTINATION_CHANGED');
    await request('/api/upload/abort?token=' + token, 200, options(owner, {}));
    const job = await waitForJob(queued.id);
    assert.equal(job.status, 'failed');
    assert.equal(job.error, 'DESTINATION_CHANGED');
    for (const prefix of ['prefix-public/', 'prefix-public/old/']) {
      assert.equal(await publicBucket.head(prefix + 'queued.txt'), null);
      assert.equal(await publicBucket.head(prefix + 'pending.txt'), null);
    }
  });
});
