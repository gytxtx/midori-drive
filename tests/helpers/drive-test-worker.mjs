import worker, { PublishQueue as Queue, RateLimiter, DriveState as Store } from '../../worker/index.ts';
import { backendForMount } from '../../worker/storage-runtime.ts';

/**
 * Test-only Worker shared by `tests/helpers/drive.ts` (Vitest/Miniflare) and
 * `scripts/drive-selftest.mjs` (node:test).
 *
 * Both harnesses bundle this exact file, so the `/__test/*` endpoints and the
 * `DriveState`/`PublishQueue` subclasses have a single source. It stays plain
 * ESM because the node:test script cannot import TypeScript directly; the
 * relative imports resolve when esbuild bundles it from `tests/helpers`.
 *
 * Keep this file free of Node built-ins: it runs inside workerd.
 */

export { RateLimiter };

/** Returns a response for a known `/__test/*` route, or `null` to pass through. */
async function handleTestRequest(request, env) {
  const url = new URL(request.url);
  const pathname = url.pathname;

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
    await env.DRIVE_STATE.getByName('owner')
      .restart()
      .catch(() => undefined);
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
    const id = url.searchParams.get('id');
    const session = await env.DRIVE_STATE.getByName('owner').getUploadSession(id);
    return Response.json({ uploadId: session?.target.u });
  }
  if (pathname === '/__test/backend-secret') {
    const id = url.searchParams.get('id') ?? '';
    const ciphertext = await env.DRIVE_STATE.getByName('owner').rawBackendSecret(id);
    return Response.json({ ciphertext });
  }
  if (pathname === '/__test/credentials') {
    const id = url.searchParams.get('id') ?? '';
    return Response.json(await env.DRIVE_STATE.getByName('owner').backendCredentials(id));
  }
  if (pathname === '/__test/mount-backend') {
    const space = url.searchParams.get('space') ?? 'public';
    const name = url.searchParams.get('name') ?? '';
    const mount = await env.DRIVE_STATE.getByName('owner').resolveMount(space, name);
    if (!mount) return new Response(null, { status: 404 });
    const backend = await backendForMount(env, mount);
    return Response.json({ capabilities: [...backend.capabilities] });
  }
  if (pathname === '/__test/private-entries') {
    return Response.json(await env.DRIVE_STATE.getByName('owner').dumpPrivateEntries());
  }
  if (pathname === '/__test/share') {
    const body = await request.json();
    const state = env.DRIVE_STATE.getByName('owner');
    const reference = await state.privateFile('owner', body.path);
    if (!reference) return new Response(null, { status: 404 });
    const share = await state.createShare(
      'owner',
      body.path,
      reference.version,
      body.days ?? 7,
      'owner',
      reference.objectKey,
      reference.mountId,
    );
    return Response.json({ id: share?.id ?? null });
  }
  if (pathname === '/__test/account-hash') {
    const username = url.searchParams.get('username') ?? '';
    const secret = await env.DRIVE_STATE.getByName('owner').getAccountWithSecret(username);
    return Response.json({ hash: secret?.passwordHash ?? null, mustChangePassword: secret?.mustChangePassword ?? null });
  }
  if (pathname === '/__test/catalog-maintenance') {
    const state = env.DRIVE_STATE.getByName('owner');
    const fixture = await request.json();
    await state.configureCatalogMaintenance(fixture);
    return new Response(null, { status: 204 });
  }
  if (pathname === '/__test/publish') {
    const body = await request.json();
    const queue = env.PUBLISH_QUEUE.getByName('public');
    const state = env.DRIVE_STATE.getByName('owner');
    if (body.action === 'suspend') await queue.suspend();
    if (body.action === 'resume') await queue.resume();
    if (body.action === 'source') return Response.json({ source: await queue.jobSource(body.id) });
    if (body.action === 'set-source') await queue.setJobSource(body.id, body.source);
    if (body.action === 'clear-renames') await state.clearMountRenames();
    if (body.action === 'job') return Response.json({ job: await queue.jobRow(body.id) });
    if (body.action === 'configure-handoff') {
      await queue.configureAbortHandoff(body.available);
      return Response.json({ ok: true });
    }
    if (body.action === 'patch-job') await queue.patchJob(body.id, body.patch);
    if (body.action === 'queue-abort') {
      await queue.queueMultipartAbort(body.backendId ?? null, body.mountId ?? null, body.objectKey, body.uploadId);
    }
    if (body.action === 'aborts') return Response.json({ aborts: await queue.pendingAbortRows() });
    if (body.action === 'drain-aborts') return Response.json(await queue.drainMultipartAborts(body.now, body.limit));
    if (body.action === 'clear-aborts') await queue.clearAborts();
    if (body.action === 'cleanup') return Response.json({ count: await queue.cleanup(body.now) });
    if (body.action === 'run-until') return Response.json(await queue.runUntil(body.id, body.maxSteps));
    return Response.json({ ok: true });
  }
  if (pathname === '/__test/passkey') {
    const body = await request.json();
    const state = env.DRIVE_STATE.getByName('owner');
    if (body.action === 'seed-legacy') {
      for (const [key, value] of Object.entries(body.values)) await env.AUTH.put(key, JSON.stringify(value));
      return new Response(null, { status: 204 });
    }
    if (body.action === 'save') return Response.json({ saved: await state.savePasskey(body.credential) });
    if (body.action === 'list') return Response.json({ credentials: await state.listPasskeys(body.accountId) });
    return new Response(null, { status: 404 });
  }
  if (pathname === '/__test/upload-session') {
    const body = await request.json();
    const state = env.DRIVE_STATE.getByName('owner');
    if (body.action === 'seed') {
      await state.seedUploadSession(body);
      return new Response(null, { status: 204 });
    }
    if (body.action === 'seed-many') {
      await state.seedManyUploadSessions(body);
      return new Response(null, { status: 204 });
    }
    if (body.action === 'get') return Response.json({ session: (await state.uploadSessionRow(body.id)) ?? null });
    if (body.action === 'count') return Response.json({ count: await state.countUploadSessions(body.backendId) });
    if (body.action === 'cleanup') return Response.json(await state.runUploadSessionCleanup(body.now));
    return new Response(null, { status: 204 });
  }
  if (pathname !== '/__test/fixtures') return null;

  const { account, id, expires, path, version, legacy } = await request.json();
  const state = env.DRIVE_STATE.getByName('owner');
  if (account) {
    await state.seedSession(account, id, expires);
    return new Response(null, { status: 204 });
  }
  const reference = legacy ? null : await state.privateFile('owner', path);
  const { id: shareId } = await state.createShare(
    'owner',
    path,
    version,
    legacy ? 7 : -1,
    'owner',
    reference?.objectKey ?? null,
    reference?.mountId ?? 'mount-r2-private',
  );
  return Response.json({ id: shareId });
}

