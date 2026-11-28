import { type BrowseOptions, compareEntries, type EntryPosition, fileNameMatcher, matchesFilter } from '../shared/browse';
import { quotaExceeded } from './accounts';
import { metadataValue, type ObjectMeta, type StorageBackend, type UploadedPart, WRITE_ID_METADATA } from './backends/types';
import { HttpError } from './http';
import { catalogMountPath, LEGACY_PRIVATE_MOUNT_ID, logicalCatalogPath, ROOT_MOUNT_NAME } from './mounts';
import { baseName, normalizeRel } from './paths';
import { type Entry, toFileEntry } from './r2';

export const PRIVATE_UPLOAD_ID = WRITE_ID_METADATA;

export type PrivateFile = { objectKey: string; version: string; mountId: string; size: number };
export type PrivateUpload = {
  ownerId: string;
  path: string;
  objectKey: string;
  writeId: string;
  expectedVersion: string | null;
  mountId: string;
  size?: number;
};
export type PrivateCursor = { name: string; type: Entry['type'] };
export type PrivateMove = { source: string; destination: string; version: string };

type CatalogEntry = PrivateCursor & { size: number; modified: string; contentType: string; version: string };
type Pending = {
  ownerId: string;
  path: string;
  objectKey: string;
  writeId: string | null;
  previousKey: string | null;
  mountId: string;
};

const PAGE_SIZE = 500;
const BROWSE_PAGE_SIZE = 120;
const SEARCH_PAGE_SIZE = 150;
const STAT_LIMIT = 20_000;

function catalogFile(row: CatalogEntry) {
  const { name, size, modified, contentType, version } = row;
  return { type: 'file' as const, name, size, modified, contentType, version };
}

function catalogEntry(row: CatalogEntry): Entry {
  return row.type === 'folder' ? { type: 'folder', name: row.name } : catalogFile(row);
}

