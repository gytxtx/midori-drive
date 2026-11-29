import { DurableObject } from 'cloudflare:workers';
import { addAccountColumn } from './accounts';
import { metadataValue, PUBLISH_ID_METADATA, type PutOptions, type UploadedPart, WRITE_ID_METADATA } from './backends';
import { driveState } from './drive-state';
import { catalogMountPath, logicalCatalogPath, logicalMountPath, type MountRecord, mountRelativePath, ROOT_MOUNT_NAME } from './mounts';
import { keyFor } from './paths';
import { PRIVATE_UPLOAD_ID } from './private-catalog';
import { hasFileAncestor, headFile, type StorageRef } from './r2';
import { backendForMount } from './storage-runtime';
import type { Env } from './types';

const MEBIBYTE = 1024 * 1024;
const WAKE_DELAY = 500;
const RENAME_BATCH = 32;
const RENAME_RETRY_DELAY = 60_000;
const DEFAULT_SOURCE_MOUNT = 'mount-r2-private';
const DEFAULT_DESTINATION_MOUNT = 'mount-r2-public';
// A provider abort only needs to be attempted a handful of times: after the
// sixth retry the row has been around for most of a day and the multipart is
// either already gone or unreachable without operator action.
const ABORT_BATCH = 12;
const ABORT_MAX_ATTEMPTS = 8;
const ABORT_BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000];

type PublishStatus = 'queued' | 'copying' | 'completed' | 'failed';
type PublishError =
  | 'SOURCE_CHANGED'
  | 'SOURCE_UNAVAILABLE'
  | 'DESTINATION_CHANGED'
  | 'DESTINATION_NOT_FOUND'
  | 'DESTINATION_READ_ONLY'
  | 'COPY_FAILED';

type Job = {
  seq: number;
  id: string;
  ownerId: string;
  source: string;
  sourceMountId: string;
  sourcePrefixRevision: number;
  sourceKey: string | null;
  sourceVersion: string;
  destination: string;
  destinationMountId: string;
  destinationPrefixRevision: number;
  destinationKey: string | null;
  destinationVersion: string | null;
  size: number;
  copied: number;
  partSize: number;
  uploadId: string | null;
  status: PublishStatus;
  error: PublishError | null;
  createdAt: number;
  createdBy: string;
};

/** The subset of a job row needed to find the multipart upload it left behind. */
type JobAbortRef = {
  id: string;
  uploadId: string | null;
  destination: string;
  destinationMountId: string;
  destinationPrefixRevision: number;
  destinationKey: string | null;
};

type MultipartAbort = {
  id: number;
  backendId: string | null;
  mountId: string | null;
  jobId: string | null;
  objectKey: string;
  uploadId: string;
  attempts: number;
  retryAt: number;
  createdAt: number;
};

function abortBackoff(attempts: number): number {
  const index = Math.min(Math.max(attempts, 1) - 1, ABORT_BACKOFF_MS.length - 1);
  return ABORT_BACKOFF_MS[index]!;
}

class PublishFailure extends Error {
  constructor(readonly code: PublishError) {
    super(code);
  }
}

function jobView(job: Job) {
  const { id, source, destination, size, copied, status, error, createdAt, createdBy } = job;
  return { id, source, destination, size, copied, status, error, createdAt, createdBy };
}

export class PublishQueue extends DurableObject<Env> {
  private readonly publicWrites = new Map<string, Promise<unknown>>();