export default {
  async fetch(request, env, ctx) {
    return (await handleTestRequest(request, env)) ?? worker.fetch(request, env, ctx);
  },
};

/**
 * `DriveState` with SQLite seeding hooks. Column lists must match
 * `worker/drive-state.ts`; adding a NOT NULL column means updating `seedSession`
 * here (and nothing else, because both harnesses bundle this file).
 */
export class DriveState extends Store {
  catalogBackendAvailable = false;

  async backendForMountId(id) {
    const backend = await super.backendForMountId(id);
    if (id === 'mount-catalog-fault' && !this.catalogBackendAvailable) {
      const unavailable = async () => {
        throw new Error('Test catalog backend unavailable');
      };
      backend.head = unavailable;
      backend.delete = unavailable;
    }
    return backend;
  }

  async abortMultipartOnBackend(backendId, objectKey, uploadId) {
    if (backendId === 'transient-backend') throw new Error('Test transient multipart abort failure');
    return super.abortMultipartOnBackend(backendId, objectKey, uploadId);
  }

  configureCatalogMaintenance({ pending, cleanup, available }) {
    if (pending) {
      this.ctx.storage.sql.exec(
        'INSERT INTO private_pending (id, ownerId, path, objectKey, writeId, mountId) VALUES (1, ?, ?, ?, ?, ?)',
        pending.ownerId,
        pending.path,
        pending.objectKey,
        pending.writeId,
        pending.mountId,
      );
    }
    for (const { mountId, objectKey } of cleanup ?? []) {
      this.ctx.storage.sql.exec('INSERT INTO private_cleanup (mountId, objectKey) VALUES (?, ?)', mountId, objectKey);
    }
    if (available !== undefined) this.catalogBackendAvailable = available;
  }