function ensureColumn(sql: SqlStorage, table: string, column: string, definition: string): void {
  const columns = sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
  if (!columns.some((entry) => entry.name === column)) {
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/** One catalog per account. Logical paths are independent; object keys encode the tree owner. */
export class PrivateCatalog {
  private pendingWrite: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: DurableObjectStorage,
    private readonly resolveBackend: (mountId: string) => Promise<StorageBackend>,
    private readonly canWrite: (mountId: string, prefixRevision: number) => boolean,
    private readonly remainingQuota: (ownerId: string) => number,
  ) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_entries (
      ownerId TEXT NOT NULL, path TEXT NOT NULL, type TEXT NOT NULL, parent TEXT NOT NULL, name TEXT NOT NULL,
      explicit INTEGER NOT NULL, objectKey TEXT, version TEXT, size INTEGER, modified TEXT,
      contentType TEXT, mountId TEXT NOT NULL, PRIMARY KEY (ownerId, path, type)
    )`);
    // Upgrades from the pre-owner schema must add columns before the table is
    // rebuilt, and from the pre-mount schema before any index mentions mountId.
    ensureColumn(this.sql, 'private_entries', 'mountId', `TEXT NOT NULL DEFAULT '${LEGACY_PRIVATE_MOUNT_ID}'`);
    this.ensureOwnedSchema();
    const objectKeyIndex = this.sql.exec<{ name: string }>('PRAGMA index_info(private_object_keys)').toArray();
    if (objectKeyIndex.length && !objectKeyIndex.some(({ name }) => name === 'mountId')) {
      this.sql.exec('DROP INDEX private_object_keys');
    }
    this.sql.exec('DROP INDEX IF EXISTS private_children');
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_children ON private_entries (ownerId, parent, name, type)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_object_keys ON private_entries (mountId, objectKey) WHERE objectKey IS NOT NULL');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_pending (
      id INTEGER PRIMARY KEY CHECK (id = 1), ownerId TEXT NOT NULL DEFAULT 'owner', path TEXT NOT NULL,
      objectKey TEXT NOT NULL, writeId TEXT, previousKey TEXT, mountId TEXT NOT NULL
    )`);
    ensureColumn(this.sql, 'private_pending', 'mountId', `TEXT NOT NULL DEFAULT '${LEGACY_PRIVATE_MOUNT_ID}'`);
    ensureColumn(this.sql, 'private_pending', 'ownerId', "TEXT NOT NULL DEFAULT 'owner'");
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_cleanup (
      mountId TEXT NOT NULL, objectKey TEXT NOT NULL, PRIMARY KEY (mountId, objectKey)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_inactive_entries (
      mountId TEXT NOT NULL, rootPrefix TEXT NOT NULL, ownerId TEXT NOT NULL, path TEXT NOT NULL,
      type TEXT NOT NULL, parent TEXT NOT NULL, name TEXT NOT NULL, explicit INTEGER NOT NULL,
      objectKey TEXT, version TEXT, size INTEGER, modified TEXT, contentType TEXT,
      PRIMARY KEY (mountId, rootPrefix, ownerId, path, type)
    )`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS private_inactive_usage
      ON private_inactive_entries (ownerId, size) WHERE type = 'file'`);
  }

  private get sql() {
    return this.storage.sql;
  }

  private ensureOwnedSchema(): void {
    const columns = this.sql.exec<{ name: string }>('PRAGMA table_info(private_entries)').toArray();
    if (columns.some(({ name }) => name === 'ownerId')) return;
    this.storage.transactionSync(() => {
      this.sql.exec('ALTER TABLE private_entries RENAME TO private_entries_legacy');
      this.sql.exec(`CREATE TABLE private_entries (
        ownerId TEXT NOT NULL, path TEXT NOT NULL, type TEXT NOT NULL, parent TEXT NOT NULL, name TEXT NOT NULL,
        explicit INTEGER NOT NULL, objectKey TEXT, version TEXT, size INTEGER, modified TEXT,
        contentType TEXT, mountId TEXT NOT NULL, PRIMARY KEY (ownerId, path, type)
      )`);
      this.sql.exec(
        `INSERT INTO private_entries
           (ownerId, path, type, parent, name, explicit, objectKey, version, size, modified, contentType, mountId)
         SELECT 'owner', path, type, parent, name, explicit, objectKey, version, size, modified, contentType, mountId
         FROM private_entries_legacy`,
      );
      this.sql.exec('DROP TABLE private_entries_legacy');
    });
  }

  file(ownerId: string, path: string): PrivateFile | null {
    return (
      this.sql
        .exec<PrivateFile>(
          "SELECT objectKey, version, mountId, size FROM private_entries WHERE ownerId = ? AND path = ? AND type = 'file'",
          ownerId,
          path,
        )
        .toArray()[0] ?? null
    );
  }

  hasFolder(ownerId: string, path: string): boolean {
    return (
      this.sql.exec("SELECT 1 FROM private_entries WHERE ownerId = ? AND path = ? AND type = 'folder'", ownerId, path).toArray().length > 0
    );
  }

  hasFileAncestor(ownerId: string, path: string): boolean {
    for (let parent = catalogParent(path); parent; parent = catalogParent(parent)) {
      if (this.sql.exec("SELECT 1 FROM private_entries WHERE ownerId = ? AND path = ? AND type = 'file'", ownerId, parent).toArray().length)
        return true;
    }
    return false;
  }

  objectOwner(ownerId: string, mountId: string, key: string): string | null {
    return (
      this.sql
        .exec<{ path: string }>(
          'SELECT path FROM private_entries WHERE ownerId = ? AND mountId = ? AND objectKey = ?',
          ownerId,
          mountId,
          key,
        )
        .toArray()[0]?.path ?? null
    );
  }

  moveFiles(
    ownerId: string,
    moves: PrivateMove[],
    moved: (move: PrivateMove, file: PrivateFile) => void,
    mountId: string,
    prefixRevision: number,
  ) {
    return this.write(async () => {
      if (!this.canWrite(mountId, prefixRevision)) return 'DESTINATION_CHANGED';
      await this.recover();
      return this.storage.transactionSync(() => {
        const files: PrivateFile[] = [];
        for (const { source, destination, version } of moves) {
          const file = this.file(ownerId, source);
          if (!file || file.version !== version) return 'SOURCE_CHANGED';
          if (file.mountId !== mountId) return 'SOURCE_CHANGED';
          const parent = catalogParent(destination);
          if (this.hasFileAncestor(ownerId, destination)) return 'ALREADY_EXISTS';
          if (
            parent &&
            !this.sql.exec("SELECT 1 FROM private_entries WHERE ownerId = ? AND path = ? AND type = 'folder'", ownerId, parent).toArray()
              .length
          ) {
            return 'FOLDER_NOT_FOUND';
          }
          if (
            source !== destination &&
            this.sql.exec('SELECT 1 FROM private_entries WHERE ownerId = ? AND path = ?', ownerId, destination).toArray().length
          ) {
            return 'ALREADY_EXISTS';
          }
          files.push(file);
        }
        moves.forEach((move, index) => {
          const { source, destination } = move;
          if (source === destination) return;
          this.sql.exec(
            "UPDATE private_entries SET path = ?, parent = ?, name = ? WHERE ownerId = ? AND path = ? AND type = 'file'",
            destination,
            catalogParent(destination),
            baseName(destination),
            ownerId,
            source,
          );
          moved(move, files[index]);
        });
        for (const { source, destination } of moves) {
          if (catalogParent(source) !== catalogParent(destination)) this.pruneParents(ownerId, source);
        }
        return 'OK';
      });
    });
  }

  list(ownerId: string, path: string, after: PrivateCursor | null) {
    const rows = this.sql
      .exec<CatalogEntry>(
        `SELECT type, name, size, modified, contentType, version FROM private_entries
       WHERE ownerId = ? AND parent = ? AND (name, type) > (?, ?) ORDER BY name, type LIMIT ?`,
        ownerId,
        path,
        after?.name ?? '',
        after?.type ?? '',
        PAGE_SIZE + 1,
      )
      .toArray();
    const entries = rows.slice(0, PAGE_SIZE).map(catalogEntry);
    const last = entries.at(-1);
    const cursor = rows.length > PAGE_SIZE && last ? { name: last.name, type: last.type } : null;
    return { entries, cursor };
  }

  browse(
    ownerId: string,
    mountId: string | null,
    path: string,
    options: BrowseOptions,
    after: EntryPosition | null,
    namedMounts: string[],
    reserved: string[],
  ) {
    const hidden = new Set(reserved);
    const compare = (a: EntryPosition, b: EntryPosition) => compareEntries(a, b, options);
    const matching: Entry[] = [];
    const retainPage = () => {
      matching.sort(compare);
      matching.length = Math.min(matching.length, BROWSE_PAGE_SIZE + 1);
    };
    const add = (entry: Entry) => {
      if (!matchesFilter(entry, options.filter) || (after && compare(entry, after) <= 0)) return;
      matching.push(entry);
      // Natural collation runs in JS. Keep only the next page in memory while traversing the index.
      if (matching.length === 2 * BROWSE_PAGE_SIZE) retainPage();
    };
    for (const name of namedMounts) add({ type: 'folder', name });
    const rows = this.sql.exec<CatalogEntry>(
      `SELECT type, name, size, modified, contentType, version FROM private_entries
       WHERE ownerId = ? AND parent = ? AND mountId = ?`,
      ownerId,
      path,
      mountId,
    );
    for (const row of rows) {
      if (!hidden.has(row.name)) add(catalogEntry(row));
    }
    retainPage();
    const entries = matching.slice(0, BROWSE_PAGE_SIZE);
    const last = entries.at(-1);
    const cursor: EntryPosition | null =
      matching.length > BROWSE_PAGE_SIZE && last
        ? { type: last.type, name: last.name, ...(last.type === 'file' ? { size: last.size, modified: last.modified } : {}) }
        : null;
    return { entries, cursor };
  }

  search(ownerId: string, path: string, query: string, after: string, visible: (mountId: string, path: string) => boolean) {
    const matches = fileNameMatcher(query);
    const args = path ? [`${path}/`, `${path}0`] : [];
    const rows = this.sql.exec<CatalogEntry & { path: string; mountId: string }>(
      `SELECT type, name, size, modified, contentType, version, path, mountId FROM private_entries
       WHERE ownerId = ? AND type = 'file' AND path > ? ${path ? 'AND path >= ? AND path < ?' : ''}
       ORDER BY path`,
      ownerId,
      after,
      ...args,
    );
    const files = [];
    let cursor: string | null = null;
    let lastPath = '';
    for (const row of rows) {
      const logicalPath = logicalCatalogPath(row.path);
      if (!visible(row.mountId, logicalPath) || !matches(row.name)) continue;
      if (files.length === SEARCH_PAGE_SIZE) {
        cursor = lastPath;
        break;
      }
      files.push({ ...catalogFile(row), path: logicalPath });
      lastPath = row.path;
    }
    return { files, cursor };
  }

  stats(ownerId: string, path: string) {
    // In binary ordering, the range [path + '/', path + '0') contains exactly the descendants.
    const filter = path ? 'AND path >= ? AND path < ?' : '';
    const args = path ? [`${path}/`, `${path}0`] : [];
    const { bytes, files, folders, total } = this.sql
      .exec<{
        bytes: number;
        files: number;
        folders: number;
        total: number;
      }>(
        `SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(size) AS files,
              COUNT(*) - COUNT(size) AS folders, COUNT(*) AS total
       FROM (SELECT size FROM private_entries WHERE ownerId = ? ${filter} LIMIT ?)`,
        ownerId,
        ...args,
        STAT_LIMIT + 1,
      )
      .one();
    return { bytes, files, folders, complete: total <= STAT_LIMIT };
  }

  private addParents(ownerId: string, path: string, mountId: string) {
    for (let parent = catalogParent(path); parent; parent = catalogParent(parent)) {
      this.sql.exec(
        `INSERT OR IGNORE INTO private_entries (ownerId, path, type, parent, name, explicit, mountId)
         VALUES (?, ?, 'folder', ?, ?, 0, ?)`,
        ownerId,
        parent,
        catalogParent(parent),
        parent === ROOT_MOUNT_NAME ? parent : baseName(parent),
        mountId,
      );
    }
  }

  private pruneParents(ownerId: string, path: string) {
    for (let parent = catalogParent(path); parent; parent = catalogParent(parent)) {
      const removed = this.sql.exec(
        `DELETE FROM private_entries WHERE ownerId = ? AND path = ? AND type = 'folder' AND explicit = 0
         AND NOT EXISTS (SELECT 1 FROM private_entries WHERE ownerId = ? AND parent = ?)`,
        ownerId,
        parent,
        ownerId,
        parent,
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

  async recover(mountId?: string) {
    const pending = this.sql
      .exec<Pending>('SELECT ownerId, path, objectKey, writeId, previousKey, mountId FROM private_pending WHERE id = 1')
      .toArray()[0];
    if (!pending || (mountId !== undefined && pending.mountId !== mountId)) return false;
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
      this.finishDelete(pending.ownerId, pending.path, 'file');
      return true;
    }
    if (object && pending.writeId !== null && metadataValue(object, PRIVATE_UPLOAD_ID) === pending.writeId) {
      this.finishUpload(pending, object);
      return true;
    }
    this.sql.exec('DELETE FROM private_pending');
    return false;
  }

  // Called inside the mount update transaction. Park paths relative to the mount
  // so a prefix can be restored after the mount has also been renamed.
  switchPrefix(mountId: string, mountName: string, previous: string, next: string): void {
    this.sql.exec(
      `INSERT INTO private_inactive_entries
       (mountId, rootPrefix, ownerId, path, type, parent, name, explicit, objectKey, version, size, modified, contentType)
       SELECT mountId, ?, ownerId, substr(path, length(?) + 2), type, substr(parent, length(?) + 2), name, explicit,
              objectKey, version, size, modified, contentType
       FROM private_entries WHERE mountId = ?`,
      previous,
      mountName,
      mountName,
      mountId,
    );
    this.sql.exec('DELETE FROM private_entries WHERE mountId = ?', mountId);
    this.sql.exec('DELETE FROM private_cleanup WHERE mountId = ?', mountId);
    this.sql.exec(
      `INSERT INTO private_entries
       (mountId, ownerId, path, type, parent, name, explicit, objectKey, version, size, modified, contentType)
       SELECT mountId, ownerId, CASE WHEN path = '' THEN ? ELSE ? || path END, type,
              CASE WHEN path = '' THEN '' WHEN parent = '' THEN ? ELSE ? || parent END,
              CASE WHEN path = '' THEN ? ELSE name END, explicit, objectKey, version, size, modified, contentType
       FROM private_inactive_entries WHERE mountId = ? AND rootPrefix = ?`,
      mountName,
      `${mountName}/`,
      mountName,
      `${mountName}/`,
      mountName,
      mountId,
      next,
    );
    this.sql.exec('DELETE FROM private_inactive_entries WHERE mountId = ? AND rootPrefix = ?', mountId, next);
  }

  makeFolder(ownerId: string, path: string, mountId: string, prefixRevision: number) {
    return this.write(async () => {
      if (!this.canWrite(mountId, prefixRevision)) return 'DESTINATION_CHANGED';
      await this.recover();
      // A file and a folder must not share the same logical path.
      if (
        this.sql.exec('SELECT 1 FROM private_entries WHERE ownerId = ? AND path = ?', ownerId, path).toArray().length ||
        this.hasFileAncestor(ownerId, path)
      ) {
        return 'ALREADY_EXISTS';
      }
      this.storage.transactionSync(() => {
        this.addParents(ownerId, path, mountId);
        this.sql.exec(
          `INSERT INTO private_entries (ownerId, path, type, parent, name, explicit, mountId)
           VALUES (?, ?, 'folder', ?, ?, 1, ?)`,
          ownerId,
          path,
          catalogParent(path),
          baseName(path),
          mountId,
        );
      });
      return 'OK';
    });
  }

  // The caller holds the catalog write lock while listing these objects and indexing them.
  importObjects(
    ownerId: string,
    mountId: string,
    mountName: string,
    prefix: string,
    objects: ObjectMeta[],
    reserved?: ReadonlySet<string>,
  ) {
    return this.storage.transactionSync(() => {
      const counts = { imported: 0, existing: 0, skipped: 0 };
      let remaining = this.remainingQuota(ownerId);
      for (const object of objects) {
        const path = importPath(mountName, prefix, object.key, reserved);
        if (!path) {
          counts.skipped++;
          continue;
        }
        if (this.objectOwner(ownerId, mountId, object.key) !== null) {
          counts.existing++;
          continue;
        }
        const occupied = this.sql
          .exec('SELECT 1 FROM private_entries WHERE ownerId = ? AND path = ? LIMIT 1', ownerId, path)
          .toArray().length;
        const pendingCleanup = this.sql
          .exec('SELECT 1 FROM private_cleanup WHERE mountId = ? AND objectKey = ?', mountId, object.key)
          .toArray().length;
        if (occupied || pendingCleanup || this.hasFileAncestor(ownerId, path)) {
          counts.skipped++;
          continue;
        }
        if (object.size > remaining) throw quotaExceeded();
        this.indexFile(ownerId, path, mountId, object);
        remaining -= object.size;
        counts.imported++;
      }
      return counts;
    });
  }

  private prepare(pending: Pending) {
    this.sql.exec(
      `INSERT INTO private_pending (id, ownerId, path, objectKey, writeId, previousKey, mountId)
       VALUES (1, ?, ?, ?, ?, ?, ?)`,
      pending.ownerId,
      pending.path,
      pending.objectKey,
      pending.writeId,
      pending.previousKey,
      pending.mountId,
    );
    return this.storage.sync();
  }

  private indexFile(ownerId: string, path: string, mountId: string, object: ObjectMeta) {
    const file = toFileEntry(path, object);
    this.addParents(ownerId, path, mountId);
    this.sql.exec(
      `INSERT INTO private_entries
         (ownerId, path, type, parent, name, explicit, objectKey, version, size, modified, contentType, mountId)
       VALUES (?, ?, 'file', ?, ?, 1, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (ownerId, path, type) DO UPDATE SET objectKey = excluded.objectKey, version = excluded.version,
         size = excluded.size, modified = excluded.modified, contentType = excluded.contentType,
         mountId = excluded.mountId`,
      ownerId,
      path,
      catalogParent(path),
      file.name,
      object.key,
      object.revision,
      file.size,
      file.modified,
      file.contentType,
      mountId,
    );
  }

  private finishUpload(pending: Pending, object: ObjectMeta) {
    this.storage.transactionSync(() => {
      if (pending.previousKey && pending.previousKey !== pending.objectKey) {
        this.sql.exec('INSERT OR IGNORE INTO private_cleanup (mountId, objectKey) VALUES (?, ?)', pending.mountId, pending.previousKey);
      }
      this.sql.exec('DELETE FROM private_cleanup WHERE mountId = ? AND objectKey = ?', pending.mountId, pending.objectKey);
      this.indexFile(pending.ownerId, pending.path, pending.mountId, object);
      this.sql.exec('DELETE FROM private_pending');
    });
  }

  async cleanup() {
    const rows = this.sql
      .exec<{ mountId: string; objectKey: string }>('SELECT mountId, objectKey FROM private_cleanup LIMIT 100')
      .toArray();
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

  complete(
    upload: PrivateUpload,
    uploadId: string,
    parts: UploadedPart[],
    prefixRevision: number,
  ): Promise<'OK' | 'DESTINATION_CHANGED' | 'QUOTA_EXCEEDED' | 'BAD_UPLOAD_TOKEN'> {
    return this.write(async () => {
      if (!this.canWrite(upload.mountId, prefixRevision)) return 'DESTINATION_CHANGED';
      await this.recover();
      const existing = this.file(upload.ownerId, upload.path);
      if (existing && existing.mountId !== upload.mountId) return 'DESTINATION_CHANGED';
      const owner = this.objectOwner(upload.ownerId, upload.mountId, upload.objectKey);
      if (owner !== null && owner !== upload.path) return 'DESTINATION_CHANGED';
      const backend = await this.resolveBackend(upload.mountId);
      if ((existing?.version ?? null) !== upload.expectedVersion) {
        // A retry can arrive after the multipart upload and its catalog update succeeded.
        if (existing?.objectKey !== upload.objectKey) return 'DESTINATION_CHANGED';
        const object = await backend.head(existing.objectKey);
        return metadataValue(object, PRIVATE_UPLOAD_ID) === upload.writeId ? 'OK' : 'DESTINATION_CHANGED';
      }
      if (this.hasFolder(upload.ownerId, upload.path) || this.hasFileAncestor(upload.ownerId, upload.path)) {
        return 'DESTINATION_CHANGED';
      }
      const remaining = this.remainingQuota(upload.ownerId);
      if (remaining !== Infinity) {
        // Uploads started before size was signed must restart if a quota applies.
        if (upload.size === undefined) return 'BAD_UPLOAD_TOKEN';
        if (upload.size - (existing?.size ?? 0) > remaining) return 'QUOTA_EXCEEDED';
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
      return 'OK';
    });
  }

  private finishDelete(ownerId: string, path: string, type: 'file' | 'folder') {
    this.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM private_entries WHERE ownerId = ? AND path = ? AND type = ?', ownerId, path, type);
      this.pruneParents(ownerId, path);
      this.sql.exec('DELETE FROM private_pending');
    });
  }

  delete(ownerId: string, path: string, folder: boolean, mountId: string, prefixRevision: number) {
    return this.write(async () => {
      if (!this.canWrite(mountId, prefixRevision)) return 'DESTINATION_CHANGED';
      await this.recover();
      if (folder) {
        const row = this.sql
          .exec<{ mountId: string }>(
            "SELECT mountId FROM private_entries WHERE ownerId = ? AND path = ? AND type = 'folder'",
            ownerId,
            path,
          )
          .toArray()[0];
        if (!row) return 'FILE_NOT_FOUND';
        if (row.mountId !== mountId) return 'FILE_NOT_FOUND';
        if (this.sql.exec('SELECT 1 FROM private_entries WHERE ownerId = ? AND parent = ? LIMIT 1', ownerId, path).toArray().length) {
          return 'FOLDER_NOT_EMPTY';
        }
        this.finishDelete(ownerId, path, 'folder');
        return 'OK';
      }
      const existing = this.file(ownerId, path);
      if (!existing) return 'FILE_NOT_FOUND';
      if (existing.mountId !== mountId) return 'FILE_NOT_FOUND';
      await this.prepare({
        ownerId,
        path,
        objectKey: existing.objectKey,
        writeId: null,
        previousKey: null,
        mountId: existing.mountId,
      });
      try {
        await (await this.resolveBackend(existing.mountId)).delete(existing.objectKey);
        this.finishDelete(ownerId, path, 'file');
      } catch (error) {
        if (!(await this.recover())) throw error;
      }
      await this.cleanup();
      return 'OK';
    });
  }
}

function importPath(mountName: string, prefix: string, key: string, reserved?: ReadonlySet<string>): string | null {
  if (!key.startsWith(prefix)) return null;
  const rel = key.slice(prefix.length);
  if (!rel || rel === '.versions' || rel.startsWith('.versions/')) return null;
  if (reserved?.has(rel.split('/', 1)[0])) return null;
  try {
    return normalizeRel(rel) === rel ? catalogMountPath(mountName, rel) : null;
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    return null;
  }
}

function catalogParent(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')));
}
