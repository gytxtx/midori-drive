import { TRASH_RETENTION_DAYS } from '../shared/api';
import { type BrowseOptions, compareEntries, type EntryPosition, fileNameMatcher, matchesFilter } from '../shared/browse';
import { quotaExceeded } from './accounts';
import { metadataValue, type ObjectMeta, type StorageBackend, type UploadedPart, WRITE_ID_METADATA } from './backends/types';
import { HttpError } from './http';
import { catalogMountPath, LEGACY_PRIVATE_MOUNT_ID, logicalCatalogPath, ROOT_MOUNT_NAME } from './mounts';
import { baseName, normalizeRel } from './paths';
import { type Entry, toFileEntry } from './r2';
import { ensureColumn } from './sql';

export const PRIVATE_UPLOAD_ID = WRITE_ID_METADATA;

export type PrivateFile = { objectKey: string; version: string; mountId: string; size: number };
export type TrashedFile = PrivateFile & { id: string; path: string; rootPrefix: string; deletedAt: number; expiresAt: number };
export type PrivateUpload = {
  ownerId: string;
  path: string;
  objectKey: string;
  writeId: string;
  expectedVersion: string | null;
  mountId: string;
  directoryRevision?: number;
  size?: number;
};
export type PrivateCursor = { name: string; type: Entry['type'] };
export type PrivateDirectoryMove = { source: string; destination: string; availableSuffixBytes: number };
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
const DIRECTORY_MOVE_LIMIT = 2_000;
const CLEANUP_BATCH = 100;
const CLEANUP_RETRY_MS = 60 * 60_000;
const TRASH_PAGE_SIZE = 50;
const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 86_400_000;
const TRASH_CLEANUP_BUDGET_MS = 10_000;

function catalogFile(row: CatalogEntry) {
  const { name, size, modified, contentType, version } = row;
  return { type: 'file' as const, name, size, modified, contentType, version };
}

function catalogEntry(row: CatalogEntry): Entry {
  return row.type === 'folder' ? { type: 'folder', name: row.name } : catalogFile(row);
}