  private get sql() {
    return this.ctx.storage.sql;
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS jobs (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, source TEXT NOT NULL,
      sourceKey TEXT, sourceVersion TEXT NOT NULL, destination TEXT NOT NULL, destinationVersion TEXT,
      size INTEGER NOT NULL, copied INTEGER NOT NULL, partSize INTEGER NOT NULL, uploadId TEXT,
      status TEXT NOT NULL, error TEXT, createdAt INTEGER NOT NULL, createdBy TEXT NOT NULL
    )`);
    addAccountColumn(this.sql, 'jobs', 'createdBy');
    const columns = new Set(
      this.sql
        .exec<{ name: string }>('PRAGMA table_info(jobs)')
        .toArray()
        .map(({ name }) => name),
    );
    if (!columns.has('sourceKey')) this.sql.exec('ALTER TABLE jobs ADD COLUMN sourceKey TEXT');
    if (!columns.has('sourceMountId')) {
      this.sql.exec(`ALTER TABLE jobs ADD COLUMN sourceMountId TEXT NOT NULL DEFAULT '${DEFAULT_SOURCE_MOUNT}'`);
    }
    if (!columns.has('destinationMountId')) {
      this.sql.exec(`ALTER TABLE jobs ADD COLUMN destinationMountId TEXT NOT NULL DEFAULT '${DEFAULT_DESTINATION_MOUNT}'`);
    }
    if (!columns.has('sourcePrefixRevision')) this.sql.exec('ALTER TABLE jobs ADD COLUMN sourcePrefixRevision INTEGER NOT NULL DEFAULT 0');
    if (!columns.has('destinationPrefixRevision'))
      this.sql.exec('ALTER TABLE jobs ADD COLUMN destinationPrefixRevision INTEGER NOT NULL DEFAULT 0');
    if (!columns.has('destinationKey')) this.sql.exec('ALTER TABLE jobs ADD COLUMN destinationKey TEXT');
    if (!columns.has('ownerId')) {
      this.sql.exec("ALTER TABLE jobs ADD COLUMN ownerId TEXT NOT NULL DEFAULT 'owner'");
    }
    this.sql.exec('CREATE INDEX IF NOT EXISTS jobs_status ON jobs (status, seq)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS parts (
      jobId TEXT NOT NULL, partNumber INTEGER NOT NULL, etag TEXT NOT NULL,
      PRIMARY KEY (jobId, partNumber)
    )`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS queue_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    // Durable "please abort this multipart upload" work list. Rows outlive the
    // job and the mount, so a provider hiccup cannot strand parts on the bill.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS multipart_aborts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, backendId TEXT, mountId TEXT, jobId TEXT,
      objectKey TEXT NOT NULL, uploadId TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, retryAt INTEGER NOT NULL, createdAt INTEGER NOT NULL,
      UNIQUE (objectKey, uploadId)
    )`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS multipart_aborts_due ON multipart_aborts (retryAt, id)');
    this.migratePaths();
  }

  private migratePaths(): void {
    const migrated = this.sql.exec("SELECT 1 FROM queue_meta WHERE key = 'storage.version'").toArray().length > 0;
    if (migrated) return;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec("UPDATE jobs SET source = 'r2/' || source WHERE source NOT LIKE 'r2/%'");
      this.sql.exec("UPDATE jobs SET destination = 'r2/' || destination WHERE destination NOT LIKE 'r2/%'");
      this.sql.exec("INSERT INTO queue_meta (key, value) VALUES ('storage.version', '2')");
    });
  }

  private getJob(id: string): Job | null {
    return this.sql.exec<Job>('SELECT * FROM jobs WHERE id = ?', id).toArray()[0] ?? null;
  }

  private async wake() {
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + WAKE_DELAY);
    }
  }

  async enqueue(source: string, sourceVersion: string, destination: string, createdBy: string, ownerId: string, overwriteVersion?: string) {
    const state = driveState(this.env);
    const [sourceTarget, destinationTarget] = await Promise.all([
      state.locatePath('private', source),
      state.locatePath('public', destination),
    ]);
    if (!sourceTarget?.rel) return { error: 'SOURCE_CHANGED' as const };
    const reference = await state.privateFile(ownerId, catalogMountPath(sourceTarget.mount.name, sourceTarget.rel));
    if (!reference || reference.mountId !== sourceTarget.mount.id || reference.version !== sourceVersion) {
      return { error: 'SOURCE_CHANGED' as const };
    }
    if (!destinationTarget) return { error: 'DESTINATION_NOT_FOUND' as const };
    if (!destinationTarget.rel) return { error: 'DESTINATION_IS_FOLDER' as const };
    if (!destinationTarget.mount.writable) return { error: 'DESTINATION_READ_ONLY' as const };
    const sourceBackend = await backendForMount(this.env, sourceTarget.mount);
    const destinationStore: StorageRef = {
      backend: await backendForMount(this.env, destinationTarget.mount),
      prefix: destinationTarget.mount.rootPrefix,
    };
    const [file, existing, folderProbe, parentFile] = await Promise.all([
      sourceBackend.head(reference.objectKey),
      headFile(destinationStore, destinationTarget.rel),
      destinationStore.backend.list({ prefix: keyFor(destinationStore.prefix, destinationTarget.rel, true), limit: 1 }),
      hasFileAncestor(destinationStore, destinationTarget.rel),
    ]);
    if (folderProbe.objects.length || parentFile) return { error: 'DESTINATION_IS_FOLDER' as const };
    if (!file || file.revision !== sourceVersion) return { error: 'SOURCE_CHANGED' as const };
    if (existing && existing.revision !== overwriteVersion) {
      return { error: 'ALREADY_EXISTS' as const, version: existing.revision };
    }
    if (!existing && overwriteVersion !== undefined) return { error: 'DESTINATION_CHANGED' as const };

    const id = crypto.randomUUID();
    const partSize = Math.max(25, Math.ceil(file.size / (10_000 * MEBIBYTE))) * MEBIBYTE;
    const job = this.sql
      .exec<Job>(
        `INSERT INTO jobs (id, ownerId, source, sourceMountId, sourcePrefixRevision, sourceKey, sourceVersion,
         destination, destinationMountId, destinationPrefixRevision, destinationKey,
         destinationVersion, size, copied, partSize, status, createdAt, createdBy)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'queued', ?, ?) RETURNING *`,
        id,
        ownerId,
        source,
        sourceTarget.mount.id,
        sourceTarget.mount.prefixRevision,
        reference.objectKey,
        file.revision,
        destination,
        destinationTarget.mount.id,
        destinationTarget.mount.prefixRevision,
        keyFor(destinationStore.prefix, destinationTarget.rel),
        existing?.revision ?? null,
        file.size,
        partSize,
        Date.now(),
        createdBy,
      )
      .one();
    await this.wake();
    return { job: jobView(job) };
  }

  listJobs(before: number | null) {
    const rows = this.sql
      .exec<Job>('SELECT * FROM jobs WHERE seq < ? ORDER BY seq DESC LIMIT 21', before ?? Number.MAX_SAFE_INTEGER)
      .toArray();
    return { jobs: rows.slice(0, 20).map(jobView), cursor: rows.length > 20 ? rows[19].seq : null };
  }

  /**
   * Removes finished jobs past retention. Any multipart upload still referenced
   * by a failed row is queued for a durable abort first, otherwise deleting the
   * row would make the orphaned parts impossible to locate.
   */
  async cleanup(now = Date.now()): Promise<number> {
    const cutoff = now - 30 * 86_400_000;
    const old = this.sql
      .exec<JobAbortRef>(
        `SELECT id, uploadId, destination, destinationMountId, destinationPrefixRevision, destinationKey
         FROM jobs WHERE status IN ('completed', 'failed') AND createdAt <= ? LIMIT 500`,
        cutoff,
      )
      .toArray();
    for (const job of old) {
      if (job.uploadId) await this.queueJobAbort(job, now);
    }
    this.ctx.storage.transactionSync(() => {
      for (const { id } of old) {
        this.sql.exec('DELETE FROM parts WHERE jobId = ?', id);
        this.sql.exec('DELETE FROM jobs WHERE id = ?', id);
      }
    });
    return old.length;
  }

  async retry(id: string) {
    const job = this.getJob(id);
    if (!job) return 'NOT_FOUND';
    if (job.status !== 'failed' || job.error !== 'COPY_FAILED') return 'CANNOT_RETRY';
    // `uploadId` is about to be cleared, so hand the old multipart to the abort
    // queue first or it can never be addressed again.
    if (job.uploadId) await this.queueJobAbort(job);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM parts WHERE jobId = ?', id);
      this.sql.exec("UPDATE jobs SET status = 'queued', copied = 0, uploadId = NULL, error = NULL WHERE id = ?", id);
    });
    await this.wake();
    return 'OK';
  }

  /** The object key the job's multipart upload was created for. */
  private jobDestinationKey(job: JobAbortRef, mount: MountRecord | null): string | null {
    if (job.destinationKey) return job.destinationKey;
    if (!mount || mount.prefixRevision !== job.destinationPrefixRevision) return null;
    const rel = mountRelativePath(mount.name, job.destination);
    return rel ? keyFor(mount.rootPrefix, rel) : null;
  }

  private enqueueAbort(
    input: { backendId: string | null; mountId: string | null; jobId?: string | null; objectKey: string; uploadId: string },
    now = Date.now(),
  ): void {
    this.sql.exec(
      `INSERT INTO multipart_aborts (backendId, mountId, jobId, objectKey, uploadId, attempts, retryAt, createdAt)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?) ON CONFLICT (objectKey, uploadId) DO NOTHING`,
      input.backendId,
      input.mountId,
      input.jobId ?? null,
      input.objectKey,
      input.uploadId,
      now,
      now,
    );
  }

  private async queueJobAbort(job: JobAbortRef, now = Date.now()): Promise<void> {
    const mount = await driveState(this.env)
      .mountById(job.destinationMountId)
      .catch(() => null);
    const objectKey = this.jobDestinationKey(job, mount);
    if (!objectKey) {
      // Without the exact key the provider abort can never match; nothing sane
      // is left to retry, so surface it instead of looping forever.
      console.error('Publish job multipart upload has no resolvable object key', job.id);
      return;
    }
    this.enqueueAbort(
      { backendId: mount?.backendId ?? null, mountId: job.destinationMountId, jobId: job.id, objectKey, uploadId: job.uploadId! },
      now,
    );
  }

  /**
   * Entry point used by upload flows (DRIVE_STATE) that cannot abort a multipart
   * upload themselves. `backendId` may be null when only the mount is known.
   */
  async queueMultipartAbort(backendId: string | null, mountId: string | null, objectKey: string, uploadId: string): Promise<void> {
    this.enqueueAbort({ backendId, mountId, objectKey, uploadId });
    await this.wake();
  }

  /** Rows waiting for an abort, oldest due first; exposed for tests and diagnostics. */
  pendingAborts(limit = ABORT_BATCH) {
    return this.sql
      .exec<{ id: number; backendId: string | null; objectKey: string; uploadId: string; attempts: number; retryAt: number }>(
        'SELECT id, backendId, objectKey, uploadId, attempts, retryAt FROM multipart_aborts ORDER BY retryAt, id LIMIT ?',
        limit,
      )
      .toArray();
  }

  /**
   * Aborts at most `limit` due multipart uploads. Success removes the row and
   * clears the owning job's `uploadId`; transient failures back off (1m → 6h),
   * and permanent ones (backend deleted, key unreachable without credentials,
   * or too many attempts) are dropped with a log so the queue cannot spin.
   */
  async drainMultipartAborts(now = Date.now(), limit = ABORT_BATCH): Promise<{ processed: number; more: boolean }> {
    const rows = this.sql
      .exec<MultipartAbort>('SELECT * FROM multipart_aborts WHERE retryAt <= ? ORDER BY retryAt, id LIMIT ?', now, limit)
      .toArray();
    const state = driveState(this.env);
    for (const row of rows) {
      try {
        const backendId =
          row.backendId ?? (row.mountId ? ((await state.mountById(row.mountId).catch(() => null))?.backendId ?? null) : null);
        if (!backendId) {
          console.warn('Dropping multipart abort for a deleted backend', row.objectKey, row.uploadId);
          this.sql.exec('DELETE FROM multipart_aborts WHERE id = ?', row.id);
          continue;
        }
        const outcome = await state.abortMultipartOnBackend(backendId, row.objectKey, row.uploadId);
        if (outcome !== 'OK') {
          console.error('Dropping multipart abort: backend or credentials unavailable', backendId, row.objectKey, row.uploadId, outcome);
          this.sql.exec('DELETE FROM multipart_aborts WHERE id = ?', row.id);
          continue;
        }
        this.ctx.storage.transactionSync(() => {
          this.sql.exec('DELETE FROM multipart_aborts WHERE id = ?', row.id);
          if (row.jobId) {
            this.sql.exec('UPDATE jobs SET uploadId = NULL WHERE id = ? AND uploadId = ?', row.jobId, row.uploadId);
          }
        });
      } catch (error) {
        const attempts = row.attempts + 1;
        if (attempts >= ABORT_MAX_ATTEMPTS) {
          console.error('Giving up aborting multipart upload', row.objectKey, row.uploadId, attempts, error);
          this.sql.exec('DELETE FROM multipart_aborts WHERE id = ?', row.id);
          continue;
        }
        console.warn('Multipart abort failed; retrying later', row.objectKey, row.uploadId, error);
        this.sql.exec('UPDATE multipart_aborts SET attempts = ?, retryAt = ? WHERE id = ?', attempts, now + abortBackoff(attempts), row.id);
      }
    }
    return { processed: rows.length, more: rows.length === limit };
  }

  /** Rewrites in-flight job paths when a mount is renamed. Object keys stay put. */
  renameMountPaths(mountId: string, oldName: string, newName: string): void {
    const oldBase = logicalMountPath(oldName, '');
    const newBase = logicalMountPath(newName, '');
    const oldPrefix = oldBase ? `${oldBase}/` : '';
    const newPrefix = newBase ? `${newBase}/` : '';
    // A root-mount source has an empty base, so every job row matches. Excluding
    // rows that already use the destination keeps a retried intent idempotent.
    const fromRoot = oldName === ROOT_MOUNT_NAME;
    const rewrite = (column: 'source' | 'destination', mountColumn: 'sourceMountId' | 'destinationMountId') => {
      this.sql.exec(
        `UPDATE jobs
         SET ${column} = CASE WHEN ${column} = ? THEN ? ELSE ? || substr(${column}, length(?) + 1) END
         WHERE ${mountColumn} = ? AND (${column} = ? OR substr(${column}, 1, length(?)) = ?)
         ${fromRoot ? `AND NOT (${column} = ? OR substr(${column}, 1, length(?)) = ?)` : ''}`,
        oldBase,
        newBase,
        newPrefix,
        oldPrefix,
        mountId,
        oldBase,
        oldPrefix,
        oldPrefix,
        ...(fromRoot ? [newBase, newPrefix, newPrefix] : []),
      );
    };
    this.ctx.storage.transactionSync(() => {
      rewrite('source', 'sourceMountId');
      rewrite('destination', 'destinationMountId');
    });
  }

  /**
   * Applies durable rename intents committed by DriveState.updateMount(), in
   * order. An intent is deleted only after its rewrite commits; re-running one is
   * a no-op because the old prefix no longer matches any job row.
   */
  private async drainMountRenames(): Promise<{ more: boolean; failed: boolean }> {
    const state = driveState(this.env);
    const pending = await state.pendingMountRenames(RENAME_BATCH);
    for (const rename of pending) {
      try {
        this.renameMountPaths(rename.mountId, rename.oldName, rename.newName);
        await state.completeMountRename(rename.seq);
      } catch (error) {
        console.error('Publish mount rename sync failed', rename.mountId, error);
        await state.failMountRename(rename.seq).catch(() => undefined);
        // Later intents may chain onto this name (A→B then B→C), so keep order.
        return { more: true, failed: true };
      }
    }
    return { more: pending.length === RENAME_BATCH, failed: false };
  }

  /** Called after DriveState commits a rename intent; the intent survives if this wakeup is lost. */
  async wakeMountRenames(): Promise<void> {
    await this.wake();
  }

  // Multipart completion has no precondition on any provider. Coordinate public
  // writes from the app so a job can recheck the exact revision before committing.
  private async serializePublicWrite<T>(mountId: string, key: string, write: () => Promise<T>): Promise<T> {
    const slot = `${mountId}:${key}`;
    const previous = this.publicWrites.get(slot);
    const current = previous ? previous.catch(() => undefined).then(write) : write();
    this.publicWrites.set(slot, current);
    try {
      return await current;
    } finally {
      if (this.publicWrites.get(slot) === current) this.publicWrites.delete(slot);
    }
  }

  completeUpload(
    mountId: string,
    key: string,
    uploadId: string,
    parts: UploadedPart[],
    prefixRevision: number,
    expectedVersion?: string | null,
    writeId?: string,
  ) {
    return this.serializePublicWrite(mountId, key, async () => {
      const mount = await driveState(this.env).mountById(mountId);
      if (!mount?.enabled || !mount.writable || mount.prefixRevision !== prefixRevision) return false;
      const backend = await backendForMount(this.env, mount);
      if (expectedVersion !== undefined) {
        const existing = await backend.head(key);
        if ((existing?.revision ?? null) !== expectedVersion) {
          // A retry can arrive after the multipart upload and its version change
          // succeeded. The upload-specific metadata makes that retry idempotent.
          return Boolean(writeId && metadataValue(existing, PRIVATE_UPLOAD_ID) === writeId);
        }
      }
      await backend.completeMultipart(key, uploadId, parts);
      return true;
    });
  }

  deleteFile(mountId: string, key: string, prefixRevision: number) {
    return this.serializePublicWrite(mountId, key, async () => {
      const mount = await driveState(this.env).mountById(mountId);
      if (!mount?.enabled || !mount.writable || mount.prefixRevision !== prefixRevision) return false;
      const backend = await backendForMount(this.env, mount);
      if (!(await backend.head(key))) return false;
      await backend.delete(key);
      return true;
    });
  }

  private finish(job: Job) {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM parts WHERE jobId = ?', job.id);
      this.sql.exec("UPDATE jobs SET status = 'completed', copied = size, uploadId = NULL, error = NULL WHERE id = ?", job.id);
    });
  }

  private async jobStores(job: Job) {
    const [sourceMount, destinationMount] = await Promise.all([
      driveState(this.env).mountById(job.sourceMountId),
      driveState(this.env).mountById(job.destinationMountId),
    ]);
    // Missing sides are different failures: the source mount was unmounted or
    // deleted, while the destination may have been unmounted after enqueueing.
    if (!sourceMount?.enabled) throw new PublishFailure('SOURCE_UNAVAILABLE');
    if (!destinationMount?.enabled) throw new PublishFailure('DESTINATION_NOT_FOUND');
    if (!destinationMount.writable) throw new PublishFailure('DESTINATION_READ_ONLY');
    if (sourceMount.prefixRevision !== job.sourcePrefixRevision) throw new PublishFailure('SOURCE_CHANGED');
    if (destinationMount.prefixRevision !== job.destinationPrefixRevision) throw new PublishFailure('DESTINATION_CHANGED');
    return {
      sourceMount,
      destinationMount,
      sourceBackend: await backendForMount(this.env, sourceMount),
      destinationStore: {
        backend: await backendForMount(this.env, destinationMount),
        prefix: destinationMount.rootPrefix,
      } satisfies StorageRef,
    };
  }

  /**
   * Resolves the job's current source path. A rename can leave `job.source` on the
   * old mount name when the cross-DO rewrite was interrupted; the indexed object
   * key still identifies the file, so recover the path from the private catalog.
   */
  private async sourceRelativePath(job: Job, mount: MountRecord, sourceKey: string): Promise<string | null> {
    const rel = mountRelativePath(mount.name, job.source);
    if (rel !== null) return rel;
    const catalogPath = await driveState(this.env).privateObjectPath(job.ownerId, job.sourceMountId, sourceKey);
    if (!catalogPath) return null;
    const current = logicalCatalogPath(catalogPath);
    const recovered = mountRelativePath(mount.name, current);
    if (recovered === null) return null;
    // Persist the recovered path so later alarms no longer need the fallback.
    this.sql.exec('UPDATE jobs SET source = ? WHERE id = ?', current, job.id);
    return recovered;
  }

  private async copy(job: Job) {
    const sourceKey = job.sourceKey;
    if (!sourceKey) throw new PublishFailure('SOURCE_CHANGED');
    const { sourceMount, destinationMount, sourceBackend, destinationStore } = await this.jobStores(job);
    const sourceRel = await this.sourceRelativePath(job, sourceMount, sourceKey);
    if (sourceRel === null) throw new PublishFailure('SOURCE_CHANGED');
    const destinationRel = mountRelativePath(destinationMount.name, job.destination);
    const targetKey = job.destinationKey ?? (destinationRel ? keyFor(destinationStore.prefix, destinationRel) : null);
    if (!targetKey) throw new PublishFailure('DESTINATION_NOT_FOUND');
    const canServerCopy =
      job.size > 0 &&
      job.size <= 5 * 1024 ** 3 &&
      sourceMount.backendId === destinationMount.backendId &&
      sourceBackend.capabilities.has('serverSideCopy') &&
      typeof sourceBackend.copy === 'function' &&
      sourceKey !== targetKey;

    if (!job.uploadId || job.copied === job.size) {
      await this.serializePublicWrite(job.destinationMountId, targetKey, async () => {
        const current = await driveState(this.env).mountById(job.destinationMountId);
        if (!current?.enabled || current.prefixRevision !== job.destinationPrefixRevision) throw new PublishFailure('DESTINATION_CHANGED');
        if (!current.writable) throw new PublishFailure('DESTINATION_READ_ONLY');
        const target = await destinationStore.backend.head(targetKey);
        // A previous alarm may have committed the object before its database write completed.
        if (target && metadataValue(target, PUBLISH_ID_METADATA) === job.id) {
          this.finish(job);
          return;
        }
        if ((target?.revision ?? null) !== job.destinationVersion) throw new PublishFailure('DESTINATION_CHANGED');

        const [source, reference] = await Promise.all([
          sourceBackend.head(sourceKey),
          driveState(this.env).privateFile(job.ownerId, catalogMountPath(sourceMount.name, sourceRel)),
        ]);
        if (source?.revision !== job.sourceVersion || reference?.objectKey !== sourceKey || reference.version !== job.sourceVersion) {
          throw new PublishFailure('SOURCE_CHANGED');
        }
        const metadata: PutOptions = {
          contentType: source.contentType ?? undefined,
          customMetadata: { [PUBLISH_ID_METADATA]: job.id, [WRITE_ID_METADATA]: job.id },
        };
        if (job.size === 0) {
          await destinationStore.backend.put(targetKey, new Uint8Array(0), metadata);
          this.finish(job);
        } else if (canServerCopy) {
          await sourceBackend.copy!(sourceKey, targetKey, metadata);
          this.finish(job);
        } else if (!job.uploadId) {
          const uploadId = await destinationStore.backend.createMultipart(targetKey, metadata);
          this.sql.exec("UPDATE jobs SET uploadId = ?, status = 'copying' WHERE id = ?", uploadId, job.id);
        } else {
          const parts = this.sql
            .exec<{ partNumber: number; etag: string }>('SELECT partNumber, etag FROM parts WHERE jobId = ? ORDER BY partNumber', job.id)
            .toArray();
          await destinationStore.backend.completeMultipart(targetKey, job.uploadId, parts);
          this.finish(job);
        }
      });
      return;
    }

    const length = Math.min(job.partSize, job.size - job.copied);
    const partNumber = Math.floor(job.copied / job.partSize) + 1;
    const source = await sourceBackend.get(sourceKey, { offset: job.copied, length });
    if (source?.meta.revision !== job.sourceVersion) {
      if (source) void source.body.cancel();
      throw new PublishFailure('SOURCE_CHANGED');
    }
    const part = await destinationStore.backend.uploadPart(targetKey, job.uploadId, partNumber, source.body, length);
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO parts VALUES (?, ?, ?)', job.id, part.partNumber, part.etag);
      this.sql.exec('UPDATE jobs SET copied = ? WHERE id = ?', job.copied + length, job.id);
    });
  }

  async alarm() {
    // A backup wakeup preserves progress if the object restarts during the copy.
    await this.ctx.storage.setAlarm(Date.now() + 120_000);
    let renames = { more: false, failed: false };
    try {
      renames = await this.drainMountRenames();
    } catch (error) {
      console.error('Publish mount rename drain failed', error);
      renames = { more: true, failed: true };
    }
    const job = this.sql.exec<Job>("SELECT * FROM jobs WHERE status IN ('queued', 'copying') ORDER BY seq LIMIT 1").toArray()[0];
    if (job) {
      try {
        await this.copy(job);
      } catch (error) {
        const code = error instanceof PublishFailure ? error.code : 'COPY_FAILED';
        if (!(error instanceof PublishFailure)) console.error('Publish copy failed', job.id, error);
        this.sql.exec("UPDATE jobs SET status = 'failed', error = ? WHERE id = ?", code, job.id);
        // Never drop the upload id on the floor: either the abort succeeds
        // during this alarm or it stays queued for a backed-off retry.
        if (job.uploadId) await this.queueJobAbort(job);
      }
    }
    let aborts = { processed: 0, more: false };
    let abortsFailed = false;
    try {
      aborts = await this.drainMultipartAborts();
    } catch (error) {
      console.error('Publish multipart abort drain failed', error);
      abortsFailed = true;
    }
    const pendingJobs = this.sql.exec("SELECT 1 FROM jobs WHERE status IN ('queued', 'copying') LIMIT 1").toArray().length > 0;
    const nextAbortAt = this.sql.exec<{ next: number | null }>('SELECT MIN(retryAt) AS next FROM multipart_aborts').one().next;
    if (pendingJobs) {
      await this.ctx.storage.setAlarm(Date.now() + WAKE_DELAY);
    } else if (renames.failed) {
      await this.ctx.storage.setAlarm(Date.now() + RENAME_RETRY_DELAY);
    } else if (renames.more) {
      await this.ctx.storage.setAlarm(Date.now() + WAKE_DELAY);
    } else if (aborts.more) {
      await this.ctx.storage.setAlarm(Date.now() + WAKE_DELAY);
    } else if (nextAbortAt !== null) {
      // Back off for a minute when the drain itself threw, otherwise honour the
      // earliest retry time (never sooner than the normal wake delay).
      await this.ctx.storage.setAlarm(Math.max(Date.now() + (abortsFailed ? RENAME_RETRY_DELAY : WAKE_DELAY), nextAbortAt));
    } else {
      await this.ctx.storage.deleteAlarm();
    }
  }
}

export function publishQueue(env: Env) {
  return env.PUBLISH_QUEUE.getByName('public');
}