  seedSession(account, id, expires) {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO accounts (id, username, role, password_hash, display_name, status, must_change_password, quota_bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      account.id,
      account.username,
      account.role,
      account.passwordHash ?? null,
      account.displayName ?? null,
      account.status ?? 'active',
      account.mustChangePassword ? 1 : 0,
      account.quotaBytes ?? null,
      Date.now(),
    );
    if (id) this.addSession(id, expires, account.id);
  }

  seedMount({ id, space, name, backendId, rootPrefix, backendName = 'R2 附加' }) {
    const binding = space === 'public' ? 'BUCKET' : 'PRIVATE_BUCKET';
    this.ctx.storage.sql.exec(
      "INSERT OR IGNORE INTO backends (id, kind, name, config, createdAt) VALUES (?, 'r2', ?, ?, ?)",
      backendId,
      backendName,
      JSON.stringify({ binding }),
      Date.now(),
    );
    this.ctx.storage.sql.exec(
      'INSERT INTO mounts (id, space, name, backendId, rootPrefix, writable, sortOrder, createdAt) VALUES (?, ?, ?, ?, ?, 1, 1, ?)',
      id,
      space,
      name,
      backendId,
      rootPrefix,
      Date.now(),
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
    return this.ctx.storage.sql
      .exec('SELECT ownerId, path, parent, name, type, mountId FROM private_entries ORDER BY ownerId, path')
      .toArray();
  }

  clearMountRenames() {
    this.ctx.storage.sql.exec('DELETE FROM mount_rename_pending');
  }

  rawBackendSecret(id) {
    return this.ctx.storage.sql.exec('SELECT ciphertext FROM backend_secrets WHERE backendId = ?', id).toArray()[0]?.ciphertext ?? null;
  }

  seedUploadSession({ id, backendId, path = '', size = 1, expiresAt, retryAt, status = 'active', abortAttempts = 0, target }) {
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO upload_sessions ' +
        '(id, backendId, path, size, target, resumeKey, expiresAt, retryAt, status, abort_attempts) ' +
        'VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)',
      id,
      backendId,
      path,
      size,
      JSON.stringify(target),
      expiresAt,
      retryAt,
      status,
      abortAttempts,
    );
  }

  uploadSessionRow(id) {
    return this.ctx.storage.sql.exec('SELECT * FROM upload_sessions WHERE id = ?', id).toArray()[0] ?? null;
  }

  seedManyUploadSessions({ backendId, count, expiresAt, retryAt, status = 'canceling', target }) {
    this.ctx.storage.transactionSync(() => {
      for (let index = 0; index < count; index += 1) {
        this.ctx.storage.sql.exec(
          'INSERT INTO upload_sessions ' +
            '(id, backendId, path, size, target, resumeKey, expiresAt, retryAt, status, abort_attempts) ' +
            "VALUES (?, ?, '', 1, ?, NULL, ?, ?, ?, 0)",
          'bulk-' + index,
          backendId,
          JSON.stringify(target),
          expiresAt,
          retryAt,
          status,
        );
      }
    });
  }

