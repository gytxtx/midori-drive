import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { StorageBackend } from '../../../worker/backends/types';
import { PrivateCatalog } from '../../../worker/private-catalog';

/**
 * Minimal `DurableObjectStorage` stand-in backed by an in-memory SQLite
 * database, so catalog schema and maintenance SQL can run without miniflare.
 */
class MemoryStorage {
  private readonly db = new DatabaseSync(':memory:');

  readonly sql = {
    exec: (query: string, ...bindings: SQLInputValue[]) => {
      const statement = this.db.prepare(query);
      if (!/^\s*(?:SELECT|PRAGMA|WITH)\b/i.test(query)) {
        const { changes } = statement.run(...bindings);
        return cursor([], Number(changes));
      }
      const rows = statement.all(...bindings);
      return cursor(rows, 0);
    },
  };

  readonly transactionSync = <T>(operation: () => T): T => operation();
  readonly sync = () => Promise.resolve();

  rows<T>(query: string, ...bindings: SQLInputValue[]): T[] {
    return this.db.prepare(query).all(...bindings) as T[];
  }

  exec(query: string, ...bindings: SQLInputValue[]): void {
    this.sql.exec(query, ...bindings);
  }

  catalog(backend: StorageBackend = { delete: async () => undefined } as unknown as StorageBackend) {
    return new PrivateCatalog(
      this as unknown as DurableObjectStorage,
      async () => backend,
      () => true,
      () => Infinity,
    );
  }
}

function cursor(rows: unknown[], rowsWritten: number) {
  return {
    toArray: () => rows,
    one: () => rows[0],
    rowsWritten,
    rowsRead: rows.length,
    [Symbol.iterator]: () => rows[Symbol.iterator](),
  };
}

describe('PrivateCatalog cleanup parking', () => {
  it('adds rootPrefix to an existing cleanup table and keeps queued rows', () => {
    const storage = new MemoryStorage();
    storage.exec(`CREATE TABLE private_cleanup (
      mountId TEXT NOT NULL, objectKey TEXT NOT NULL, retryAt INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (mountId, objectKey)
    )`);
    storage.exec('INSERT INTO private_cleanup (mountId, objectKey) VALUES (?, ?)', 'mount-1', 'a/queued.txt');

    storage.catalog();

    expect(storage.rows('SELECT mountId, objectKey, rootPrefix FROM private_cleanup')).toEqual([
      { mountId: 'mount-1', objectKey: 'a/queued.txt', rootPrefix: '' },
    ]);
  });

  it('parks cleanup rows under the previous prefix and restores them on switch back', () => {
    const storage = new MemoryStorage();
    const catalog = storage.catalog();
    storage.exec("INSERT INTO private_cleanup (mountId, objectKey) VALUES ('mount-1', 'a/queued.txt')");

    catalog.switchPrefix('mount-1', 'files', 'a/', 'b/');
    expect(storage.rows('SELECT objectKey, rootPrefix FROM private_cleanup')).toEqual([{ objectKey: 'a/queued.txt', rootPrefix: 'a/' }]);

    catalog.switchPrefix('mount-1', 'files', 'b/', 'a/');
    expect(storage.rows('SELECT objectKey, rootPrefix FROM private_cleanup')).toEqual([{ objectKey: 'a/queued.txt', rootPrefix: '' }]);

    // Repeated switches must not duplicate or drop the row.
    catalog.switchPrefix('mount-1', 'files', 'a/', 'b/');
    catalog.switchPrefix('mount-1', 'files', 'b/', 'a/');
    expect(storage.rows('SELECT objectKey, rootPrefix FROM private_cleanup')).toEqual([{ objectKey: 'a/queued.txt', rootPrefix: '' }]);
  });

  it('deletes parked objects during maintenance so a prefix switch cannot leak them', async () => {
    const deleted: string[][] = [];
    const backend = {
      delete: async (keys: string | string[]) => {
        deleted.push(typeof keys === 'string' ? [keys] : keys);
      },
    } as unknown as StorageBackend;
    const storage = new MemoryStorage();
    const catalog = storage.catalog(backend);
    storage.exec("INSERT INTO private_cleanup (mountId, objectKey) VALUES ('mount-1', 'a/queued.txt')");

    catalog.switchPrefix('mount-1', 'files', 'a/', 'b/');
    await catalog.maintain(Date.now());

    expect(deleted).toEqual([['a/queued.txt']]);
    expect(storage.rows('SELECT objectKey FROM private_cleanup')).toEqual([]);
  });
});
