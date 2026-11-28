import { HttpError } from './http';
import { DEFAULT_PRIVATE_MOUNT_ID } from './mounts';
import { baseName, parentRel } from './paths';
import { toFileEntry, type Entry } from './r2';
import { WRITE_ID_METADATA, metadataValue, type ObjectMeta, type StorageBackend, type UploadedPart } from './backends/types';

export const PRIVATE_UPLOAD_ID = WRITE_ID_METADATA;

export type PrivateFile = { objectKey: string; version: string; mountId: string };
export type PrivateUpload = { path: string; objectKey: string; writeId: string; expectedVersion: string | null; mountId: string };
export type PrivateCursor = { name: string; type: Entry['type'] };
export type PrivateMove = { source: string; destination: string; version: string };

type CatalogEntry = PrivateCursor & { size: number; modified: string; contentType: string; version: string };
type Pending = { path: string; objectKey: string; writeId: string | null; previousKey: string | null; mountId: string };

const PAGE_SIZE = 500;
const STAT_LIMIT = 20_000;

function ensureColumn(sql: SqlStorage, table: string, column: string, definition: string): void {
  const columns = sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
  if (!columns.some((entry) => entry.name === column)) {
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/** One shared directory tree, with each file pointing to its uploader's private bucket key. */
export class PrivateCatalog {
  private pendingWrite: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly resolveBackend: (mountId: string) => Promise<StorageBackend>,
  ) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_entries (
      path TEXT NOT NULL, type TEXT NOT NULL, parent TEXT NOT NULL, name TEXT NOT NULL,
      explicit INTEGER NOT NULL, objectKey TEXT, version TEXT, size INTEGER, modified TEXT,
      contentType TEXT, mountId TEXT NOT NULL, PRIMARY KEY (path, type)
    )`);
    // Upgrades from the pre-mount schema must add the column before any index
    // mentioning it is created below.
    ensureColumn(this.sql, 'private_entries', 'mountId', `TEXT NOT NULL DEFAULT '${DEFAULT_PRIVATE_MOUNT_ID}'`);
    const objectKeyIndex = this.sql.exec<{ name: string }>('PRAGMA index_info(private_object_keys)').toArray();
    if (objectKeyIndex.length && !objectKeyIndex.some(({ name }) => name === 'mountId')) {
      this.sql.exec('DROP INDEX private_object_keys');
    }
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_children ON private_entries (parent, name, type)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_object_keys ON private_entries (mountId, objectKey) WHERE objectKey IS NOT NULL');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_pending (
      id INTEGER PRIMARY KEY CHECK (id = 1), path TEXT NOT NULL, objectKey TEXT NOT NULL,
      writeId TEXT, previousKey TEXT, mountId TEXT NOT NULL
    )`);
    ensureColumn(this.sql, 'private_pending', 'mountId', `TEXT NOT NULL DEFAULT '${DEFAULT_PRIVATE_MOUNT_ID}'`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_cleanup (
      mountId TEXT NOT NULL, objectKey TEXT NOT NULL, PRIMARY KEY (mountId, objectKey)
    )`);
  }

  private get sql() {
    return this.storage.sql;
  }

  file(path: string): PrivateFile | null {
    return this.sql.exec<PrivateFile>(
      "SELECT objectKey, version, mountId FROM private_entries WHERE path = ? AND type = 'file'", path,
    ).toArray()[0] ?? null;
  }

  hasFolder(path: string): boolean {
    return this.sql.exec(
      "SELECT 1 FROM private_entries WHERE path = ? AND type = 'folder'", path,
    ).toArray().length > 0;
  }

  hasFileAncestor(path: string): boolean {
    for (let parent = parentRel(path); parent; parent = parentRel(parent)) {
      if (this.sql.exec(
        "SELECT 1 FROM private_entries WHERE path = ? AND type = 'file'", parent,
      ).toArray().length) return true;
    }
    return false;
  }

  objectOwner(mountId: string, key: string): string | null {
    return this.sql.exec<{ path: string }>(
      'SELECT path FROM private_entries WHERE mountId = ? AND objectKey = ?', mountId, key,
    ).toArray()[0]?.path ?? null;
  }

  moveFiles(moves: PrivateMove[], moved: (move: PrivateMove, file: PrivateFile) => void, mountId?: string) {
    return this.write(async () => {
      await this.recover();
      return this.storage.transactionSync(() => {
        const files: PrivateFile[] = [];
        for (const { source, destination, version } of moves) {
          const file = this.file(source);
          if (!file || file.version !== version) return 'SOURCE_CHANGED';
          if (mountId && file.mountId !== mountId) return 'SOURCE_CHANGED';
          const parent = parentRel(destination);
          if (this.hasFileAncestor(destination)) return 'ALREADY_EXISTS';
          if (parent && !this.sql.exec("SELECT 1 FROM private_entries WHERE path = ? AND type = 'folder'", parent).toArray().length) {
            return 'FOLDER_NOT_FOUND';
          }
          if (source !== destination && this.sql.exec('SELECT 1 FROM private_entries WHERE path = ?', destination).toArray().length) {
            return 'ALREADY_EXISTS';
          }
          files.push(file);
        }
        moves.forEach((move, index) => {
          const { source, destination } = move;
          if (source === destination) return;
          this.sql.exec(
            "UPDATE private_entries SET path = ?, parent = ?, name = ? WHERE path = ? AND type = 'file'",
            destination, parentRel(destination), baseName(destination), source,
          );
          moved(move, files[index]);
        });
        for (const { source, destination } of moves) {
          if (parentRel(source) !== parentRel(destination)) this.pruneParents(source);
        }
        return 'OK';
      });
    });
  }

  list(path: string, after: PrivateCursor | null) {
    const rows = this.sql.exec<CatalogEntry>(
      `SELECT type, name, size, modified, contentType, version FROM private_entries
       WHERE parent = ? AND (name, type) > (?, ?) ORDER BY name, type LIMIT ?`,
      path, after?.name ?? '', after?.type ?? '', PAGE_SIZE + 1,
    ).toArray();
    const entries = rows.slice(0, PAGE_SIZE).map((row): Entry => row.type === 'folder'
      ? { type: 'folder', name: row.name }
      : { type: 'file', name: row.name, size: row.size, modified: row.modified, contentType: row.contentType, version: row.version });
    const last = entries.at(-1);
    const cursor = rows.length > PAGE_SIZE && last ? { name: last.name, type: last.type } : null;
    return { entries, cursor };
  }

  stats(path: string) {
    // In binary ordering, the range [path + '/', path + '0') contains exactly the descendants.
    const filter = path ? 'WHERE path >= ? AND path < ?' : '';
    const args = path ? [`${path}/`, `${path}0`] : [];
    const { bytes, files, folders, total } = this.sql.exec<{
      bytes: number; files: number; folders: number; total: number;
    }>(
      `SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(size) AS files,
              COUNT(*) - COUNT(size) AS folders, COUNT(*) AS total
       FROM (SELECT size FROM private_entries ${filter} LIMIT ?)`,
      ...args, STAT_LIMIT + 1,
    ).one();
    return { bytes, files, folders, complete: total <= STAT_LIMIT };
  }

  private addParents(path: string, mountId: string) {
    for (let parent = parentRel(path); parent; parent = parentRel(parent)) {
      this.sql.exec(
        `INSERT OR IGNORE INTO private_entries (path, type, parent, name, explicit, mountId)
         VALUES (?, 'folder', ?, ?, 0, ?)`,
        parent, parentRel(parent), baseName(parent), mountId,
      );
    }
  }

  private pruneParents(path: string) {
    for (let parent = parentRel(path); parent; parent = parentRel(parent)) {
      const removed = this.sql.exec(
        `DELETE FROM private_entries WHERE path = ? AND type = 'folder' AND explicit = 0
         AND NOT EXISTS (SELECT 1 FROM private_entries WHERE parent = ?)`,
        parent, parent,
      );
      if (!removed.rowsWritten) break;
    }
  }

  private write<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.pendingWrite.then(operation);
    this.pendingWrite = next.catch(() => undefined);
    return next;
  }

  /** Serializes an administrative mutation with catalog uploads/deletes/moves. */
  runExclusive<T>(operation: () => Promise<T> | T): Promise<T> {
    return this.write(async () => operation());
  }

  async recover() {
    const pending = this.sql.exec<Pending>(
      'SELECT path, objectKey, writeId, previousKey, mountId FROM private_pending WHERE id = 1',
    ).toArray()[0];
    if (!pending) return false;
    let backend: StorageBackend;
    try {
      backend = await this.resolveBackend(pending.mountId);
    } catch (error) {
      if (error instanceof HttpError && error.code === 'MOUNT_UNAVAILABLE') {
        // The mount was deleted while a write was in flight. There is no
        // backend left to reconcile against, so drop the intent instead of
        // blocking every later catalog operation.
        console.warn('Dropping pending private write for missing mount', pending.mountId, pending.path);
        this.sql.exec('DELETE FROM private_pending');
        return false;
      }
      throw error;
    }
    const object = await backend.head(pending.objectKey);
    if (pending.writeId === null && !object) {
      this.finishDelete(pending.path, 'file');
      return true;
    }
    if (object && pending.writeId !== null && metadataValue(object, PRIVATE_UPLOAD_ID) === pending.writeId) {
      this.finishUpload(pending, object);
      return true;
    }
    this.sql.exec('DELETE FROM private_pending');
    return false;
  }

  makeFolder(path: string, mountId: string) {
    return this.write(async () => {
      await this.recover();
      // A file and a folder must not share the same logical path.
      if (this.sql.exec('SELECT 1 FROM private_entries WHERE path = ?', path).toArray().length
        || this.hasFileAncestor(path)) {
        return 'ALREADY_EXISTS';
      }
      this.storage.transactionSync(() => {
        this.addParents(path, mountId);
        this.sql.exec(
          `INSERT INTO private_entries (path, type, parent, name, explicit, mountId)
           VALUES (?, 'folder', ?, ?, 1, ?)`,
          path, parentRel(path), baseName(path), mountId,
        );
      });
      return 'OK';
    });
  }

  private prepare(pending: Pending) {
    this.sql.exec(
      'INSERT INTO private_pending (id, path, objectKey, writeId, previousKey, mountId) VALUES (1, ?, ?, ?, ?, ?)',
      pending.path, pending.objectKey, pending.writeId, pending.previousKey, pending.mountId,
    );
    return this.storage.sync();
  }

  private finishUpload(pending: Pending, object: ObjectMeta) {
    const file = toFileEntry(pending.path, object);
    this.storage.transactionSync(() => {
      this.addParents(pending.path, pending.mountId);
      if (pending.previousKey && pending.previousKey !== pending.objectKey) {
        this.sql.exec(
          'INSERT OR IGNORE INTO private_cleanup (mountId, objectKey) VALUES (?, ?)',
          pending.mountId, pending.previousKey,
        );
      }
      this.sql.exec(
        'DELETE FROM private_cleanup WHERE mountId = ? AND objectKey = ?',
        pending.mountId, pending.objectKey,
      );
      this.sql.exec(
        `INSERT INTO private_entries (path, type, parent, name, explicit, objectKey, version, size, modified, contentType, mountId)
         VALUES (?, 'file', ?, ?, 1, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (path, type) DO UPDATE SET objectKey = excluded.objectKey, version = excluded.version,
           size = excluded.size, modified = excluded.modified, contentType = excluded.contentType,
           mountId = excluded.mountId`,
        pending.path, parentRel(pending.path), file.name, pending.objectKey, object.revision, file.size, file.modified, file.contentType, pending.mountId,
      );
      this.sql.exec('DELETE FROM private_pending');
    });
  }

  async cleanup() {
    const rows = this.sql.exec<{ mountId: string; objectKey: string }>(
      'SELECT mountId, objectKey FROM private_cleanup LIMIT 100',
    ).toArray();
    if (!rows.length) return;
    await this.storage.sync();
    const byMount = new Map<string, string[]>();
    for (const { mountId, objectKey } of rows) {
      byMount.set(mountId, [...(byMount.get(mountId) ?? []), objectKey]);
    }
    try {
      for (const [mountId, keys] of byMount) {
        await (await this.resolveBackend(mountId)).delete(keys);
        for (const key of keys) {
          this.sql.exec('DELETE FROM private_cleanup WHERE mountId = ? AND objectKey = ?', mountId, key);
        }
      }
    } catch (error) {
      console.error('Unable to remove superseded private objects', error);
    }
  }

  complete(upload: PrivateUpload, uploadId: string, parts: UploadedPart[]) {
    return this.write(async () => {
      await this.recover();
      const existing = this.file(upload.path);
      if (existing && existing.mountId !== upload.mountId) return false;
      const owner = this.objectOwner(upload.mountId, upload.objectKey);
      if (owner !== null && owner !== upload.path) return false;
      const backend = await this.resolveBackend(upload.mountId);
      if ((existing?.version ?? null) !== upload.expectedVersion) {
        // A retry can arrive after the multipart upload and its catalog update succeeded.
        if (existing?.objectKey !== upload.objectKey) return false;
        const object = await backend.head(existing.objectKey);
        return metadataValue(object, PRIVATE_UPLOAD_ID) === upload.writeId;
      }
      const pending = { ...upload, previousKey: existing?.objectKey ?? null };
      await this.prepare(pending);
      try {
        const object = await backend.completeMultipart(pending.objectKey, uploadId, parts);
        this.finishUpload(pending, object);
      } catch (error) {
        if (!(await this.recover())) throw error;
      }
      await this.cleanup();
      return true;
    });
  }

  private finishDelete(path: string, type: 'file' | 'folder') {
    this.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM private_entries WHERE path = ? AND type = ?', path, type);
      this.pruneParents(path);
      this.sql.exec('DELETE FROM private_pending');
    });
  }

  delete(path: string, folder: boolean, mountId?: string) {
    return this.write(async () => {
      await this.recover();
      if (folder) {
        const row = this.sql.exec<{ mountId: string }>(
          "SELECT mountId FROM private_entries WHERE path = ? AND type = 'folder'", path,
        ).toArray()[0];
        if (!row) return 'FILE_NOT_FOUND';
        if (mountId && row.mountId !== mountId) return 'FILE_NOT_FOUND';
        if (this.sql.exec('SELECT 1 FROM private_entries WHERE parent = ? LIMIT 1', path).toArray().length) {
          return 'FOLDER_NOT_EMPTY';
        }
        this.finishDelete(path, 'folder');
        return 'OK';
      }
      const existing = this.file(path);
      if (!existing) return 'FILE_NOT_FOUND';
      if (mountId && existing.mountId !== mountId) return 'FILE_NOT_FOUND';
      await this.prepare({ path, objectKey: existing.objectKey, writeId: null, previousKey: null, mountId: existing.mountId });
      try {
        await (await this.resolveBackend(existing.mountId)).delete(existing.objectKey);
        this.finishDelete(path, 'file');
      } catch (error) {
        if (!(await this.recover())) throw error;
      }
      await this.cleanup();
      return 'OK';
    });
  }
}
