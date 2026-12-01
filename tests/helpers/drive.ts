import { createHmac, pbkdf2Sync, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { bundleSource } from './bundle';
import { createMiniflare, type MiniflareInstance } from './miniflare';

/**
 * Full-stack drive harness: one Worker bundle, one Miniflare instance and the
 * request/upload helpers the former `scripts/drive-selftest.mjs` kept inline.
 *
 * Each test file builds its own harness and seeds the state it needs, so files
 * never depend on execution order.
 */

const DRIVE_TEST_ORIGIN = 'http://localhost';
export const PRIVATE_UPLOAD_ROUTE = '/api/v1/private/uploads';

/**
 * The test Worker lives in a plain ESM module so `scripts/drive-selftest.mjs`
 * can bundle the same routes and Durable Object subclasses instead of keeping a
 * second copy.
 */
const DRIVE_TEST_WORKER_URL = new URL('./drive-test-worker.mjs', import.meta.url);
const DRIVE_TEST_WORKER_DIR = fileURLToPath(new URL('.', import.meta.url));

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
  /** Advances the queue alarm deterministically until the job is terminal. `cookie` is kept for call-site compatibility. */
  waitForJob(cookie: string, id: string): Promise<{ id: string; status: string; copied?: number; error?: string; createdBy?: string }>;
  suspendPublishQueue(): Promise<void>;
  resumePublishQueue(): Promise<void>;
  publishJobSource(id: string): Promise<string | null>;
  setPublishJobSource(id: string, source: string): Promise<void>;
  publishJob(id: string): Promise<Record<string, any> | null>;
  patchPublishJob(id: string, patch: Record<string, unknown>): Promise<void>;
  queueMultipartAbort(input: { backendId?: string | null; mountId?: string | null; objectKey: string; uploadId: string }): Promise<void>;
  pendingMultipartAborts(): Promise<Array<Record<string, any>>>;
  drainMultipartAborts(now?: number, limit?: number): Promise<{ processed: number; more: boolean }>;
  clearMultipartAborts(): Promise<void>;
  runPublishCleanup(now?: number): Promise<{ count: number }>;
  seedUploadSession(input: {
    id: string;
    backendId: string;
    expiresAt: number;
    retryAt: number;
    status?: 'active' | 'completed' | 'canceling' | 'handoff_pending';
    abortAttempts?: number;
    path?: string;
    size?: number;
    target?: Record<string, unknown>;
  }): Promise<void>;
  uploadSessionRow(id: string): Promise<Record<string, any> | null>;
  seedUploadSessions(input: {
    backendId: string;
    count: number;
    expiresAt: number;
    retryAt: number;
    status?: 'active' | 'completed' | 'canceling' | 'handoff_pending';
    target?: Record<string, unknown>;
  }): Promise<void>;
  countUploadSessions(backendId: string): Promise<number>;
  runUploadSessionCleanup(now: number): Promise<{ count: number }>;
  setAbortHandoffAvailable(available: boolean): Promise<void>;
  clearMountRenames(): Promise<void>;
  restartDriveState(): Promise<void>;
  /** Creates an active share for an existing private catalog path. */
  createShare(path: string, days?: number): Promise<string>;
  /** Reads the stored password hash and pending-change flag for a username. */
  accountHash(username: string): Promise<{ hash: string | null; mustChangePassword: boolean | null }>;
  seedLegacyPasskeys(values: Record<string, unknown>): Promise<void>;
  savePasskey(credential: Record<string, unknown>): Promise<boolean>;
  listPasskeys(accountId: string): Promise<Array<Record<string, unknown>>>;
  dispose(): Promise<void>;
}

/**
 * PBKDF2 hash in the format the Worker expects. Deliberately keeps the legacy
 * 10,000 rounds so older deployments and the login rehash path stay covered;
 * new hashes written by the Worker use 100,000 rounds.
 */
export function passwordHash(password: string, iterations = 10_000): string {
  const salt = randomBytes(16);
  return `pbkdf2-sha256:${iterations}:${salt.toString('hex')}:${pbkdf2Sync(password, salt, iterations, 32, 'sha256').toString('hex')}`;
}

/** Builds the mount path used by the standard `r2` mount (`r2/<path>`). */
export function mountPath(path: string): string {
  return path ? `r2/${path}` : 'r2';
}

