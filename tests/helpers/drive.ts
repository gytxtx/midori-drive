import { createHmac, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { bundleSource } from './bundle';
import { createMiniflare, type MiniflareInstance } from './miniflare';

/**
 * Full-stack drive harness: one Worker bundle, one Miniflare instance and the
 * request/upload helpers the former `scripts/drive-selftest.mjs` kept inline.
 *
 * Each test file builds its own harness and seeds the state it needs, so files
 * never depend on execution order.
 */

export const DRIVE_TEST_ORIGIN = 'http://localhost';
export const PRIVATE_UPLOAD_ROUTE = '/api/private/upload';

/**
 * Worker entry used by the harness. It adds `/__test/*` endpoints for seeding
 * and exposes a `DriveState` subclass so tests can inspect SQLite internals.
 */
const DRIVE_TEST_WORKER_SOURCE = `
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
    if (pathname === '/__test/cron') {
      const { scheduledTime } = await request.json();
      const work = [];
      await worker.scheduled({ scheduledTime, cron: '0 3 * * *' }, env, { waitUntil: (promise) => work.push(promise) });
      await Promise.all(work);
      return new Response(null, { status: 204 });
    }
    if (pathname === '/__test/upload-provider-id') {
      const id = new URL(request.url).searchParams.get('id');
      const session = await env.DRIVE_STATE.getByName('owner').getUploadSession(id);
      return Response.json({ uploadId: session?.target.u });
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
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO accounts (id, username, role, password_hash, display_name, status, must_change_password, quota_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      account.id, account.username, account.role, account.passwordHash ?? null, account.displayName ?? null,
      account.status ?? 'active', account.mustChangePassword ? 1 : 0, account.quotaBytes ?? null, Date.now());
    if (id) this.addSession(id, expires, account.id);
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
`;

export interface BackendView {
  id: string;
  kind: 'r2' | 's3';
  name: string;
  config: Record<string, unknown>;
  hasSecret: boolean;
  mountCount: number;
}

export interface MountView {
  id: string;
  space: 'public' | 'private';
  name: string;
  backendId: string;
  rootPrefix: string;
  prefixRevision: number;
  writable: boolean;
  enabled: boolean;
  sortOrder: number;
}

export interface StorageSnapshot {
  backends: BackendView[];
  mounts: MountView[];
}

export interface UploadPart {
  partNumber: number;
  etag: string;
}

export interface PreparedUpload {
  token: string;
  parts: UploadPart[];
}

export interface SeedAccount {
  id: string;
  username: string;
  role: 'administrator' | 'member';
  passwordHash?: string | null;
  displayName?: string | null;
  status?: 'active' | 'disabled';
  mustChangePassword?: boolean;
  quotaBytes?: number | null;
}

export interface SessionPayload {
  typ: 'session-v2' | 'session-v3';
  id: string;
  sub: string;
  exp: number;
}

export interface DriveRequestOptions {
  cookie?: string | null;
  /** Objects are JSON-encoded; `Uint8Array` is sent as a binary body. */
  data?: unknown;
  method?: string;
  headers?: Record<string, string>;
  /** Defaults to the harness origin. `null` omits the Origin header. */
  origin?: string | null;
  /** Defaults to a rotating 192.0.2.x address so unrelated requests avoid limits. */
  ip?: string;
}

export interface SeedMountInput {
  id: string;
  space: 'public' | 'private';
  name: string;
  backendId: string;
  rootPrefix: string;
  backendName?: string;
}

/**
 * `Response.json()` is typed as `unknown` by `@cloudflare/workers-types`.
 * Integration assertions read JSON shapes that the Worker itself types, so the
 * harness exposes a deliberately loose generic instead of casting everywhere.
 */
export interface DriveResponse extends Omit<Response, 'json'> {
  json<T = Record<string, any>>(): Promise<T>;
}

export interface DriveHarness {
  origin: string;
  password: string;
  mf: MiniflareInstance;
  publicBucket: R2Bucket;
  privateBucket: R2Bucket;
  request(path: string, expected: number | number[], options?: DriveRequestOptions): Promise<DriveResponse>;
  login(username?: string, password?: string): Promise<string>;
  kv(name?: string): Promise<KVNamespace>;
  decodeToken(token: string): Record<string, any>;
  signToken(payload: unknown): string;
  sessionCookie(payload: SessionPayload): string;
  seedSession(account: SeedAccount, options?: { exp?: number }): Promise<{ cookie: string; id: string; exp: number }>;
  seedMount(input: SeedMountInput): Promise<void>;
  storageSnapshot(cookie: string): Promise<StorageSnapshot>;
  createR2Backend(
    cookie: string,
    status: number,
    name: string,
    binding: string,
    mount?: { space: 'public' | 'private'; name: string; rootPrefix: string; writable?: boolean },
  ): Promise<BackendView & { error?: string }>;
  standardMounts(cookie: string): Promise<{
    publicBackend: BackendView;
    privateBackend: BackendView;
    publicMount: MountView;
    privateMount: MountView;
  }>;
  prepareUpload(cookie: string, path: string, name: string, data: string | Uint8Array, overwrite?: boolean): Promise<PreparedUpload>;
  finishUpload(cookie: string, upload: PreparedUpload, status?: number | number[]): Promise<DriveResponse>;
  uploadPrivate(
    cookie: string,
    username: string,
    path: string,
    name: string,
    data: string | Uint8Array,
    overwrite?: boolean,
  ): Promise<R2Object | null>;
  uploadPrivateAt(
    cookie: string,
    mount: string,
    path: string,
    name: string,
    data: string | Uint8Array,
    overwrite?: boolean,
  ): Promise<string>;
  waitForJob(cookie: string, id: string): Promise<{ id: string; status: string; copied?: number; error?: string; createdBy?: string }>;
  restartDriveState(): Promise<void>;
  dispose(): Promise<void>;
}

/** PBKDF2 hash in the format the Worker expects (10000 rounds, SHA-256). */
export function passwordHash(password: string): string {
  const salt = randomBytes(16);
  return `pbkdf2-sha256:10000:${salt.toString('hex')}:${pbkdf2Sync(password, salt, 10_000, 32, 'sha256').toString('hex')}`;
}

/** Builds the mount path used by the standard `r2` mount (`r2/<path>`). */
export function mountPath(path: string): string {
  return path ? `r2/${path}` : 'r2';
}

export async function createDriveHarness(options: { origin?: string } = {}): Promise<DriveHarness> {
  const origin = options.origin ?? DRIVE_TEST_ORIGIN;
  const source = await bundleSource(DRIVE_TEST_WORKER_SOURCE, { external: ['cloudflare:workers'] });
  const password = randomBytes(24).toString('hex');
  const secret = randomBytes(32).toString('hex');
  const storageSecret = randomBytes(32).toString('hex');

  const mf = createMiniflare({
    name: 'drive-integration',
    script: source,
    bindings: {
      ADMIN_USERNAME: 'admin',
      ADMIN_PASSWORD_HASH: passwordHash(password),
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
  });

  const [publicBucket, privateBucket] = await Promise.all([mf.getR2Bucket('BUCKET'), mf.getR2Bucket('PRIVATE_BUCKET')]);

  let requestIp = 1;
  const nextIp = () => '192.0.2.' + ((requestIp++ % 250) + 1);

  async function request(path: string, expected: number | number[], options: DriveRequestOptions = {}): Promise<DriveResponse> {
    const { cookie, data, method = 'GET', headers = {}, origin: requestOrigin = origin, ip } = options;
    const binary = data instanceof Uint8Array;
    const body = binary ? data : data === undefined ? undefined : JSON.stringify(data);
    const requestHeaders: Record<string, string> = {
      'cf-connecting-ip': ip ?? nextIp(),
      ...(requestOrigin === null ? {} : { origin: requestOrigin }),
      ...(binary ? { 'content-length': String(data.length) } : {}),
      ...(cookie ? { cookie } : {}),
      ...headers,
    };

    const response = await mf.dispatchFetch(origin + path, {
      method,
      ...(body === undefined ? {} : { body: body as BodyInit }),
      headers: requestHeaders,
    });
    const allowed = Array.isArray(expected) ? expected : [expected];
    if (!allowed.includes(response.status)) {
      throw new Error(`${method} ${path}: expected ${allowed.join('|')}, got ${response.status}`);
    }
    return response as unknown as DriveResponse;
  }

  function decodeToken(token: string): Record<string, any> {
    return JSON.parse(Buffer.from(token.split('.')[0]!, 'base64url').toString('utf8'));
  }

  function signToken(payload: unknown): string {
    const value = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`;
  }

  function sessionCookie(payload: SessionPayload): string {
    return 'md_session=' + signToken(payload);
  }

  async function login(username = 'admin', loginPassword = password): Promise<string> {
    const response = await request('/api/admin/login', 200, {
      method: 'POST',
      data: { username, password: loginPassword },
    });
    const setCookie = response.headers.get('set-cookie');
    if (!setCookie) throw new Error('login response is missing set-cookie');
    return setCookie.split(';', 1)[0]!;
  }

  async function seedSession(account: SeedAccount, seedOptions: { exp?: number } = {}) {
    const id = randomUUID();
    const exp = seedOptions.exp ?? Math.floor(Date.now() / 1000) + 7 * 86_400;
    await request('/__test/fixtures', 204, {
      method: 'POST',
      data: { account, id, expires: exp * 1000 },
    });
    return { cookie: sessionCookie({ typ: 'session-v3', id, sub: account.id, exp }), id, exp };
  }

  async function seedMount(input: SeedMountInput): Promise<void> {
    await request('/__test/mount', 204, { method: 'POST', data: input });
  }

  async function storageSnapshot(cookie: string): Promise<StorageSnapshot> {
    return (await request('/api/admin/storage', 200, { cookie })).json() as Promise<StorageSnapshot>;
  }

  async function createR2Backend(
    cookie: string,
    status: number,
    name: string,
    binding: string,
    mount?: { space: 'public' | 'private'; name: string; rootPrefix: string; writable?: boolean },
  ) {
    const response = await request('/api/admin/storage/backends', status, {
      method: 'POST',
      cookie,
      data: { kind: 'r2', name, config: { binding }, ...(mount ? { mount } : {}) },
    });
    return (await response.json()) as BackendView & { error?: string };
  }

  async function standardMounts(cookie: string) {
    const publicBackend = await createR2Backend(cookie, 201, 'Test public R2', 'BUCKET', {
      space: 'public',
      name: 'r2',
      rootPrefix: 'public/',
    });
    const privateBackend = await createR2Backend(cookie, 201, 'Test private R2', 'PRIVATE_BUCKET', {
      space: 'private',
      name: 'r2',
      rootPrefix: 'uploads/',
    });
    const snapshot = await storageSnapshot(cookie);
    const publicMount = snapshot.mounts.find((mount) => mount.space === 'public' && mount.name === 'r2');
    const privateMount = snapshot.mounts.find((mount) => mount.space === 'private' && mount.name === 'r2');
    if (!publicMount || !privateMount) throw new Error('standard mounts were not created');
    return { publicBackend, privateBackend, publicMount, privateMount };
  }

  async function prepareUpload(
    cookie: string,
    path: string,
    name: string,
    data: string | Uint8Array,
    overwrite = false,
  ): Promise<PreparedUpload> {
    const bytes = Buffer.from(data);
    const response = await request(PRIVATE_UPLOAD_ROUTE + '/init', 200, {
      method: 'POST',
      cookie,
      data: {
        path: mountPath(path),
        name,
        size: bytes.length,
        contentType: 'text/plain',
        overwrite,
      },
    });
    const { token, partSize } = (await response.json()) as { token: string; partSize: number };
    const parts: UploadPart[] = [];
    for (let offset = 0; offset < bytes.length; offset += partSize) {
      const partNumber = offset / partSize + 1;
      const uploaded = await request(PRIVATE_UPLOAD_ROUTE + `/part?part=${partNumber}&token=${token}`, 200, {
        method: 'PUT',
        cookie,
        data: bytes.subarray(offset, offset + partSize),
      });
      parts.push((await uploaded.json()) as UploadPart);
    }
    return { token, parts };
  }

  async function finishUpload(cookie: string, upload: PreparedUpload, status: number | number[] = 200): Promise<DriveResponse> {
    return request(PRIVATE_UPLOAD_ROUTE + '/complete?token=' + upload.token, status, {
      method: 'POST',
      cookie,
      data: { parts: upload.parts },
    });
  }

  async function uploadPrivate(
    cookie: string,
    username: string,
    path: string,
    name: string,
    data: string | Uint8Array,
    overwrite = false,
  ): Promise<R2Object | null> {
    const prepared = await prepareUpload(cookie, path, name, data, overwrite);
    const key = `uploads/${username}/${path ? path + '/' : ''}${name}`;
    const response = await finishUpload(cookie, prepared);
    const { path: returned } = (await response.json()) as { path: string };
    if (returned !== mountPath(path ? `${path}/${name}` : name)) {
      throw new Error(`unexpected returned path: ${returned}`);
    }
    return privateBucket.head(key);
  }

  async function uploadPrivateAt(
    cookie: string,
    mount: string,
    path: string,
    name: string,
    data: string | Uint8Array,
    overwrite = false,
  ): Promise<string> {
    const bytes = Buffer.from(data);
    const init = await request(PRIVATE_UPLOAD_ROUTE + '/init', 200, {
      method: 'POST',
      cookie,
      data: {
        path: path ? `${mount}/${path}` : mount,
        name,
        size: bytes.length,
        contentType: 'text/plain',
        overwrite,
      },
    });
    const { token, partSize } = (await init.json()) as { token: string; partSize: number };
    const parts: UploadPart[] = [];
    for (let offset = 0; offset < bytes.length; offset += partSize) {
      const partNumber = offset / partSize + 1;
      const uploaded = await request(PRIVATE_UPLOAD_ROUTE + `/part?part=${partNumber}&token=${token}`, 200, {
        method: 'PUT',
        cookie,
        data: bytes.subarray(offset, offset + partSize),
      });
      parts.push((await uploaded.json()) as UploadPart);
    }
    await finishUpload(cookie, { token, parts });
    const { mounts } = await storageSnapshot(cookie);
    const target = mounts.find((item) => item.space === 'private' && item.name === (mount || '/'));
    if (!target) throw new Error('upload target mount was not found');
    const key = `${target.rootPrefix}admin/${path ? path + '/' : ''}${name}`;
    if (!(await privateBucket.head(key))) throw new Error(`uploaded object missing at ${key}`);
    return key;
  }

  async function waitForJob(cookie: string, id: string) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const { jobs } = (await (await request('/api/publish', 200, { cookie })).json()) as {
        jobs: Array<{ id: string; status: string; copied?: number; error?: string; createdBy?: string }>;
      };
      const job = jobs.find((candidate) => candidate.id === id);
      if (job?.status === 'completed' || job?.status === 'failed') return job;
      await wait(250);
    }
    throw new Error('Publish job did not reach a terminal state');
  }

  async function restartDriveState(): Promise<void> {
    await request('/__test/restart-drive-state', 204);
  }

  return {
    origin,
    password,
    mf,
    publicBucket,
    privateBucket,
    request,
    login,
    kv: (name = 'AUTH') => mf.getKVNamespace(name),
    decodeToken,
    signToken,
    sessionCookie,
    seedSession,
    seedMount,
    storageSnapshot,
    createR2Backend,
    standardMounts,
    prepareUpload,
    finishUpload,
    uploadPrivate,
    uploadPrivateAt,
    waitForJob,
    restartDriveState,
    dispose: () => mf.dispose(),
  };
}
