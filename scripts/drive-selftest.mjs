import assert from 'node:assert/strict';
import { createHmac, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import { test } from 'node:test';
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
            if (pathname === '/__test/legacy') {
              const body = await request.json();
              await env.DRIVE_STATE.getByName('owner').seedLegacy(body);
              return new Response(null, { status: 204 });
            }
            if (pathname === '/__test/migrate') {
              await env.DRIVE_STATE.getByName('owner').runMigration();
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
          seedMount({ id, space, name, backendId, rootPrefix }) {
            this.ctx.storage.sql.exec("INSERT OR IGNORE INTO backends (id, kind, name, config, createdAt) VALUES (?, 'r2', ?, ?, ?)",
              backendId, 'R2 附加', JSON.stringify({ binding: 'PRIVATE_BUCKET' }), Date.now());
            this.ctx.storage.sql.exec(
              'INSERT INTO mounts (id, space, name, backendId, rootPrefix, writable, sortOrder, createdAt) VALUES (?, ?, ?, ?, ?, 1, 1, ?)',
              id, space, name, backendId, rootPrefix, Date.now(),
            );
          }
          seedLegacy({ path, objectKey, version }) {
            const parent = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
            const name = path.slice(path.lastIndexOf('/') + 1);
            this.ctx.storage.sql.exec(
              "INSERT OR REPLACE INTO private_entries " +
              "(ownerId, path, type, parent, name, explicit, objectKey, version, size, modified, contentType, mountId) " +
              "VALUES ('owner', ?, 'file', ?, ?, 1, ?, ?, 6, ?, 'text/plain', 'mount-r2-private')",
              path, parent, name, objectKey, version, new Date().toISOString(),
            );
          }
          runMigration() {
            this.ctx.storage.sql.exec("DELETE FROM settings WHERE key = 'storage.version'");
            this.migrateStorage();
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
  const mf = new Miniflare(convertV4MiniflareOptions({
    workers: [{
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
        BUCKET_PREFIX: 'public/',
      },
      kvNamespaces: ['AUTH'],
      r2Buckets: ['BUCKET', 'PRIVATE_BUCKET'],
      durableObjects: {
        DRIVE_STATE: { className: 'DriveState', useSQLite: true },
        PUBLISH_QUEUE: { className: 'PublishQueue', useSQLite: true },
        LIMITER: { className: 'RateLimiter', useSQLite: true },
      },
    }],
  }));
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
        'CF-Connecting-IP': '192.0.2.' + (requestIp++ % 250 + 1),
        ...(binary ? { 'content-length': String(data.length) } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
    });
    assert.equal(response.status, status, `${method} ${path} (expected ${status})`);
    return response;
  }
  async function login() {
    const response = await request('/api/admin/login', 200, options(null, { username: 'admin', password }));
    return response.headers.get('set-cookie').split(';', 1)[0];
  }
  const [publicBucket, privateBucket, owner, secondSession] = await Promise.all([
    mf.getR2Bucket('BUCKET'), mf.getR2Bucket('PRIVATE_BUCKET'), login(), login(),
  ]);
  const privateFileUrl = `/api/private/file/${sourcePath}`;
  const ownerPayload = decodeToken(owner.slice('md_session='.length));
  const metadata = { httpMetadata: { contentType: 'text/plain' } };
  const uploadRoute = '/api/private/upload';
  async function prepareUpload(cookie, path, name, data, overwrite = false) {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const response = await request(uploadRoute + '/init', 200, options(cookie, {
      path: mountPath(path), name, size: bytes.length, contentType: 'text/plain', overwrite,
    }));
    const { token, partSize } = await response.json();
    const parts = [];
    for (let offset = 0; offset < bytes.length; offset += partSize) {
      const partNumber = offset / partSize + 1;
      const uploaded = await request(uploadRoute + '/part?part=' + partNumber + '&token=' + token, 200,
        options(cookie, bytes.subarray(offset, offset + partSize), 'PUT'));
      parts.push(await uploaded.json());
    }
    return { token, parts };
  }
  async function finishUpload(cookie, { token, parts }, status = 200) {
    return request(uploadRoute + '/complete?token=' + token, status, options(cookie, { parts }));
  }
  async function uploadPrivate(cookie, username, path, name, data, overwrite = false) {
    const prepared = await prepareUpload(cookie, path, name, data, overwrite);
    assert.equal(decodeToken(prepared.token).k, `uploads/${username}/${path ? path + '/' : ''}${name}`);
    const { path: returned } = await (await finishUpload(cookie, prepared)).json();
    assert.equal(returned, mountPath(path ? `${path}/${name}` : name));
    return privateBucket.head(decodeToken(prepared.token).k);
  }
  async function uploadPrivateAt(cookie, mount, path, name, data, overwrite = false) {
    const bytes = Buffer.from(data);
    const init = await request('/api/private/upload/init', 200, options(cookie, {
      path: path ? `${mount}/${path}` : mount,
      name,
      size: bytes.length,
      contentType: 'text/plain',
      overwrite,
    }));
    const { token, partSize } = await init.json();
    const parts = [];
    for (let offset = 0; offset < bytes.length; offset += partSize) {
      const partNumber = offset / partSize + 1;
      const uploaded = await request('/api/private/upload/part?part=' + partNumber + '&token=' + token, 200,
        options(cookie, bytes.subarray(offset, offset + partSize), 'PUT'));
      parts.push(await uploaded.json());
    }
    await finishUpload(cookie, { token, parts });
    return decodeToken(token).k;
  }

  const privateFile = await uploadPrivate(owner, 'admin', folder, 'private.txt', 'private file');
  await publicBucket.put(`public/${source}`, 'public file', metadata);

  await t.test('private reads and logout are scoped to an active session', async () => {
    assert.equal(ownerPayload.sub, 'owner');
    const previousCookie = sessionCookie({ ...ownerPayload, typ: 'session-v2', sub: 'admin' });
    await request(privateFileUrl, 200, { cookie: previousCookie, method: 'HEAD' });
    for (const endpoint of ['/api/private/list', '/api/private/size', '/api/private/readme', privateFileUrl, '/api/shares', '/api/publish']) {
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
      cookie: `${owner}; ${challengeCookie}`, data: body, method: 'POST',
    });
    await request('/api/admin/passkey/register/verify', 401, {
      cookie: `${owner}; ${challengeCookie}`, data: body, method: 'POST',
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

    const loginResponse = await request('/api/admin/login', 200, options(null, {
      username: account.username, password: memberPassword,
    }));
    assert.ok(loginResponse.headers.get('set-cookie').includes('md_session='));

    const session = await (await request('/api/admin/session', 200, { cookie })).json();
    assert.equal(session.username, 'reader');
    assert.deepEqual(session.permissions, [
      'private:read', 'private:upload', 'private:manage', 'shares:manage', 'passkeys:manage', 'shortcuts:manage',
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
    assert.deepEqual(memberList.entries.map(({ name }) => name), ['member.txt']);
    const memberVersion = memberList.entries[0].version;

    const ownerList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: owner })).json();
    assert.ok(!ownerList.entries.some(({ name }) => name === 'member.txt'));

    // The administrator can inspect and operate on the member's tree explicitly.
    const adminView = await (await request(`/api/private/list?path=${mountPath(folder)}&account=${account.id}`, 200, { cookie: owner })).json();
    assert.deepEqual(adminView.entries.map(({ name }) => name), ['member.txt']);
    const adminRead = await request(`/api/private/file/${memberPath}?account=${account.id}`, 200, { cookie: owner });
    assert.equal(await adminRead.text(), 'member file');

    const share = await (await request('/api/shares', 201, options(cookie, {
      path: memberPath, version: memberVersion,
    }))).json();
    assert.equal(share.owner, 'reader');
    const ownerShares = await (await request('/api/shares', 200, { cookie: owner })).json();
    assert.ok(ownerShares.shares.some(({ id, owner: shareOwner }) => id === share.id && shareOwner === 'reader'));

    // Member management APIs stay administrator-only.
    for (const [method, endpoint] of [
      ['GET', '/api/publish'], ['POST', '/api/publish'], ['POST', '/api/publish/retry'],
      ['GET', '/api/admin/storage'], ['POST', '/api/admin/storage/backends'],
      ['POST', '/api/admin/storage/mounts'], ['GET', '/api/admin/accounts'],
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
    const join = await request('/api/join', 201, options(null, {
      code: invite.code, username: 'newbie', password: memberPassword, displayName: '新成员',
    }));
    const newbieCookie = join.headers.get('set-cookie').split(';', 1)[0];
    assert.ok(newbieCookie.startsWith('md_session='));
    await request('/api/join', 400, options(null, {
      code: invite.code, username: 'newbie2', password: memberPassword,
    }));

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
    await request('/api/admin/password', 200, options(tempCookie, {
      currentPassword: reset.password, newPassword: nextPassword,
    }));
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
    await request('/api/join', 400, options(null, {
      code: revoked.code, username: 'newbie3', password: memberPassword,
    }));
  });

  await t.test('the old files prefix and grants remain outside the new catalog', async () => {
    const legacyPath = mountPath(`${folder}/legacy.txt`);
    const legacyKey = `files/${folder}/legacy.txt`;
    const object = await privateBucket.put(legacyKey, 'legacy file', metadata);
    const legacy = await (await request('/__test/fixtures', 200, options(null, {
      path: legacyPath, version: object.version, legacy: true,
    }))).json();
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
    assert.deepEqual(root.entries.find(({ name }) => name === '子目录'), { type: 'folder', name: '子目录' });
    const list = await (await request('/api/private/list?path=' + encodeURIComponent(path), 200, { cookie: owner })).json();
    assert.deepEqual(list.entries, [{ type: 'folder', name: '空目录' }]);
    await request('/api/private/file', 409, options(owner, { path, folder: true }, 'DELETE'));
    await request('/api/private/file', 200, options(owner, { path: path + '/空目录', folder: true }, 'DELETE'));
    const after = await (await request(`/api/private/list?path=${mountPath('')}`, 200, { cookie: owner })).json();
    assert.ok(!after.entries.some(({ name }) => name === '子目录'));
  });

  await t.test('legacy index paths are rewritten into the default mount once', async () => {
    const legacyLogical = 'legacy/old.txt';
    const key = `uploads/admin/${legacyLogical}`;
    const object = await privateBucket.put(key, 'legacy row', metadata);
    await request('/__test/legacy', 204, options(null, { path: legacyLogical, objectKey: key, version: object.version }));
    await request('/__test/migrate', 204);
    const list = await (await request('/api/private/list?path=r2/legacy', 200, { cookie: owner })).json();
    assert.deepEqual(list.entries.map(({ name }) => name), ['old.txt']);
    assert.equal(await (await request('/api/private/file/r2/legacy/old.txt', 200, { cookie: owner })).text(), 'legacy row');
  });

  await t.test('the root lists mounts and cross-mount moves are rejected', async () => {
    await request('/__test/mount', 204, options(null, {
      id: 'mount-m2', space: 'private', name: 'm2', backendId: 'backend-r2-private', rootPrefix: 'm2/',
    }));
    const publicRoot = await (await request('/api/list', 200)).json();
    assert.deepEqual(publicRoot.entries, [{ type: 'folder', name: 'r2' }]);
    const privateRoot = await (await request('/api/private/list', 200, { cookie: owner })).json();
    assert.deepEqual(privateRoot.entries, [{ type: 'folder', name: 'r2' }, { type: 'folder', name: 'm2' }]);

    const bytes = Buffer.from('m2 content');
    const init = await (await request('/api/private/upload/init', 200, options(owner, {
      path: 'm2', name: 'm2.txt', size: bytes.length, contentType: 'text/plain',
    }))).json();
    assert.equal(decodeToken(init.token).k, 'm2/admin/m2.txt');
    const part = await request('/api/private/upload/part?part=1&token=' + init.token, 200, options(owner, bytes, 'PUT'));
    const completed = await request('/api/private/upload/complete?token=' + init.token, 200, options(owner, {
      parts: [await part.json()],
    }));
    assert.equal((await completed.json()).path, 'm2/m2.txt');
    assert.equal(await (await request('/api/private/file/m2/m2.txt', 200, { cookie: owner })).text(), 'm2 content');
    const m2List = await (await request('/api/private/list?path=m2', 200, { cookie: owner })).json();
    const m2Version = m2List.entries.find(({ name }) => name === 'm2.txt').version;
    const share = await (await request('/api/shares', 201, options(owner, { path: 'm2/m2.txt', version: m2Version }))).json();
    assert.equal(await (await request('/api/share/' + share.id + '/file', 200)).text(), 'm2 content');

    const r2File = await uploadPrivate(owner, 'admin', '', 'r2-file.txt', 'r2 content');
    const moved = await request('/api/private/move', 400, options(owner, {
      folder: 'm2', files: [{ path: 'r2/r2-file.txt', version: r2File.version }],
    }));
    assert.equal((await moved.json()).error, 'CROSS_MOUNT_MOVE');
    assert.equal(await (await request('/api/private/file/r2/r2-file.txt', 200, { cookie: owner })).text(), 'r2 content');
  });

  await t.test('mounts can be renamed and restored without moving objects', async () => {
    const m2List = await (await request('/api/private/list?path=m2', 200, { cookie: owner })).json();
    const version = m2List.entries.find(({ name }) => name === 'm2.txt').version;
    const share = await (await request('/api/shares', 201, options(owner, { path: 'm2/m2.txt', version }))).json();
    await request('/api/folder-shortcuts', 200, options(owner, {
      space: 'private', path: 'm2', action: 'favorite',
    }));

    await request('/api/admin/storage/mounts/mount-m2', 200, options(owner, { name: 'm2ren' }, 'PUT'));
    await request('/api/private/file/m2/m2.txt', 404, { cookie: owner });
    assert.equal(await (await request('/api/private/file/m2ren/m2.txt', 200, { cookie: owner })).text(), 'm2 content');
    assert.equal(await (await request('/api/share/' + share.id + '/file', 200)).text(), 'm2 content');

    const shortcuts = await (await request('/api/folder-shortcuts', 200, { cookie: owner })).json();
    assert.ok(shortcuts.favorites.some(({ path }) => path === 'm2ren'));
    const root = await (await request('/api/private/list', 200, { cookie: owner })).json();
    assert.deepEqual(root.entries.map(({ name }) => name), ['r2', 'm2ren']);

    const renamePrefix = await request('/api/admin/storage/mounts/mount-m2', 409, options(owner, {
      rootPrefix: 'elsewhere/',
    }, 'PUT'));
    assert.equal((await renamePrefix.json()).error, 'MOUNT_NOT_EMPTY');

    await request('/api/admin/storage/mounts/mount-m2', 200, options(owner, {}, 'DELETE'));
    await request('/api/private/file/m2ren/m2.txt', 404, { cookie: owner });
    const hidden = await (await request('/api/private/list', 200, { cookie: owner })).json();
    assert.deepEqual(hidden.entries.map(({ name }) => name), ['r2']);

    await request('/api/admin/storage/mounts/mount-m2/restore', 200, options(owner, {}, 'POST'));
    assert.equal(await (await request('/api/private/file/m2ren/m2.txt', 200, { cookie: owner })).text(), 'm2 content');
    await request('/api/folder-shortcuts', 200, options(owner, {
      space: 'private', path: 'm2ren', action: 'unfavorite',
    }));
    const cleaned = await (await request('/api/folder-shortcuts', 200, { cookie: owner })).json();
    assert.ok(!cleaned.favorites.some(({ path }) => path === 'm2ren'), JSON.stringify(cleaned));
  });

  await t.test('storage administration encrypts secrets and guards mounts', async () => {
    const snapshot = await (await request('/api/admin/storage', 200, { cookie: owner })).json();
    assert.equal(snapshot.backends.length, 2);
    assert.equal(snapshot.mounts.length, 3);
    assert.ok(snapshot.backends.every((backend) => backend.config.accessKeyId === undefined));

    const created = await (await request('/api/admin/storage/backends', 201, options(owner, {
      kind: 's3',
      name: '测试 S3',
      config: {
        endpoint: 'https://s3.example.invalid',
        region: 'auto',
        bucket: 'midori-test',
        addressingMode: 'path',
      },
      credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'super-secret-value' },
    }))).json();
    assert.equal(created.hasSecret, true);
    assert.equal(created.config.bucket, 'midori-test');
    assert.equal(JSON.stringify(created).includes('super-secret-value'), false);

    const raw = await (await request('/__test/backend-secret?id=' + created.id, 200)).json();
    assert.ok(raw.ciphertext.startsWith('v1.'));
    assert.equal(raw.ciphertext.includes('super-secret-value'), false);
    assert.equal(raw.ciphertext.includes('AKIAEXAMPLE'), false);

    const mount = await (await request('/api/admin/storage/mounts', 201, options(owner, {
      space: 'public', name: 's3m', backendId: created.id, rootPrefix: 's3m/',
    }))).json();
    assert.equal(mount.name, 's3m');

    const credentials = await (await request('/__test/credentials?id=' + created.id, 200)).json();
    assert.equal(credentials.accessKeyId, 'AKIAEXAMPLE');
    assert.equal(credentials.secretAccessKey, 'super-secret-value');
    const capabilities = await (await request('/__test/mount-backend?space=public&name=s3m', 200)).json();
    assert.deepEqual(capabilities.capabilities.sort(), ['batchDelete', 'multipart', 'serverSideCopy']);

    const root = await (await request('/api/list', 200)).json();
    assert.deepEqual(root.entries.map(({ name }) => name), ['r2', 's3m']);

    const overlap = await request('/api/admin/storage/mounts', 409, options(owner, {
      space: 'public', name: 's3m2', backendId: created.id, rootPrefix: 's3m/nested/',
    }));
    assert.equal((await overlap.json()).error, 'MOUNT_PREFIX_OVERLAP');

    const mismatch = await request('/api/admin/storage/mounts', 400, options(owner, {
      space: 'public', name: 'leak', backendId: 'backend-r2-private', rootPrefix: 'leak/',
    }));
    assert.equal((await mismatch.json()).error, 'MOUNT_SPACE_MISMATCH');

    const inUse = await request('/api/admin/storage/backends/' + created.id, 409, options(owner, {}, 'DELETE'));
    assert.equal((await inUse.json()).error, 'BACKEND_IN_USE');

    await request(`/api/admin/storage/backends/backend-r2-public/test`, 200, options(owner, {}, 'POST'));

    await request('/api/admin/storage/mounts/' + mount.id, 200, options(owner, {}, 'DELETE'));
    await request('/api/admin/storage/backends/' + created.id, 200, options(owner, {}, 'DELETE'));

    const locked = await request('/api/admin/storage/mounts/mount-r2-public', 409, options(owner, {}, 'DELETE'));
    assert.equal((await locked.json()).error, 'DEFAULT_MOUNT_LOCKED');
  });

  await t.test('mount renames are case-sensitive and rewrite the root row exactly', async () => {
    await request('/__test/mount', 204, options(null, {
      id: 'mount-mm', space: 'private', name: 'mm', backendId: 'backend-r2-private', rootPrefix: 'mm/',
    }));
    await request('/__test/mount', 204, options(null, {
      id: 'mount-MM', space: 'private', name: 'MM', backendId: 'backend-r2-private', rootPrefix: 'MM/',
    }));
    assert.equal(await uploadPrivateAt(owner, 'mm', '', 'a.txt', 'mm content'), 'mm/admin/a.txt');
    assert.equal(await uploadPrivateAt(owner, 'MM', '', 'keep.txt', 'upper content'), 'MM/admin/keep.txt');

    await request('/api/admin/storage/mounts/mount-mm', 200, options(owner, { name: 'mm-renamed' }, 'PUT'));

    const upper = await (await request('/api/private/list?path=MM', 200, { cookie: owner })).json();
    assert.deepEqual(upper.entries.map(({ name }) => name), ['keep.txt']);
    assert.equal(await (await request('/api/private/file/MM/keep.txt', 200, { cookie: owner })).text(), 'upper content');

    const stats = await (await request('/api/private/size?path=mm-renamed', 200, { cookie: owner })).json();
    assert.deepEqual({ files: stats.files, folders: stats.folders }, { files: 1, folders: 0 });

    const rows = await (await request('/__test/private-entries', 200)).json();
    const root = rows.find((row) => row.mountId === 'mount-mm' && row.type === 'folder');
    assert.deepEqual(root, {
      ownerId: 'owner', path: 'mm-renamed', parent: '', name: 'mm-renamed', type: 'folder', mountId: 'mount-mm',
    });
    assert.equal(rows.some((row) => row.path === 'mm-renamed/'), false);
    assert.equal(rows.some((row) => row.path === 'mm-renamed/keep.txt'), false);
  });

  await t.test('unmount, read-only and share policies are enforced consistently', async () => {
    const listed = await (await request('/api/private/list?path=mm-renamed', 200, { cookie: owner })).json();
    const version = listed.entries.find(({ name }) => name === 'a.txt').version;
    const share = await (await request('/api/shares', 201, options(owner, {
      path: 'mm-renamed/a.txt', version,
    }))).json();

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

    const readOnlyPublic = await request('/api/admin/storage/mounts', 201, options(owner, {
      space: 'public', name: 'ropub', backendId: 'backend-r2-public', rootPrefix: 'ropub/', writable: false,
    }));
    assert.equal((await readOnlyPublic.json()).name, 'ropub');
    const sourceList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: owner })).json();
    const sourceVersion = sourceList.entries.find(({ name }) => name === 'private.txt').version;
    const publish = await request('/api/publish', 403, options(owner, {
      source: sourcePath, version: sourceVersion, folder: 'ropub', name: 'published.txt',
    }));
    assert.equal((await publish.json()).error, 'DESTINATION_READ_ONLY');

    await request('/api/admin/storage/mounts/mount-mm', 200, options(owner, { writable: true }, 'PUT'));
  });

  await t.test('backend connection settings are locked while mounts reference them', async () => {
    const locked = await request('/api/admin/storage/backends/backend-r2-public', 409, options(owner, {
      config: { binding: 'PRIVATE_BUCKET' },
    }, 'PUT'));
    assert.equal((await locked.json()).error, 'BACKEND_IN_USE');
    const snapshot = await (await request('/api/admin/storage', 200, { cookie: owner })).json();
    assert.equal(snapshot.backends.find(({ id }) => id === 'backend-r2-public').config.binding, 'BUCKET');

    const duplicate = await (await request('/api/admin/storage/backends', 201, options(owner, {
      kind: 'r2', name: 'duplicate public', config: { binding: 'BUCKET' },
    }))).json();
    const overlap = await request('/api/admin/storage/mounts', 409, options(owner, {
      space: 'public', name: 'duplicate-root', backendId: duplicate.id, rootPrefix: 'public/sub/',
    }));
    assert.equal((await overlap.json()).error, 'MOUNT_PREFIX_OVERLAP');
    await request(`/api/admin/storage/backends/${duplicate.id}`, 200, options(owner, {}, 'DELETE'));
  });

  await t.test('deleting a backend removes disabled private index rows without deleting objects', async () => {
    const backend = await (await request('/api/admin/storage/backends', 201, options(owner, {
      kind: 'r2', name: 'orphan backend', config: { binding: 'PRIVATE_BUCKET' },
    }))).json();
    const mount = await (await request('/api/admin/storage/mounts', 201, options(owner, {
      space: 'private', name: 'orph', backendId: backend.id, rootPrefix: 'orph/',
    }))).json();
    assert.equal(await uploadPrivateAt(owner, 'orph', '', 'data.txt', 'orphan data'), 'orph/admin/data.txt');

    await request(`/api/admin/storage/mounts/${mount.id}`, 200, options(owner, {}, 'DELETE'));
    await request(`/api/admin/storage/backends/${backend.id}`, 200, options(owner, {}, 'DELETE'));
    const rows = await (await request('/__test/private-entries', 200)).json();
    assert.equal(rows.some((row) => row.mountId === mount.id), false);
    assert.ok(await privateBucket.head('orph/admin/data.txt'));
    await request('/api/private/file/orph/data.txt', 404, { cookie: owner });

    // The catalog must still accept writes after the mount disappeared.
    await uploadPrivate(owner, 'admin', '', 'after-cascade.txt', 'after cascade');
  });

  await t.test('files and folders cannot share a logical path', async () => {
    await request('/api/private/mkdir', 200, options(owner, { path: mountPath(''), name: 'collision-folder' }));
    await request('/api/private/upload/init', 409, options(owner, {
      path: mountPath(''), name: 'collision-folder', size: 1, contentType: 'text/plain',
    }));
    await uploadPrivate(owner, 'admin', '', 'collision-file.txt', 'file');
    await request('/api/private/mkdir', 409, options(owner, { path: mountPath(''), name: 'collision-file.txt' }));
    await request('/api/private/upload/init', 409, options(owner, {
      path: mountPath('collision-file.txt'), name: 'child.txt', size: 1, contentType: 'text/plain',
    }));
    await request('/api/private/mkdir', 409, options(owner, { path: mountPath('collision-file.txt'), name: 'child' }));
  });

  await t.test('uploads and shares stay inside each account tree', async () => {
    const account = { id: 'other-admin', username: 'other', role: 'administrator' };
    const payload = { typ: 'session-v3', id: randomUUID(), sub: account.id, exp: ownerPayload.exp };
    await request('/__test/fixtures', 204, options(null, { account, id: payload.id, expires: payload.exp * 1000 }));
    const otherCookie = sessionCookie(payload);

    const uploadPath = '/api/private/upload';
    const { token } = await (await request(uploadPath + '/init', 200, options(owner, {
      path: mountPath(''), name: 'upload.txt', size: 1,
    }))).json();
    const decoded = decodeToken(token);
    assert.equal(decoded.accountId, 'owner');
    assert.equal(decoded.ownerId, 'owner');
    const abortPath = uploadPath + '/abort?token=';
    const forbidden = await request(abortPath + token, 401, options(otherCookie));
    assert.equal((await forbidden.json()).error, 'BAD_UPLOAD_TOKEN');
    await request(abortPath + token, 200, options(owner));

    const name = 'cross-account.txt';
    const path = mountPath(`${folder}/${name}`);
    const ownerUpload = await prepareUpload(owner, folder, name, 'first account');
    const otherUpload = await prepareUpload(otherCookie, folder, name, 'second account');
    const ownerKey = decodeToken(ownerUpload.token).k;
    const otherKey = decodeToken(otherUpload.token).k;
    assert.equal(ownerKey, `uploads/admin/${folder}/${name}`);
    assert.equal(otherKey, `uploads/other/${folder}/${name}`);
    await finishUpload(owner, ownerUpload);
    await finishUpload(otherCookie, otherUpload);
    const ownerHead = await privateBucket.head(ownerKey);
    const otherHead = await privateBucket.head(otherKey);
    assert.ok(ownerHead);
    assert.ok(otherHead);

    const share = await (await request('/api/shares', 201, options(owner, {
      path, version: ownerHead.version,
    }))).json();
    const otherOverwrite = await prepareUpload(otherCookie, folder, name, 'second account v2', true);
    await finishUpload(otherCookie, otherOverwrite);

    // Each account keeps its own file, and the owner's share is untouched.
    const ownerList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: owner })).json();
    assert.equal(ownerList.entries.find((entry) => entry.name === name).version, ownerHead.version);
    const otherList = await (await request(`/api/private/list?path=${mountPath(folder)}`, 200, { cookie: otherCookie })).json();
    assert.notEqual(otherList.entries.find((entry) => entry.name === name).version, ownerHead.version);
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: owner })).text(), 'first account');
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: otherCookie })).text(), 'second account v2');
    assert.equal(await (await request('/api/private/file/' + path + `?account=${account.id}`, 200, { cookie: owner })).text(), 'second account v2');
    assert.equal(await (await request('/api/share/' + share.id + '/file', 200)).text(), 'first account');

    await request('/api/private/file', 200, options(owner, { path }, 'DELETE'));
    assert.equal(await privateBucket.head(`uploads/admin/${folder}/${name}`), null);
    assert.ok(await privateBucket.head(otherKey));
    await request('/api/share/' + share.id + '/file', 404);
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: otherCookie })).text(), 'second account v2');
    await request('/api/private/file', 200, options(otherCookie, { path }, 'DELETE'));
  });

  await t.test('shares expire, revoke independently, and reject replacement of identical bytes', async () => {
    const makeShare = (days) => request('/api/shares', 201, options(owner, { path: sourcePath, version: privateFile.version, days })).then((r) => r.json());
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
    const expired = await (await request('/__test/fixtures', 200, options(null, { path: sourcePath, version: privateFile.version }))).json();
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
    assert.deepEqual(files.map((file) => file.path), [mountPath('search/one/Finder notes.txt')]);
    await request('/api/private/search?' + query, 401);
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
    await request('/api/private/move', 200, options(owner, {
      folder: mountPath('move-target'), files: [moves[0], { path: moves[1].path, version: another.version }],
    }));
    await request('/api/private/file/' + path, 404, { cookie: owner });
    await finishUpload(owner, inflight, 409);
    const reusedPath = await prepareUpload(owner, 'move-origin', 'item.txt', 'new file at the old path');
    assert.notEqual(decodeToken(reusedPath.token).k, before.key);
    await finishUpload(owner, reusedPath);
    assert.equal(await (await request('/api/private/file/' + path, 200, { cookie: owner })).text(), 'new file at the old path');
    assert.equal(await (await request('/api/private/file/' + mountPath('move-target/second.txt'), 200, { cookie: owner })).text(), 'second item');
    const { file } = await (await request('/api/share/' + id, 200)).json();
    assert.equal(file.name, 'renamed.txt');
    assert.equal(await (await request('/api/share/' + id + '/file', 200)).text(), 'keep this file');
  });

  await t.test('password protected shares scope the unlock cookie and count successful opens', async () => {
    const path = mountPath('move-origin/item.txt');
    const directory = await (await request('/api/private/list?path=' + encodeURIComponent(mountPath('move-origin')), 200, { cookie: owner })).json();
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
    const init = await request('/api/upload/init', 200, options(owner, {
      path: mountPath(''), name: 'idempotent.txt', size: data.length, contentType: 'text/plain',
    }));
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
});