/** One catalog per account. Logical paths are independent; object keys encode the tree owner. */
export class PrivateCatalog {
  private pendingWrite: Promise<unknown> = Promise.resolve();
  private interruptedOwner: string | undefined;
  private readRecovery: Promise<void> | undefined;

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
    ensureColumn(this.sql, 'private_entries', 'directoryId', 'TEXT');
    this.sql.exec(
      'CREATE UNIQUE INDEX IF NOT EXISTS private_directory_id ON private_entries (ownerId, mountId, directoryId) WHERE directoryId IS NOT NULL',
    );
    const objectKeyIndex = this.sql.exec<{ name: string }>('PRAGMA index_info(private_object_keys)').toArray();
    if (objectKeyIndex.length && !objectKeyIndex.some(({ name }) => name === 'mountId')) {
      this.sql.exec('DROP INDEX private_object_keys');
    }
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_children ON private_entries (ownerId, parent, name, type)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_object_keys ON private_entries (mountId, objectKey) WHERE objectKey IS NOT NULL');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_pending (
      id INTEGER PRIMARY KEY CHECK (id = 1), ownerId TEXT NOT NULL DEFAULT 'owner', path TEXT NOT NULL,
      objectKey TEXT NOT NULL, writeId TEXT, previousKey TEXT, mountId TEXT NOT NULL
    )`);
    ensureColumn(this.sql, 'private_pending', 'mountId', `TEXT NOT NULL DEFAULT '${LEGACY_PRIVATE_MOUNT_ID}'`);
    ensureColumn(this.sql, 'private_pending', 'ownerId', "TEXT NOT NULL DEFAULT 'owner'");
    this.interruptedOwner = this.sql.exec<{ ownerId: string }>('SELECT ownerId FROM private_pending WHERE id = 1').toArray()[0]?.ownerId;
    this.ensureCleanupSchema();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_inactive_entries (
      mountId TEXT NOT NULL, rootPrefix TEXT NOT NULL, ownerId TEXT NOT NULL, path TEXT NOT NULL,
      type TEXT NOT NULL, parent TEXT NOT NULL, name TEXT NOT NULL, explicit INTEGER NOT NULL,
      objectKey TEXT, version TEXT, size INTEGER, modified TEXT, contentType TEXT,
      PRIMARY KEY (mountId, rootPrefix, ownerId, path, type)
    )`);
    ensureColumn(this.sql, 'private_inactive_entries', 'directoryId', 'TEXT');
    this.sql.exec(`CREATE INDEX IF NOT EXISTS private_inactive_usage
      ON private_inactive_entries (ownerId, size) WHERE type = 'file'`);
    this.sql.exec(`CREATE INDEX IF NOT EXISTS private_inactive_objects
      ON private_inactive_entries (mountId, objectKey) WHERE objectKey IS NOT NULL`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_directory_moves (
      revision INTEGER PRIMARY KEY AUTOINCREMENT, mountId TEXT NOT NULL, ownerId TEXT NOT NULL, path TEXT NOT NULL,
      UNIQUE (mountId, ownerId, path)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS private_trash (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, ownerId TEXT NOT NULL, mountId TEXT NOT NULL,
      rootPrefix TEXT NOT NULL, path TEXT NOT NULL, objectKey TEXT NOT NULL, version TEXT NOT NULL, size INTEGER NOT NULL,
      deletedAt INTEGER NOT NULL, expiresAt INTEGER NOT NULL, purgeAt INTEGER, UNIQUE (mountId, objectKey)
    )`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_trash_owner ON private_trash (ownerId, seq)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_trash_due ON private_trash (COALESCE(purgeAt, expiresAt), seq)');
  }

  private get sql() {
    return this.storage.sql;
  }

  private ensureCleanupSchema(): void {
    const schema = `CREATE TABLE IF NOT EXISTS private_cleanup (
      mountId TEXT NOT NULL, objectKey TEXT NOT NULL, retryAt INTEGER NOT NULL DEFAULT 0,
      rootPrefix TEXT NOT NULL DEFAULT '', PRIMARY KEY (mountId, objectKey)
    )`;
    this.sql.exec(schema);
    const columns = this.sql.exec<{ name: string }>('PRAGMA table_info(private_cleanup)').toArray();
    if (!columns.some(({ name }) => name === 'mountId')) {
      this.storage.transactionSync(() => {
        this.sql.exec('ALTER TABLE private_cleanup RENAME TO private_cleanup_legacy');
        this.sql.exec(schema);
        this.sql.exec(
          'INSERT INTO private_cleanup (mountId, objectKey) SELECT ?, objectKey FROM private_cleanup_legacy',
          LEGACY_PRIVATE_MOUNT_ID,
        );
        this.sql.exec('DROP TABLE private_cleanup_legacy');
      });
    } else if (!columns.some(({ name }) => name === 'retryAt')) {
      this.sql.exec('ALTER TABLE private_cleanup ADD COLUMN retryAt INTEGER NOT NULL DEFAULT 0');
    }
    // An empty rootPrefix is an object queued by the mount's active prefix.
    // switchPrefix() parks rows under the prefix that queued them so a prefix
    // can be restored later; the column upgrades old instances in place.
    ensureColumn(this.sql, 'private_cleanup', 'rootPrefix', "TEXT NOT NULL DEFAULT ''");
    this.sql.exec('CREATE INDEX IF NOT EXISTS private_cleanup_retry ON private_cleanup (retryAt)');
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

  hasFolder(ownerId: string, path: string, mountId?: string): boolean {
    return (
      this.sql
        .exec(
          "SELECT 1 FROM private_entries WHERE ownerId = ? AND path = ? AND type = 'folder' AND (? IS NULL OR mountId = ?)",
          ownerId,
          path,
          mountId ?? null,
          mountId ?? null,
        )
        .toArray().length > 0
    );
  }

  bindShareDirectory(ownerId: string, mountId: string, path: string): string | null {
    // A shared implicit directory remains addressable when its last child is moved out.
    return (
      this.sql
        .exec<{ directoryId: string }>(
          `UPDATE private_entries SET directoryId = COALESCE(directoryId, ?), explicit = 1
       WHERE ownerId = ? AND mountId = ? AND path = ? AND type = 'folder' RETURNING directoryId`,
          crypto.randomUUID(),
          ownerId,
          mountId,
          path,
        )
        .toArray()[0]?.directoryId ?? null
    );
  }

  isFileOnly(ownerId: string, path: string): boolean {
    return this.file(ownerId, path) !== null && !this.hasFolder(ownerId, path);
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

  trashReservesKey(mountId: string, key: string): boolean {
    return this.sql.exec('SELECT 1 FROM private_trash WHERE mountId = ? AND objectKey = ?', mountId, key).toArray().length > 0;
  }

  listTrash(ownerId: string, before: number | null, now = Date.now()) {
    const rows = this.sql
      .exec<TrashedFile & { seq: number }>(
        `SELECT * FROM private_trash WHERE ownerId = ? AND seq < ? AND purgeAt IS NULL AND expiresAt > ?
       ORDER BY seq DESC LIMIT ?`,
        ownerId,
        before ?? Number.MAX_SAFE_INTEGER,
        now,
        TRASH_PAGE_SIZE + 1,
      )
      .toArray();
    const usage = this.sql
      .exec<{ bytes: number; purging: number }>(
        `SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(CASE WHEN purgeAt IS NOT NULL OR expiresAt <= ? THEN 1 END) AS purging
       FROM private_trash WHERE ownerId = ?`,
        now,
        ownerId,
      )
      .one();
    return {
      ...usage,
      items: rows.slice(0, TRASH_PAGE_SIZE),
      cursor: rows.length > TRASH_PAGE_SIZE ? rows[TRASH_PAGE_SIZE - 1].seq : null,
    };
  }

  restoreTrash(ownerId: string, id: string, destinationFor: (item: TrashedFile) => string) {
    return this.write(async () => {
      await this.recover();
      const item = this.sql
        .exec<TrashedFile>(
          'SELECT * FROM private_trash WHERE id = ? AND ownerId = ? AND purgeAt IS NULL AND expiresAt > ?',
          id,
          ownerId,
          Date.now(),
        )
        .toArray()[0];
      if (!item) throw new HttpError(404, 'TRASH_NOT_FOUND');
      const destination = destinationFor(item);
      if (
        this.file(ownerId, destination) ||
        this.hasFolder(ownerId, destination) ||
        this.hasFileAncestor(ownerId, destination) ||
        this.objectOwner(ownerId, item.mountId, item.objectKey) !== null
      ) {
        throw new HttpError(409, 'ALREADY_EXISTS');
      }
      const backend = await this.resolveBackend(item.mountId);
      const object = await storageCall(() => backend.head(item.objectKey));
      if (!object || object.revision !== item.version || object.size !== item.size) throw new HttpError(409, 'TRASH_OBJECT_CHANGED');
      this.storage.transactionSync(() => {
        this.indexFile(ownerId, destination, item.mountId, object);
        this.sql.exec('DELETE FROM private_trash WHERE id = ?', id);
      });
      return logicalCatalogPath(destination);
    });
  }

  clearTrash(ownerId: string) {
    return this.runExclusive(async () => {
      const now = Date.now();
      this.sql.exec('UPDATE private_trash SET purgeAt = ? WHERE ownerId = ? AND purgeAt IS NULL', now, ownerId);
      await this.purgeTrash(now, ownerId);
      return this.sql.exec<{ pending: number }>('SELECT COUNT(*) AS pending FROM private_trash WHERE ownerId = ?', ownerId).one().pending;
    });
  }

  uploadDirectoryRevision(ownerId: string, mountId: string, path: string): number {
    const ancestors = [];
    for (let rel = pathInsideMount(path); rel; rel = catalogParent(rel)) ancestors.push(rel);
    return this.sql
      .exec<{ revision: number }>(
        `SELECT COALESCE(MAX(revision), 0) AS revision FROM private_directory_moves
         WHERE mountId = ? AND ownerId = ? AND path IN (SELECT value FROM json_each(?))`,
        mountId,
        ownerId,
        JSON.stringify(ancestors),
      )
      .one().revision;
  }

  moveDirectory(
    ownerId: string,
    { source, destination, availableSuffixBytes }: PrivateDirectoryMove,
    mountId: string,
    prefixRevision: number,
    moveReferences: () => boolean,
  ) {
    return this.write(async () => {
      if (!this.canWrite(mountId, prefixRevision)) return 'DESTINATION_CHANGED';
      await this.recover();
      return this.storage.transactionSync(() => {
        const folderExists = (path: string) =>
          this.sql
            .exec(
              "SELECT 1 FROM private_entries WHERE ownerId = ? AND mountId = ? AND path = ? AND type = 'folder'",
              ownerId,
              mountId,
              path,
            )
            .toArray().length > 0;
        if (!folderExists(source)) return 'SOURCE_CHANGED';
        if (source === destination) return 'OK';
        if (destination.startsWith(`${source}/`)) return 'DIRECTORY_MOVE_INTO_SELF';
        if (this.hasFileAncestor(ownerId, destination)) return 'ALREADY_EXISTS';
        const parent = catalogParent(destination);
        // An unused mount may not have a catalog row for its virtual root.
        if (pathInsideMount(parent) && !folderExists(parent)) return 'FOLDER_NOT_FOUND';
        if (
          this.sql
            .exec(
              `SELECT 1 FROM private_entries WHERE ownerId = ? AND (path = ? OR (path >= ? AND path < ?)) LIMIT 1`,
              ownerId,
              destination,
              `${destination}/`,
              `${destination}0`,
            )
            .toArray().length
        )
          return 'ALREADY_EXISTS';

        // Binary path range for descendants, excluding the directory itself.
        const start = `${source}/`;
        const end = `${source}0`;
        const { count, longestSuffix } = this.sql
          .exec<{ count: number; longestSuffix: number }>(
            `SELECT COUNT(*) AS count, COALESCE(MAX(length(CAST(substr(path, length(?) + 1) AS BLOB))
                  + CASE WHEN type = 'folder' THEN 1 ELSE 0 END), 0) AS longestSuffix
           FROM (SELECT path, type FROM private_entries WHERE ownerId = ? AND mountId = ? AND path >= ? AND path < ? LIMIT ?)`,
            source,
            ownerId,
            mountId,
            start,
            end,
            DIRECTORY_MOVE_LIMIT,
          )
          .one();
        if (count >= DIRECTORY_MOVE_LIMIT) return 'DIRECTORY_MOVE_TOO_LARGE';
        if (longestSuffix > availableSuffixBytes) return 'BAD_PATH';

        if (!moveReferences()) return 'DESTINATION_CHANGED';
        this.sql.exec(
          `UPDATE private_entries SET path = ? || substr(path, length(?) + 1),
               parent = ? || substr(parent, length(?) + 1)
           WHERE ownerId = ? AND mountId = ? AND path >= ? AND path < ?`,
          destination,
          source,
          destination,
          source,
          ownerId,
          mountId,
          start,
          end,
        );
        this.sql.exec(
          "UPDATE private_entries SET path = ?, parent = ?, name = ? WHERE ownerId = ? AND mountId = ? AND path = ? AND type = 'folder'",
          destination,
          parent,
          baseName(destination),
          ownerId,
          mountId,
          source,
        );
        // Invalidate upload targets under both names, including targets whose parent has yet to be created.
        this.sql.exec(
          'INSERT OR REPLACE INTO private_directory_moves (mountId, ownerId, path) VALUES (?, ?, ?), (?, ?, ?)',
          mountId,
          ownerId,
          pathInsideMount(source),
          mountId,
          ownerId,
          pathInsideMount(destination),
        );
        if (catalogParent(source) !== parent) this.pruneParents(ownerId, source);
        return 'OK';
      });
    });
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

  list(ownerId: string, path: string, after: PrivateCursor | null, mountId?: string) {
    const rows = this.sql
      .exec<CatalogEntry>(
        `SELECT type, name, size, modified, contentType, version FROM private_entries
       WHERE ownerId = ? AND parent = ? AND (? IS NULL OR mountId = ?) AND (name, type) > (?, ?) ORDER BY name, type LIMIT ?`,
        ownerId,
        path,
        mountId ?? null,
        mountId ?? null,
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

  /** Only reads of the affected catalog wait for an interrupted write to be reconciled. */
  recoverBeforeRead(ownerId: string): Promise<void> | undefined {
    if (ownerId !== this.interruptedOwner) return;
    this.readRecovery ??= this.runExclusive(async () => {
      if (ownerId === this.interruptedOwner) await this.recover();
    }).finally(() => {
      this.readRecovery = undefined;
    });
    return this.readRecovery;
  }

  async recover(mountId?: string) {
    const pending = this.sql
      .exec<Pending>('SELECT ownerId, path, objectKey, writeId, previousKey, mountId FROM private_pending WHERE id = 1')
      .toArray()[0];
    if (!pending) {
      this.interruptedOwner = undefined;
      return false;
    }
    if (mountId !== undefined && pending.mountId !== mountId) return false;
    try {
      const recovered = await this.recoverPending(pending);
      this.interruptedOwner = undefined;
      return recovered;
    } catch (error) {
      this.interruptedOwner = pending.ownerId;
      throw error;
    }
  }

  private async recoverPending(pending: Pending): Promise<boolean> {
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
    const object = await storageCall(() => backend.head(pending.objectKey));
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
  // so a prefix can be restored after the mount has also been renamed. Cleanup
  // rows follow the same rule: they are parked under the prefix that queued
  // them, and cleanup() still deletes parked objects so a switch never leaks.
  switchPrefix(mountId: string, mountName: string, previous: string, next: string): void {
    this.sql.exec(
      `INSERT INTO private_inactive_entries
       (mountId, rootPrefix, ownerId, path, type, parent, name, explicit, objectKey, version, size, modified, contentType, directoryId)
       SELECT mountId, ?, ownerId, substr(path, length(?) + 2), type, substr(parent, length(?) + 2), name, explicit,
              objectKey, version, size, modified, contentType, directoryId
       FROM private_entries WHERE mountId = ?`,
      previous,
      mountName,
      mountName,
      mountId,
    );
    this.sql.exec('DELETE FROM private_entries WHERE mountId = ?', mountId);
    this.sql.exec("UPDATE private_cleanup SET rootPrefix = ? WHERE mountId = ? AND rootPrefix = ''", previous, mountId);
    this.sql.exec(
      `INSERT INTO private_entries
       (mountId, ownerId, path, type, parent, name, explicit, objectKey, version, size, modified, contentType, directoryId)
       SELECT mountId, ownerId, CASE WHEN path = '' THEN ? ELSE ? || path END, type,
              CASE WHEN path = '' THEN '' WHEN parent = '' THEN ? ELSE ? || parent END,
              CASE WHEN path = '' THEN ? ELSE name END, explicit, objectKey, version, size, modified, contentType, directoryId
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
    this.sql.exec("UPDATE private_cleanup SET rootPrefix = '' WHERE mountId = ? AND rootPrefix = ?", mountId, next);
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
        if (occupied || pendingCleanup || this.trashReservesKey(mountId, object.key) || this.hasFileAncestor(ownerId, path)) {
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

  maintain(now: number): Promise<void> {
    return this.runExclusive(async () => {
      try {
        await this.recover();
      } catch (error) {
        console.error('Unable to recover interrupted private write', error);
      }
      await this.cleanup(now);
      await this.purgeTrash(now);
    });
  }

  private async purgeTrash(now: number, ownerId?: string) {
    const deadline = Date.now() + TRASH_CLEANUP_BUDGET_MS;
    while (Date.now() < deadline && (await this.purgeTrashBatch(now, deadline, ownerId)) === CLEANUP_BATCH) {
      // More due records may remain. Cron can pick up any left after the budget.
    }
  }

  private async purgeTrashBatch(now: number, deadline: number, ownerId?: string) {
    const rows = this.sql
      .exec<Pick<TrashedFile, 'id' | 'mountId' | 'objectKey' | 'version'>>(
        `SELECT id, mountId, objectKey, version FROM private_trash WHERE COALESCE(purgeAt, expiresAt) <= ?
       ${ownerId === undefined ? '' : 'AND ownerId = ?'} ORDER BY COALESCE(purgeAt, expiresAt), seq LIMIT ?`,
        now,
        ...(ownerId === undefined ? [] : [ownerId]),
        CLEANUP_BATCH,
      )
      .toArray();
    if (!rows.length) return 0;
    this.storage.transactionSync(() => {
      for (const { id } of rows) this.sql.exec('UPDATE private_trash SET purgeAt = ? WHERE id = ?', now, id);
    });
    // Reserve keys through failures and crashes until the backend confirms deletion.
    await this.storage.sync();
    for (let offset = 0; offset < rows.length; offset += 4) {
      if (Date.now() >= deadline) return offset;
      await Promise.all(
        rows.slice(offset, offset + 4).map(async ({ id, mountId, objectKey, version }) => {
          try {
            const referenced =
              this.sql
                .exec(
                  `SELECT 1 FROM private_entries WHERE mountId = ? AND objectKey = ?
             UNION ALL SELECT 1 FROM private_inactive_entries WHERE mountId = ? AND objectKey = ? LIMIT 1`,
                  mountId,
                  objectKey,
                  mountId,
                  objectKey,
                )
                .toArray().length > 0;
            if (!referenced) {
              const backend = await this.resolveBackend(mountId);
              const object = await backend.head(objectKey);
              if (object?.revision === version) await backend.delete(objectKey);
            }
            this.sql.exec('DELETE FROM private_trash WHERE id = ?', id);
          } catch (error) {
            this.sql.exec('UPDATE private_trash SET purgeAt = ? WHERE id = ?', now + CLEANUP_RETRY_MS, id);
            console.error('Unable to purge private trash object', mountId, id, error);
          }
        }),
      );
    }
    return rows.length;
  }

  private async cleanup(now = Date.now()) {
    // Rows parked by switchPrefix (rootPrefix <> '') are included on purpose:
    // they are superseded objects no catalog row references, so leaving the
    // mount's prefix does not make them safe to keep forever.
    const rows = this.sql
      .exec<{ mountId: string; objectKey: string }>(
        'SELECT mountId, objectKey FROM private_cleanup WHERE retryAt <= ? ORDER BY retryAt, rowid LIMIT ?',
        now,
        CLEANUP_BATCH,
      )
      .toArray();
    if (!rows.length) return;
    await this.storage.sync();
    const byMount = new Map<string, string[]>();
    for (const { mountId, objectKey } of rows) {
      const keys = byMount.get(mountId);
      if (keys) keys.push(objectKey);
      else byMount.set(mountId, [objectKey]);
    }
    for (const [mountId, keys] of byMount) {
      try {
        await (await this.resolveBackend(mountId)).delete(keys);
        for (const key of keys) {
          this.sql.exec('DELETE FROM private_cleanup WHERE mountId = ? AND objectKey = ?', mountId, key);
        }
      } catch (error) {
        for (const key of keys) {
          this.sql.exec('UPDATE private_cleanup SET retryAt = ? WHERE mountId = ? AND objectKey = ?', now + CLEANUP_RETRY_MS, mountId, key);
        }
        console.error('Unable to remove superseded private objects', mountId, error);
      }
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
      if (this.uploadDirectoryRevision(upload.ownerId, upload.mountId, upload.path) !== (upload.directoryRevision ?? 0)) {
        return 'DESTINATION_CHANGED';
      }
      const existing = this.file(upload.ownerId, upload.path);
      if (existing && existing.mountId !== upload.mountId) return 'DESTINATION_CHANGED';
      if (this.trashReservesKey(upload.mountId, upload.objectKey)) return 'DESTINATION_CHANGED';
      const owner = this.objectOwner(upload.ownerId, upload.mountId, upload.objectKey);
      if (owner !== null && owner !== upload.path) return 'DESTINATION_CHANGED';
      const backend = await this.resolveBackend(upload.mountId);
      if ((existing?.version ?? null) !== upload.expectedVersion) {
        // A retry can arrive after the multipart upload and its catalog update succeeded.
        if (existing?.objectKey !== upload.objectKey) return 'DESTINATION_CHANGED';
        const object = await storageCall(() => backend.head(existing.objectKey));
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
        const object = await storageCall(() => backend.completeMultipart(pending.objectKey, uploadId, parts));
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
      this.removeEntry(ownerId, path, type);
      this.sql.exec('DELETE FROM private_pending');
    });
  }

  private removeEntry(ownerId: string, path: string, type: 'file' | 'folder') {
    this.sql.exec('DELETE FROM private_entries WHERE ownerId = ? AND path = ? AND type = ?', ownerId, path, type);
    this.pruneParents(ownerId, path);
  }

  delete(
    ownerId: string,
    path: string,
    folder: boolean,
    mountId: string,
    prefixRevision: number,
    trashFile: (file: PrivateFile) => string,
  ) {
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
      const now = Date.now();
      this.storage.transactionSync(() => {
        const rootPrefix = trashFile(existing);
        this.sql.exec(
          `INSERT INTO private_trash (id, ownerId, mountId, rootPrefix, path, objectKey, version, size, deletedAt, expiresAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          crypto.randomUUID(),
          ownerId,
          mountId,
          rootPrefix,
          pathInsideMount(path),
          existing.objectKey,
          existing.version,
          existing.size,
          now,
          now + TRASH_RETENTION_MS,
        );
        this.sql.exec('DELETE FROM private_cleanup WHERE mountId = ? AND objectKey = ?', mountId, existing.objectKey);
        this.removeEntry(ownerId, path, 'file');
      });
      return 'OK';
    });
  }
}

/**
 * Keeps provider failures from surfacing as an opaque 500. Only the provider
 * call itself is wrapped, so SQL/programming errors still propagate unchanged.
 */
async function storageCall<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error('Private catalog storage backend call failed', error);
    throw new HttpError(503, 'BACKEND_UNAVAILABLE', '存储后端不可用。');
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

function pathInsideMount(path: string): string {
  // Named paths start with `name/`, and paths under the root mount start with `//`.
  const separator = path.indexOf('/', 1);
  return separator < 0 ? '' : path.slice(separator + 1);
}