  countUploadSessions(backendId) {
    return this.ctx.storage.sql.exec('SELECT COUNT(*) AS count FROM upload_sessions WHERE backendId = ?', backendId).one().count;
  }

  async runUploadSessionCleanup(now) {
    const count = await this.uploads.cleanup(
      now,
      (session) => this.abortStoredUpload(session),
      (session) => this.handOffUploadAbort(session),
    );
    return { count };
  }
}

/**
 * `PublishQueue` with hooks for suspending background work and advancing the
 * alarm deterministically instead of polling with real timers.
 */
export class PublishQueue extends Queue {
  configureAbortHandoff(available) {
    if (available) this.ctx.storage.sql.exec('DROP TRIGGER IF EXISTS test_fail_abort_handoff');
    else {
      this.ctx.storage.sql.exec(
        "CREATE TRIGGER IF NOT EXISTS test_fail_abort_handoff BEFORE INSERT ON multipart_aborts BEGIN SELECT RAISE(FAIL, 'Test multipart abort handoff unavailable'); END",
      );
    }
  }

  suspended() {
    return this.ctx.storage.sql.exec("SELECT 1 FROM queue_meta WHERE key = 'test.suspended'").toArray().length > 0;
  }

  async suspend() {
    this.ctx.storage.sql.exec(
      "INSERT INTO queue_meta (key, value) VALUES ('test.suspended', '1') ON CONFLICT (key) DO UPDATE SET value = '1'",
    );
    // Park the alarm far out instead of deleting it: wake() only schedules when
    // no alarm exists, so queued work stays observable until resume().
    await this.ctx.storage.setAlarm(Date.now() + 86_400_000);
  }

  async resume() {
    this.ctx.storage.sql.exec("DELETE FROM queue_meta WHERE key = 'test.suspended'");
    await this.ctx.storage.setAlarm(Date.now() + 10);
  }

  jobSource(id) {
    return this.ctx.storage.sql.exec('SELECT source FROM jobs WHERE id = ?', id).toArray()[0]?.source ?? null;
  }

  setJobSource(id, source) {
    this.ctx.storage.sql.exec('UPDATE jobs SET source = ? WHERE id = ?', source, id);
  }

  jobRow(id) {
    return this.ctx.storage.sql.exec('SELECT * FROM jobs WHERE id = ?', id).toArray()[0] ?? null;
  }

  pendingJobIds() {
    return this.ctx.storage.sql
      .exec("SELECT id FROM jobs WHERE status IN ('queued', 'copying') ORDER BY seq")
      .toArray()
      .map((row) => row.id);
  }

  patchJob(id, patch) {
    for (const [column, value] of Object.entries(patch)) {
      this.ctx.storage.sql.exec(`UPDATE jobs SET ${column} = ? WHERE id = ?`, value, id);
    }
  }

  pendingAbortRows() {
    return this.ctx.storage.sql.exec('SELECT * FROM multipart_aborts ORDER BY id').toArray();
  }

  clearAborts() {
    this.ctx.storage.sql.exec('DELETE FROM multipart_aborts');
  }

  /**
   * Runs the queue alarm until `id` reaches a terminal state. Each alarm handles
   * one copy step (and may drain aborts), so this loops instead of sleeping.
   * Returns the raw row plus diagnostics so callers can fail with context.
   */
  async runUntil(id, maxSteps = 200) {
    for (let step = 0; step < maxSteps; step += 1) {
      const job = this.jobRow(id);
      if (!job) return { job: null, steps: step, pending: this.pendingJobIds() };
      if (job.status === 'completed' || job.status === 'failed') return { job, steps: step };
      if (this.suspended()) return { job, steps: step, suspended: true, pending: this.pendingJobIds() };
      await super.alarm();
    }
    return { job: this.jobRow(id), steps: maxSteps, pending: this.pendingJobIds(), exhausted: true };
  }

  async alarm() {
    if (this.suspended()) return;
    return super.alarm();
  }
}