export async function createDriveHarness(
  options: { origin?: string; r2DownloadSigning?: string; outboundService?: (request: Request) => Promise<Response> } = {},
): Promise<DriveHarness> {
  const origin = options.origin ?? DRIVE_TEST_ORIGIN;
  const source = await bundleSource(readFileSync(DRIVE_TEST_WORKER_URL, 'utf8'), {
    resolveDir: DRIVE_TEST_WORKER_DIR,
    sourcefile: fileURLToPath(DRIVE_TEST_WORKER_URL),
    external: ['cloudflare:workers'],
  });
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
      ...(options.r2DownloadSigning && { R2_PRIVATE_DOWNLOAD_SIGNING: options.r2DownloadSigning }),
    },
    ...(options.outboundService && { outboundService: options.outboundService }),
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
      ...(allowedRedirect(expected) && { redirect: 'manual' as const }),
      ...(body === undefined ? {} : { body: body as BodyInit }),
      headers: requestHeaders,
    });
    const allowed = Array.isArray(expected) ? expected : [expected];
    if (!allowed.includes(response.status)) {
      throw new Error(`${method} ${path}: expected ${allowed.join('|')}, got ${response.status}`);
    }
    return response as unknown as DriveResponse;
  }

  function signToken(payload: unknown): string {
    const value = Buffer.from(JSON.stringify(payload)).toString('base64url');
    return `${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`;
  }

  function sessionCookie(payload: SessionPayload): string {
    return 'md_session=' + signToken(payload);
  }

  async function login(username = 'admin', loginPassword = password): Promise<string> {
    const response = await request('/api/v1/sessions', 200, {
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
    return (await request('/api/v1/admin/storage', 200, { cookie })).json() as Promise<StorageSnapshot>;
  }

  async function createR2Backend(
    cookie: string,
    status: number,
    name: string,
    binding: string,
    mount?: { space: 'public' | 'private'; name: string; rootPrefix: string; writable?: boolean },
  ) {
    const response = await request('/api/v1/admin/storage/backends', status, {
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
    const response = await request(PRIVATE_UPLOAD_ROUTE, 200, {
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
      const uploaded = await request(PRIVATE_UPLOAD_ROUTE + `/${encodeURIComponent(token)}/parts/${partNumber}`, 200, {
        method: 'PUT',
        cookie,
        data: bytes.subarray(offset, offset + partSize),
      });
      parts.push((await uploaded.json()) as UploadPart);
    }
    return { token, parts };
  }

  async function finishUpload(cookie: string, upload: PreparedUpload, status: number | number[] = 200): Promise<DriveResponse> {
    return request(PRIVATE_UPLOAD_ROUTE + '/' + encodeURIComponent(upload.token) + '/completion', status, {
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
    const init = await request(PRIVATE_UPLOAD_ROUTE, 200, {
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
      const uploaded = await request(PRIVATE_UPLOAD_ROUTE + `/${encodeURIComponent(token)}/parts/${partNumber}`, 200, {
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

  /**
   * Advances the queue alarm until the job finishes instead of polling.
   * `runUntil` returns diagnostics when the queue is suspended or the step
   * budget runs out, so a failure says why rather than "timed out".
   */
  async function waitForJob(_cookie: string, id: string) {
    const result = (await (await publishControl({ action: 'run-until', id })).json()) as {
      job: { id: string; status: string; copied?: number; error?: string; createdBy?: string } | null;
      steps: number;
      pending?: string[];
      suspended?: boolean;
      exhausted?: boolean;
    };
    if (result.suspended) throw new Error(`Publish queue is suspended; resume it before waiting for job ${id}`);
    if (!result.job) throw new Error(`Publish job ${id} disappeared after ${result.steps} queue steps`);
    if (result.job.status !== 'completed' && result.job.status !== 'failed') {
      throw new Error(
        `Publish job ${id} did not reach a terminal state after ${result.steps} queue steps ` +
          `(status=${result.job.status}, pending=${(result.pending ?? []).join(',') || 'none'})`,
      );
    }
    return result.job;
  }

  async function restartDriveState(): Promise<void> {
    await request('/__test/restart-drive-state', 204);
  }

  async function createShare(path: string, days?: number): Promise<string> {
    const { id } = (await (await request('/__test/share', 200, { method: 'POST', data: { path, days } })).json()) as {
      id: string | null;
    };
    if (!id) throw new Error('test share was not created');
    return id;
  }

  async function accountHash(username: string): Promise<{ hash: string | null; mustChangePassword: boolean | null }> {
    return (await (await request(`/__test/account-hash?username=${encodeURIComponent(username)}`, 200)).json()) as {
      hash: string | null;
      mustChangePassword: boolean | null;
    };
  }

  async function publishControl(data: Record<string, unknown>): Promise<DriveResponse> {
    return request('/__test/publish', 200, { method: 'POST', data });
  }

  async function passkeyControl(data: Record<string, unknown>): Promise<DriveResponse> {
    return request('/__test/passkey', 200, { method: 'POST', data });
  }

  return {
    origin,
    password,
    mf,
    publicBucket,
    privateBucket,
    request,
    login,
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
    suspendPublishQueue: async () => {
      await publishControl({ action: 'suspend' });
    },
    resumePublishQueue: async () => {
      await publishControl({ action: 'resume' });
    },
    publishJobSource: async (id: string) => {
      const { source } = (await (await publishControl({ action: 'source', id })).json()) as { source: string | null };
      return source;
    },
    setPublishJobSource: async (id: string, source: string) => {
      await publishControl({ action: 'set-source', id, source });
    },
    publishJob: async (id: string) => {
      const { job } = (await (await publishControl({ action: 'job', id })).json()) as { job: Record<string, any> | null };
      return job;
    },
    patchPublishJob: async (id: string, patch: Record<string, unknown>) => {
      await publishControl({ action: 'patch-job', id, patch });
    },
    queueMultipartAbort: async (input) => {
      await publishControl({ action: 'queue-abort', ...input });
    },
    pendingMultipartAborts: async () => {
      const { aborts } = (await (await publishControl({ action: 'aborts' })).json()) as {
        aborts: Array<Record<string, any>>;
      };
      return aborts;
    },
    drainMultipartAborts: async (now?: number, limit?: number) => {
      return (await (await publishControl({ action: 'drain-aborts', now, limit })).json()) as {
        processed: number;
        more: boolean;
      };
    },
    clearMultipartAborts: async () => {
      await publishControl({ action: 'clear-aborts' });
    },
    runPublishCleanup: async (now?: number) => {
      return (await (await publishControl({ action: 'cleanup', now })).json()) as { count: number };
    },
    seedUploadSession: async (input) => {
      await request('/__test/upload-session', 204, { method: 'POST', data: { action: 'seed', ...input } });
    },
    seedUploadSessions: async (input) => {
      await request('/__test/upload-session', 204, { method: 'POST', data: { action: 'seed-many', ...input } });
    },
    uploadSessionRow: async (id: string) => {
      const { session } = (await (
        await request('/__test/upload-session', 200, { method: 'POST', data: { action: 'get', id } })
      ).json()) as { session: Record<string, any> | null };
      return session;
    },
    countUploadSessions: async (backendId: string) => {
      const { count } = (await (
        await request('/__test/upload-session', 200, { method: 'POST', data: { action: 'count', backendId } })
      ).json()) as { count: number };
      return count;
    },
    runUploadSessionCleanup: async (now: number) => {
      return (await (await request('/__test/upload-session', 200, { method: 'POST', data: { action: 'cleanup', now } })).json()) as {
        count: number;
      };
    },
    setAbortHandoffAvailable: async (available) => {
      await publishControl({ action: 'configure-handoff', available });
    },
    clearMountRenames: async () => {
      await publishControl({ action: 'clear-renames' });
    },
    restartDriveState,
    createShare,
    accountHash,
    seedLegacyPasskeys: async (values) => {
      await request('/__test/passkey', 204, { method: 'POST', data: { action: 'seed-legacy', values } });
    },
    savePasskey: async (credential) => {
      const { saved } = (await (await passkeyControl({ action: 'save', credential })).json()) as { saved: boolean };
      return saved;
    },
    listPasskeys: async (accountId) => {
      const { credentials } = (await (await passkeyControl({ action: 'list', accountId })).json()) as {
        credentials: Array<Record<string, unknown>>;
      };
      return credentials;
    },
    dispose: () => mf.dispose(),
  };
}

function allowedRedirect(expected: number | number[]) {
  return Array.isArray(expected) ? expected.includes(302) : expected === 302;
}
