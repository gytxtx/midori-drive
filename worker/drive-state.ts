import { DurableObject } from 'cloudflare:workers';
import type { AccountRole } from '../shared/access';
import type { BrowseOptions, EntryPosition } from '../shared/browse';
import { type Account, type AccountStatus, type AccountWithSecret, ADMIN_ACCOUNT_ID, addAccountColumn } from './accounts';
import { decryptBackendSecret, encryptBackendSecret } from './backend-secrets';
import type { S3Credentials } from './backends/s3';
import type { StorageBackend, UploadedPart } from './backends/types';
import { signJson, verifyJson } from './crypto';
import { HttpError } from './http';
import {
  type BackendConfig,
  type BackendKind,
  type BackendRecord,
  backendFor,
  catalogMountPath,
  ensurePrefix,
  LEGACY_PRIVATE_MOUNT_ID,
  logicalMountPath,
  type MountInput,
  type MountRecord,
  mountKeyPrefix,
  type ResolvedMount,
  ROOT_MOUNT_NAME,
  splitMountPath,
} from './mounts';
import { normalizeRel } from './paths';
import { PrivateCatalog, type PrivateCursor, type PrivateMove, type PrivateUpload } from './private-catalog';
import type { Env } from './types';

export type ShareRecord = {
  id: string;
  ownerId: string;
  path: string;
  objectKey: string | null;
  mountId: string;
  version: string;
  createdAt: number;
  createdBy: string;
  expiresAt: number;
  revoked: number;
  passwordProof: string | null;
  views: number;
  ownerUsername?: string;
  ownerStatus?: 'active' | 'disabled';
};

export type AccountUsage = { bytes: number; files: number };
export type AccountSummary = Account & { createdAt: number; lastLoginAt: number | null; usage: AccountUsage };
const ACCOUNT_FILES = `SELECT ownerId, size FROM private_entries WHERE type = 'file'
  UNION ALL SELECT ownerId, size FROM private_inactive_entries WHERE type = 'file'`;
export type InviteRecord = {
  id: string;
  createdBy: string;
  createdAt: number;
  expiresAt: number;
  usedAt: number | null;
  usedBy: string | null;
  revokedAt: number | null;
};
type AccountRow = {
  id: string;
  username: string;
  role: AccountRole;
  password_hash: string | null;
  display_name: string | null;
  status: AccountStatus;
  last_login_at: number | null;
  must_change_password: number;
  created_at: number;
  quota_bytes: number | null;
};

type FolderShortcut = { space: 'public' | 'private'; path: string };
const ROOT_SHORTCUTS = `path <> '' AND NOT EXISTS (
  SELECT 1 FROM mounts WHERE mounts.space = folder_shortcuts.space
  AND mounts.name = substr(folder_shortcuts.path, 1, instr(folder_shortcuts.path || '/', '/') - 1)
)`;
type PrivateImportCursor = {
  typ: 'private-import';
  mountId: string;
  ownerId: string;
  prefix: string;
  prefixRevision?: number;
  cursor: string;
};
const PRIVATE_IMPORT_PAGE_SIZE = 100;

type MountRow = {
  id: string;
  space: 'public' | 'private';
  name: string;
  backendId: string;
  rootPrefix: string;
  prefixRevision: number;
  writable: number;
  enabled: number;
  sortOrder: number;
  kind: BackendKind;
  config: string;
};

function ensureColumn(sql: SqlStorage, table: string, column: string, definition: string): void {
  const columns = sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
  if (!columns.some((entry) => entry.name === column)) {
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export class DriveState extends DurableObject<Env> {
  private readonly files: PrivateCatalog;
  private backendWrites: Promise<unknown> = Promise.resolve();

  private get sql() {
    return this.ctx.storage.sql;
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL CHECK (role IN ('administrator', 'member'))
    )`);
    ensureColumn(this.sql, 'accounts', 'password_hash', 'TEXT');
    ensureColumn(this.sql, 'accounts', 'display_name', 'TEXT');
    ensureColumn(this.sql, 'accounts', 'status', "TEXT NOT NULL DEFAULT 'active'");
    ensureColumn(this.sql, 'accounts', 'last_login_at', 'INTEGER');
    ensureColumn(this.sql, 'accounts', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(this.sql, 'accounts', 'created_at', 'INTEGER NOT NULL DEFAULT 0');
    ensureColumn(this.sql, 'accounts', 'quota_bytes', 'INTEGER');
    const seededAt = Date.now();
    this.sql.exec(
      `INSERT OR IGNORE INTO accounts (id, username, role, password_hash, status, created_at)
       VALUES (?, ?, 'administrator', ?, 'active', ?)`,
      ADMIN_ACCOUNT_ID,
      this.env.ADMIN_USERNAME,
      this.env.ADMIN_PASSWORD_HASH,
      seededAt,
    );
    // The environment hash is only a bootstrap credential: once an account has
    // its own hash, changes made through the account API are authoritative.
    this.sql.exec(
      `UPDATE accounts SET password_hash = ? WHERE id = ? AND (password_hash IS NULL OR password_hash = '')`,
      this.env.ADMIN_PASSWORD_HASH,
      ADMIN_ACCOUNT_ID,
    );
    this.sql.exec('UPDATE accounts SET created_at = ? WHERE created_at = 0', seededAt);
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS accounts_username ON accounts (username)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, expires INTEGER NOT NULL, accountId TEXT NOT NULL
    )`);
    addAccountColumn(this.sql, 'sessions', 'accountId');
    this.sql.exec('CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions (expires)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS passkey_challenges (
      challenge TEXT PRIMARY KEY, typ TEXT NOT NULL, origin TEXT NOT NULL, expires INTEGER NOT NULL
    )`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS passkey_challenges_expiry ON passkey_challenges (expires)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS shares (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT UNIQUE NOT NULL, path TEXT NOT NULL, objectKey TEXT,
      version TEXT NOT NULL, createdAt INTEGER NOT NULL, createdBy TEXT NOT NULL,
      expiresAt INTEGER NOT NULL, revoked INTEGER NOT NULL
    )`);
    addAccountColumn(this.sql, 'shares', 'createdBy');
    const shareColumns = new Set(
      this.sql
        .exec<{ name: string }>('PRAGMA table_info(shares)')
        .toArray()
        .map(({ name }) => name),
    );
    if (!shareColumns.has('objectKey')) {
      this.sql.exec('ALTER TABLE shares ADD COLUMN objectKey TEXT');
    }
    if (!shareColumns.has('passwordProof')) this.sql.exec('ALTER TABLE shares ADD COLUMN passwordProof TEXT');
    if (!shareColumns.has('views')) this.sql.exec('ALTER TABLE shares ADD COLUMN views INTEGER NOT NULL DEFAULT 0');
    ensureColumn(this.sql, 'shares', 'ownerId', `TEXT NOT NULL DEFAULT '${ADMIN_ACCOUNT_ID}'`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS shares_path ON shares (path)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS shares_owner ON shares (ownerId, seq)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY, code_hash TEXT NOT NULL UNIQUE, created_by TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      used_at INTEGER, used_by TEXT, revoked_at INTEGER
    )`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS invites_created ON invites (created_at)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS folder_shortcuts (
      accountId TEXT NOT NULL, space TEXT NOT NULL, path TEXT NOT NULL,
      starredAt INTEGER, visitedAt INTEGER, PRIMARY KEY (accountId, space, path)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS backends (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL,
      config TEXT NOT NULL, createdAt INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS mounts (
      id TEXT PRIMARY KEY, space TEXT NOT NULL, name TEXT NOT NULL, backendId TEXT NOT NULL,
      rootPrefix TEXT NOT NULL, writable INTEGER NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      sortOrder INTEGER NOT NULL, createdAt INTEGER NOT NULL,
      UNIQUE (space, name), UNIQUE (backendId, rootPrefix)
    )`);
    ensureColumn(this.sql, 'mounts', 'enabled', 'INTEGER NOT NULL DEFAULT 1');
    ensureColumn(this.sql, 'mounts', 'prefixRevision', 'INTEGER NOT NULL DEFAULT 0');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS backend_secrets (
      backendId TEXT PRIMARY KEY, ciphertext TEXT NOT NULL, keyVersion INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    )`);

    this.files = new PrivateCatalog(
      this.ctx.storage,
      (mountId) => this.backendForMountId(mountId),
      (id, revision) => {
        const mount = this.mountById(id);
        return Boolean(mount?.enabled && mount.writable && mount.prefixRevision === revision);
      },
      (ownerId) => this.remainingQuota(ownerId),
    );
    ensureColumn(this.sql, 'shares', 'mountId', `TEXT NOT NULL DEFAULT '${LEGACY_PRIVATE_MOUNT_ID}'`);
    this.rebuildCleanupTable();
    // Existing mounts are authoritative, including the formerly seeded R2 mounts.
    this.ctx.blockConcurrencyWhile(() => this.files.recover());
  }

  private rebuildCleanupTable(): void {
    const columns = this.sql.exec<{ name: string }>('PRAGMA table_info(private_cleanup)').toArray();
    if (!columns.some(({ name }) => name === 'mountId')) {
      this.ctx.storage.transactionSync(() => {
        this.sql.exec('ALTER TABLE private_cleanup RENAME TO private_cleanup_legacy');
        this.sql.exec(`CREATE TABLE private_cleanup (
          mountId TEXT NOT NULL, objectKey TEXT NOT NULL, PRIMARY KEY (mountId, objectKey)
        )`);
        this.sql.exec(
          `INSERT INTO private_cleanup (mountId, objectKey) SELECT ?, objectKey FROM private_cleanup_legacy`,
          LEGACY_PRIVATE_MOUNT_ID,
        );
        this.sql.exec('DROP TABLE private_cleanup_legacy');
      });
    }
  }

  private accountFromRow(row: AccountRow): Account {
    return {
      id: row.id,
      username: row.username,
      role: row.role,
      displayName: row.display_name,
      status: row.status === 'disabled' ? 'disabled' : 'active',
      mustChangePassword: Boolean(row.must_change_password),
      quotaBytes: row.quota_bytes,
    };
  }

  private accountRow(where: 'id' | 'username', value: string): AccountRow | null {
    return (
      this.sql
        .exec<AccountRow>(
          `SELECT id, username, role, password_hash, display_name, status, last_login_at,
              must_change_password, created_at, quota_bytes
       FROM accounts WHERE ${where} = ?`,
          value,
        )
        .toArray()[0] ?? null
    );
  }

  listAccounts(): AccountSummary[] {
    const usage = new Map<string, AccountUsage>();
    for (const row of this.sql
      .exec<{ ownerId: string; bytes: number; files: number }>(
        `SELECT ownerId, COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS files
       FROM (${ACCOUNT_FILES}) GROUP BY ownerId`,
      )
      .toArray()) {
      usage.set(row.ownerId, { bytes: row.bytes, files: row.files });
    }
    return this.sql
      .exec<AccountRow>(
        `SELECT id, username, role, password_hash, display_name, status, last_login_at,
              must_change_password, created_at, quota_bytes
       FROM accounts ORDER BY created_at, username`,
      )
      .toArray()
      .map((row) => ({
        ...this.accountFromRow(row),
        createdAt: row.created_at,
        lastLoginAt: row.last_login_at,
        usage: usage.get(row.id) ?? { bytes: 0, files: 0 },
      }));
  }

  getAccount(id: string): Account | null {
    const row = this.accountRow('id', id);
    return row ? this.accountFromRow(row) : null;
  }

  getAccountByUsername(username: string): Account | null {
    const row = this.accountRow('username', username);
    return row ? this.accountFromRow(row) : null;
  }

  getAccountWithSecret(username: string): AccountWithSecret | null {
    const row = this.accountRow('username', username);
    if (!row) return null;
    return { ...this.accountFromRow(row), passwordHash: row.password_hash };
  }

  createAccount(input: { username: string; passwordHash: string; displayName: string | null; role?: AccountRole }): Account {
    const id = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO accounts (id, username, role, password_hash, display_name, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`,
      id,
      input.username,
      input.role ?? 'member',
      input.passwordHash,
      input.displayName,
      Date.now(),
    );
    this.ensureAccountRoots(id);
    return this.getAccount(id)!;
  }

  private ensureAccountRoots(accountId: string): void {
    for (const mount of this.listMounts('private', true)) {
      this.sql.exec(
        `INSERT OR IGNORE INTO private_entries (ownerId, path, type, parent, name, explicit, mountId)
         VALUES (?, ?, 'folder', '', ?, 0, ?)`,
        accountId,
        mount.name,
        mount.name,
        mount.id,
      );
    }
  }

  updateLastLogin(id: string): void {
    this.sql.exec('UPDATE accounts SET last_login_at = ? WHERE id = ?', Date.now(), id);
  }

  setAccountPassword(id: string, passwordHash: string, mustChangePassword: boolean): void {
    this.sql.exec(
      'UPDATE accounts SET password_hash = ?, must_change_password = ? WHERE id = ?',
      passwordHash,
      mustChangePassword ? 1 : 0,
      id,
    );
  }

  setAccountDisplayName(id: string, displayName: string | null): void {
    this.sql.exec('UPDATE accounts SET display_name = ? WHERE id = ?', displayName, id);
  }

  setAccountStatus(id: string, status: AccountStatus): void {
    this.sql.exec('UPDATE accounts SET status = ? WHERE id = ?', status, id);
  }

  setAccountRole(id: string, role: AccountRole): void {
    this.sql.exec('UPDATE accounts SET role = ? WHERE id = ?', role, id);
  }

  setAccountQuota(id: string, quotaBytes: number | null) {
    return this.files.runExclusive(() => {
      this.sql.exec('UPDATE accounts SET quota_bytes = ? WHERE id = ?', quotaBytes, id);
    });
  }

  countActiveAdmins(excludingId?: string): number {
    const { count } = this.sql
      .exec<{ count: number }>(
        `SELECT COUNT(*) AS count FROM accounts
       WHERE role = 'administrator' AND status = 'active' AND id <> ?`,
        excludingId ?? '',
      )
      .one();
    return count;
  }

  revokeAccountSessions(accountId: string, exceptSessionId?: string): void {
    if (exceptSessionId) {
      this.sql.exec('DELETE FROM sessions WHERE accountId = ? AND id <> ?', accountId, exceptSessionId);
    } else {
      this.sql.exec('DELETE FROM sessions WHERE accountId = ?', accountId);
    }
  }

  accountUsage(ownerId: string): AccountUsage {
    return this.sql
      .exec<AccountUsage>(
        `SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS files
       FROM (${ACCOUNT_FILES}) WHERE ownerId = ?`,
        ownerId,
      )
      .one();
  }

  private remainingQuota(ownerId: string): number {
    const { quota_bytes: quotaBytes } = this.sql
      .exec<{ quota_bytes: number | null }>('SELECT quota_bytes FROM accounts WHERE id = ?', ownerId)
      .toArray()[0] ?? { quota_bytes: null };
    return quotaBytes === null ? Infinity : Math.max(0, quotaBytes - this.accountUsage(ownerId).bytes);
  }

  createInvite(input: { id: string; codeHash: string; createdBy: string; expiresAt: number }): InviteRecord {
    const createdAt = Date.now();
    this.sql.exec(
      `INSERT INTO invites (id, code_hash, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
      input.id,
      input.codeHash,
      input.createdBy,
      createdAt,
      input.expiresAt,
    );
    return { id: input.id, createdBy: input.createdBy, createdAt, expiresAt: input.expiresAt, usedAt: null, usedBy: null, revokedAt: null };
  }

  listInvites(): InviteRecord[] {
    return this.sql
      .exec<{
        id: string;
        createdBy: string;
        createdAt: number;
        expiresAt: number;
        usedAt: number | null;
        usedBy: string | null;
        revokedAt: number | null;
      }>(
        `SELECT id, created_by AS createdBy, created_at AS createdAt, expires_at AS expiresAt,
              used_at AS usedAt, used_by AS usedBy, revoked_at AS revokedAt
       FROM invites ORDER BY created_at DESC LIMIT 100`,
      )
      .toArray();
  }

  revokeInvite(id: string): void {
    this.sql.exec('UPDATE invites SET revoked_at = ? WHERE id = ? AND used_at IS NULL', Date.now(), id);
  }

  redeemInvite(
    codeHash: string,
    username: string,
    passwordHash: string,
    displayName: string | null,
  ): { account: Account } | { error: 'INVALID' | 'USERNAME_TAKEN' } {
    return this.ctx.storage.transactionSync(() => {
      const invite = this.sql
        .exec<{ id: string; expires_at: number }>(
          `SELECT id, expires_at FROM invites
         WHERE code_hash = ? AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?`,
          codeHash,
          Date.now(),
        )
        .toArray()[0];
      if (!invite) return { error: 'INVALID' } as const;
      if (this.accountRow('username', username)) return { error: 'USERNAME_TAKEN' } as const;
      const id = crypto.randomUUID();
      const now = Date.now();
      this.sql.exec(
        `INSERT INTO accounts (id, username, role, password_hash, display_name, status, created_at)
         VALUES (?, ?, 'member', ?, ?, 'active', ?)`,
        id,
        username,
        passwordHash,
        displayName,
        now,
      );
      this.sql.exec('UPDATE invites SET used_at = ?, used_by = ? WHERE id = ?', now, id, invite.id);
      this.ensureAccountRoots(id);
      return { account: this.getAccount(id)! } as const;
    });
  }

  listMounts(space: 'public' | 'private', includeDisabled = false): ResolvedMount[] {
    return this.sql
      .exec<MountRow>(
        `SELECT mounts.*, backends.kind AS kind, backends.config AS config
       FROM mounts JOIN backends ON backends.id = mounts.backendId
       WHERE mounts.space = ? ${includeDisabled ? '' : 'AND mounts.enabled = 1'}
       ORDER BY mounts.sortOrder, mounts.name`,
        space,
      )
      .toArray()
      .map(resolvedMount);
  }

  resolveMount(space: 'public' | 'private', name: string): ResolvedMount | null {
    const row = this.sql
      .exec<MountRow>(
        `SELECT mounts.*, backends.kind AS kind, backends.config AS config
       FROM mounts JOIN backends ON backends.id = mounts.backendId
       WHERE mounts.space = ? AND mounts.name = ? AND mounts.enabled = 1`,
        space,
        name,
      )
      .toArray()[0];
    return row ? resolvedMount(row) : null;
  }

  locatePath(space: 'public' | 'private', path: string): { mount: ResolvedMount; rel: string } | null {
    const split = splitMountPath(path);
    const name = split?.mountName ?? ROOT_MOUNT_NAME;
    const row = this.sql
      .exec<MountRow>(
        `SELECT mounts.*, backends.kind AS kind, backends.config AS config
       FROM mounts JOIN backends ON backends.id = mounts.backendId
       WHERE mounts.space = ? AND mounts.name IN (?, ?) ORDER BY mounts.name = ? DESC LIMIT 1`,
        space,
        name,
        ROOT_MOUNT_NAME,
        name,
      )
      .toArray()[0];
    if (!row?.enabled) return null;
    return { mount: resolvedMount(row), rel: row.name === ROOT_MOUNT_NAME ? path : (split?.rel ?? '') };
  }

  isNamedMount(space: 'public' | 'private', path: string): boolean {
    const split = splitMountPath(path);
    return Boolean(split && this.sql.exec('SELECT 1 FROM mounts WHERE space = ? AND name = ?', space, split.mountName).toArray().length);
  }

  mountById(id: string): ResolvedMount | null {
    const row = this.sql
      .exec<MountRow>(
        `SELECT mounts.*, backends.kind AS kind, backends.config AS config
       FROM mounts JOIN backends ON backends.id = mounts.backendId
       WHERE mounts.id = ?`,
        id,
      )
      .toArray()[0];
    return row ? resolvedMount(row) : null;
  }

  listBackends() {
    return this.sql
      .exec<{ id: string }>('SELECT id FROM backends ORDER BY name')
      .toArray()
      .map(({ id }) => this.backendView(id))
      .filter((view): view is NonNullable<typeof view> => view !== null);
  }

  private async backendForMountId(mountId: string): Promise<StorageBackend> {
    const mount = this.mountById(mountId);
    if (!mount) throw new HttpError(503, 'MOUNT_UNAVAILABLE', '存储位置不可用。');
    const record: BackendRecord = {
      id: mount.backendId,
      kind: mount.kind,
      name: mount.name,
      config: mount.config,
    };
    if (mount.kind !== 's3') return backendFor(this.env, record);
    const credentials = await this.backendCredentials(mount.backendId);
    if (!credentials) throw new HttpError(503, 'BACKEND_UNAVAILABLE', '存储后端缺少凭证。');
    return backendFor(this.env, record, credentials);
  }

  async backendCredentials(id: string): Promise<S3Credentials | null> {
    const row = this.sql
      .exec<{ ciphertext: string; keyVersion: number }>('SELECT ciphertext, keyVersion FROM backend_secrets WHERE backendId = ?', id)
      .toArray()[0];
    if (!row) return null;
    if (row.keyVersion !== 1) throw new HttpError(500, 'BACKEND_SECRET_INVALID', '存储凭证版本不受支持。');
    return decryptBackendSecret<S3Credentials>(this.env.STORAGE_SECRET, id, row.ciphertext);
  }

  storageSnapshot() {
    return {
      backends: this.listBackends(),
      mounts: [...this.listMounts('public', true), ...this.listMounts('private', true)],
    };
  }

  createBackend(input: { kind: BackendKind; name: string; config: BackendConfig; credentials?: S3Credentials | null; mount?: MountInput }) {
    return this.guarded(() =>
      this.writeBackend(async () => {
        const kind = backendKind(input.kind);
        const name = backendName(input.name);
        const config = backendConfig(kind, input.config);
        const credentials = input.credentials == null ? null : s3Credentials(input.credentials);
        const id = crypto.randomUUID();
        // Encrypt before touching SQLite so a missing STORAGE_SECRET cannot leave
        // a half-created backend behind.
        const ciphertext = credentials ? await encryptBackendSecret(this.env.STORAGE_SECRET, id, credentials) : null;
        return this.files.runExclusive(() =>
          this.ctx.storage.transactionSync(() => {
            this.sql.exec(
              'INSERT INTO backends (id, kind, name, config, createdAt) VALUES (?, ?, ?, ?, ?)',
              id,
              kind,
              name,
              JSON.stringify(config),
              Date.now(),
            );
            if (ciphertext) {
              this.sql.exec(
                `INSERT INTO backend_secrets (backendId, ciphertext, keyVersion, updatedAt) VALUES (?, ?, 1, ?)`,
                id,
                ciphertext,
                Date.now(),
              );
            }
            if (input.mount) this.insertMount({ id, kind, config }, input.mount);
            return this.backendView(id);
          }),
        );
      }),
    );
  }

  updateBackend(id: string, input: { name?: string; config?: BackendConfig; credentials?: S3Credentials | null }) {
    return this.guarded(() =>
      this.writeBackend(async () => {
        const existing = this.backendView(id);
        if (!existing) throw new HttpError(404, 'BACKEND_NOT_FOUND', '存储后端不存在。');
        const name = input.name === undefined ? existing.name : backendName(input.name);
        const config = input.config === undefined ? existing.config : backendConfig(existing.kind, input.config);
        if (existing.mountCount > 0 && backendConnectionChanged(existing.kind, existing.config, config)) {
          throw new HttpError(409, 'BACKEND_IN_USE', '仍有挂载使用该后端，不能修改连接配置。请恢复并清空挂载，或删除整个后端。');
        }
        if (input.credentials === null && existing.mountCount > 0) {
          throw new HttpError(409, 'BACKEND_IN_USE', '仍有挂载使用该后端，不能清除凭证。');
        }
        const ciphertext = input.credentials
          ? await encryptBackendSecret(this.env.STORAGE_SECRET, id, s3Credentials(input.credentials))
          : null;
        this.ctx.storage.transactionSync(() => {
          this.sql.exec('UPDATE backends SET name = ?, config = ? WHERE id = ?', name, JSON.stringify(config), id);
          if (input.credentials === null) {
            this.sql.exec('DELETE FROM backend_secrets WHERE backendId = ?', id);
          } else if (ciphertext) {
            this.sql.exec(
              `INSERT INTO backend_secrets (backendId, ciphertext, keyVersion, updatedAt) VALUES (?, ?, 1, ?)
             ON CONFLICT (backendId) DO UPDATE SET ciphertext = excluded.ciphertext, keyVersion = 1, updatedAt = excluded.updatedAt`,
              id,
              ciphertext,
              Date.now(),
            );
          }
        });
        return this.backendView(id);
      }),
    );
  }

  async deleteBackend(id: string): Promise<'OK' | 'IN_USE' | 'NOT_FOUND'> {
    return this.files.runExclusive(() =>
      this.ctx.storage.transactionSync(() => {
        if (!this.backendView(id)) return 'NOT_FOUND';
        const mounts = this.sql
          .exec<{ id: string; space: 'public' | 'private'; name: string; enabled: number }>(
            'SELECT id, space, name, enabled FROM mounts WHERE backendId = ?',
            id,
          )
          .toArray();
        if (mounts.some((mount) => mount.enabled)) return 'IN_USE';
        for (const mount of mounts) this.deleteMountRecord(mount.id, mount);
        this.deleteBackendRecord(id);
        return 'OK';
      }),
    );
  }

  private deleteMountRecord(id: string, mount?: Pick<MountRecord, 'space' | 'name'>): void {
    this.sql.exec('DELETE FROM private_entries WHERE mountId = ?', id);
    this.sql.exec('DELETE FROM private_inactive_entries WHERE mountId = ?', id);
    this.sql.exec('DELETE FROM private_pending WHERE mountId = ?', id);
    this.sql.exec('DELETE FROM private_cleanup WHERE mountId = ?', id);
    this.sql.exec('DELETE FROM shares WHERE mountId = ?', id);
    if (mount) this.deleteShortcutSubtree(mount.space, mount.name);
    this.sql.exec('DELETE FROM mounts WHERE id = ?', id);
  }

  private deleteBackendRecord(id: string): void {
    this.sql.exec('DELETE FROM backend_secrets WHERE backendId = ?', id);
    this.sql.exec('DELETE FROM backends WHERE id = ?', id);
  }

  async testBackend(id: string) {
    return this.guarded(async () => {
      const view = this.backendView(id);
      if (!view) throw new HttpError(404, 'BACKEND_NOT_FOUND', '存储后端不存在。');
      const record: BackendRecord = { id: view.id, kind: view.kind, name: view.name, config: view.config };
      const credentials = view.kind === 's3' ? ((await this.backendCredentials(id)) ?? undefined) : undefined;
      await backendFor(this.env, record, credentials).list({ prefix: '', limit: 1 });
      return true;
    });
  }

  importPrivateFiles(id: string, ownerId: string, continuation: string | null) {
    return this.guarded(() =>
      this.files.runExclusive(async () => {
        const mount = this.mountById(id);
        if (!mount?.enabled) throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在或已卸载。');
        if (mount.space !== 'private' || mount.kind !== 'r2') {
          throw new HttpError(400, 'IMPORT_UNSUPPORTED', '仅支持导入私有 R2 原生挂载中的文件。');
        }
        const account = this.getAccount(ownerId);
        if (!account) throw new HttpError(404, 'ACCOUNT_NOT_FOUND', '账号不存在。');
        const prefix = mountKeyPrefix(mount, account.username);
        const scope = { typ: 'private-import', mountId: id, ownerId, prefix, prefixRevision: mount.prefixRevision } as const;
        let cursor: string | undefined;
        if (continuation !== null) {
          const token = await verifyJson<PrivateImportCursor>(this.env.SESSION_SECRET, continuation);
          if (
            !token ||
            token.typ !== scope.typ ||
            token.mountId !== id ||
            token.ownerId !== ownerId ||
            token.prefix !== prefix ||
            (token.prefixRevision ?? 0) !== mount.prefixRevision ||
            typeof token.cursor !== 'string' ||
            !token.cursor
          ) {
            throw new HttpError(400, 'BAD_CURSOR');
          }
          cursor = token.cursor;
        }

        await this.files.recover();
        const backend = await this.backendForMountId(id);
        const page = await backend.list({ prefix, limit: PRIVATE_IMPORT_PAGE_SIZE, cursor });
        const next = page.cursor ? await signJson(this.env.SESSION_SECRET, { ...scope, cursor: page.cursor }) : null;
        const reserved = mount.name === ROOT_MOUNT_NAME ? new Set(this.listMounts('private', true).map(({ name }) => name)) : undefined;
        const counts = this.files.importObjects(ownerId, id, mount.name, prefix, page.objects, reserved);
        return { ...counts, cursor: next };
      }),
    );
  }

  createMount(input: MountInput & { backendId: string }) {
    return this.guarded(() =>
      this.files.runExclusive(() =>
        this.ctx.storage.transactionSync(() => {
          const backend = this.backendView(input.backendId);
          if (!backend) throw new HttpError(404, 'BACKEND_NOT_FOUND', '存储后端不存在。');
          return this.insertMount(backend, input);
        }),
      ),
    );
  }

  private insertMount(backend: Pick<BackendRecord, 'id' | 'kind' | 'config'>, input: MountInput) {
    const { space } = input;
    if (space !== 'public' && space !== 'private') {
      throw new HttpError(400, 'BAD_MOUNT_NAME', '挂载必须属于公开区或私有区。');
    }
    const name = mountName(input.name);
    if (backend.kind === 'r2' && (space === 'public') !== (backend.config.binding === 'BUCKET')) {
      throw new HttpError(400, 'MOUNT_SPACE_MISMATCH', '公开区只能挂载 BUCKET，私有区只能挂载 PRIVATE_BUCKET。');
    }
    const prefix = mountPrefix(input.rootPrefix);
    this.requireAvailableMountPrefix(backend, prefix);
    if (this.sql.exec('SELECT 1 FROM mounts WHERE space = ? AND name = ?', space, name).toArray().length) {
      throw new HttpError(409, 'MOUNT_NAME_TAKEN', '该空间下已有同名存储位置。');
    }
    const { next } = this.sql
      .exec<{ next: number }>('SELECT COALESCE(MAX(sortOrder), -1) + 1 AS next FROM mounts WHERE space = ?', space)
      .one();
    const id = crypto.randomUUID();
    this.sql.exec(
      `INSERT INTO mounts (id, space, name, backendId, rootPrefix, writable, sortOrder, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      space,
      name,
      backend.id,
      prefix,
      input.writable === false ? 0 : 1,
      next,
      Date.now(),
    );
    return this.mountById(id);
  }

  private requireAvailableMountPrefix(backend: Pick<BackendRecord, 'kind' | 'config'>, prefix: string, excludeId?: string): void {
    const identity = backendIdentity(backend.kind, backend.config);
    for (const row of this.sql
      .exec<{ rootPrefix: string; kind: BackendKind; config: string }>(
        `SELECT mounts.rootPrefix, backends.kind, backends.config
       FROM mounts JOIN backends ON backends.id = mounts.backendId
       WHERE (? IS NULL OR mounts.id <> ?)`,
        excludeId ?? null,
        excludeId ?? null,
      )
      .toArray()) {
      if (backendIdentity(row.kind, JSON.parse(row.config)) !== identity) continue;
      const other = ensurePrefix(row.rootPrefix);
      if (prefix.startsWith(other) || other.startsWith(prefix)) {
        throw new HttpError(409, 'MOUNT_PREFIX_OVERLAP', '同一物理存储下的根前缀不能重叠。');
      }
    }
  }

  async unmount(id: string) {
    return this.guarded(() =>
      this.files.runExclusive(async () => {
        const row = this.mountById(id);
        if (!row) throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
        if (row.space === 'private') {
          const hasData =
            this.sql
              .exec(
                `SELECT 1 FROM private_entries WHERE mountId = ?
           UNION ALL SELECT 1 FROM private_inactive_entries WHERE mountId = ?
           UNION ALL SELECT 1 FROM private_pending WHERE mountId = ?
           UNION ALL SELECT 1 FROM private_cleanup WHERE mountId = ?
           LIMIT 1`,
                id,
                id,
                id,
                id,
              )
              .toArray().length > 0;
          if (!hasData) {
            this.sql.exec('DELETE FROM mounts WHERE id = ?', id);
            return 'OK';
          }
        } else {
          try {
            const backend = await this.backendForMountId(id);
            const probe = await backend.list({ prefix: row.rootPrefix, limit: 1 });
            if (!probe.objects.length && !probe.prefixes.length) {
              this.sql.exec('DELETE FROM mounts WHERE id = ?', id);
              return 'OK';
            }
          } catch {
            // Unreachable backend: keep the record hidden so it can be restored later.
          }
        }
        this.sql.exec('UPDATE mounts SET enabled = 0 WHERE id = ?', id);
        return 'DISABLED';
      }),
    );
  }

  restoreMount(id: string): Promise<'OK' | 'NOT_FOUND'> {
    return this.files.runExclusive(() => {
      const { rowsWritten } = this.sql.exec('UPDATE mounts SET enabled = 1 WHERE id = ?', id);
      return rowsWritten ? 'OK' : 'NOT_FOUND';
    });
  }

  async updateMount(id: string, input: { name?: string; rootPrefix?: string; writable?: boolean; sortOrder?: number }) {
    return this.guarded(() =>
      this.files.runExclusive(async () => {
        const row = this.mountById(id);
        if (!row) throw new HttpError(404, 'MOUNT_NOT_FOUND', '存储位置不存在。');
        const name = input.name === undefined ? row.name : mountName(input.name);
        if (
          name !== row.name &&
          this.sql.exec('SELECT 1 FROM mounts WHERE space = ? AND name = ? AND id <> ?', row.space, name, id).toArray().length
        ) {
          throw new HttpError(409, 'MOUNT_NAME_TAKEN', '该空间下已有同名存储位置。');
        }
        const prefix = input.rootPrefix === undefined ? row.rootPrefix : mountPrefix(input.rootPrefix);
        const prefixChanged = prefix !== row.rootPrefix;
        const switchCatalog = prefixChanged && row.space === 'private';
        if (switchCatalog) {
          // Finish any ambiguous write while its original prefix is still mounted.
          await this.files.recover(id);
        }
        const updated = this.ctx.storage.transactionSync(() => {
          if (prefixChanged) this.requireAvailableMountPrefix(row, prefix, id);
          if (switchCatalog) this.files.switchPrefix(id, row.name, row.rootPrefix, prefix);
          if (name !== row.name) this.renameMountPaths(row, name);
          this.sql.exec(
            'UPDATE mounts SET name = ?, rootPrefix = ?, writable = ?, sortOrder = ?, prefixRevision = ? WHERE id = ?',
            name,
            prefix,
            input.writable === undefined ? (row.writable ? 1 : 0) : input.writable ? 1 : 0,
            input.sortOrder ?? row.sortOrder,
            row.prefixRevision + Number(prefixChanged),
            id,
          );
          return this.mountById(id);
        });
        if (name !== row.name) {
          await this.env.PUBLISH_QUEUE.getByName('public')
            .renameMountPaths(id, row.name, name)
            .catch(() => undefined);
        }
        return updated;
      }),
    );
  }

  private renameMountPaths(row: ResolvedMount, name: string): void {
    const oldPrefix = `${row.name}/`;
    const newPrefix = `${name}/`;
    if (row.space === 'private') {
      // The implicit mount-root row has path exactly equal to the mount name.
      this.sql.exec(
        `UPDATE private_entries SET path = ?, parent = '', name = ?
         WHERE mountId = ? AND path = ?`,
        name,
        name,
        row.id,
        row.name,
      );
      this.sql.exec(
        `UPDATE private_entries
         SET path = ? || substr(path, length(?) + 1),
             parent = CASE
               WHEN parent = ? THEN ?
               WHEN substr(parent, 1, length(?)) = ? THEN ? || substr(parent, length(?) + 1)
               ELSE parent
             END
         WHERE mountId = ? AND substr(path, 1, length(?)) = ?`,
        newPrefix,
        oldPrefix,
        row.name,
        name,
        oldPrefix,
        oldPrefix,
        newPrefix,
        oldPrefix,
        row.id,
        oldPrefix,
        oldPrefix,
      );
      this.sql.exec(
        `UPDATE private_pending
         SET path = CASE WHEN path = ? THEN ? ELSE ? || substr(path, length(?) + 1) END
         WHERE mountId = ? AND (path = ? OR substr(path, 1, length(?)) = ?)`,
        row.name,
        name,
        newPrefix,
        oldPrefix,
        row.id,
        row.name,
        oldPrefix,
        oldPrefix,
      );
      this.sql.exec(
        `UPDATE shares
         SET path = CASE WHEN path = ? THEN ? ELSE ? || substr(path, length(?) + 1) END
         WHERE mountId = ? AND (path = ? OR substr(path, 1, length(?)) = ?)`,
        row.name,
        name,
        newPrefix,
        oldPrefix,
        row.id,
        row.name,
        oldPrefix,
        oldPrefix,
      );
    }
    if (row.name === ROOT_MOUNT_NAME || name === ROOT_MOUNT_NAME) {
      this.renameRootShortcuts(row, name);
      return;
    }
    this.sql.exec(
      `UPDATE folder_shortcuts
       SET path = CASE WHEN path = ? THEN ? ELSE ? || substr(path, length(?) + 1) END
       WHERE space = ? AND (path = ? OR substr(path, 1, length(?)) = ?)`,
      row.name,
      name,
      newPrefix,
      oldPrefix,
      row.space,
      row.name,
      oldPrefix,
      oldPrefix,
    );
  }

  private renameRootShortcuts(row: ResolvedMount, name: string): void {
    const prefix = `${row.name}/`;
    const fromRoot = row.name === ROOT_MOUNT_NAME;
    const condition = fromRoot ? ROOT_SHORTCUTS : '(path = ? OR substr(path, 1, length(?)) = ?)';
    const args = fromRoot ? [] : [row.name, prefix, prefix];
    const shortcuts = this.sql
      .exec<{
        accountId: string;
        path: string;
        starredAt: number | null;
        visitedAt: number | null;
      }>(`SELECT accountId, path, starredAt, visitedAt FROM folder_shortcuts WHERE space = ? AND ${condition}`, row.space, ...args)
      .toArray();
    this.sql.exec(`DELETE FROM folder_shortcuts WHERE space = ? AND ${condition}`, row.space, ...args);
    const reserved = new Set(
      this.listMounts(row.space, true)
        .filter(({ id }) => id !== row.id)
        .map(({ name }) => name),
    );
    for (const shortcut of shortcuts) {
      const rel = fromRoot ? shortcut.path : shortcut.path.slice(prefix.length);
      if (!fromRoot && reserved.has(splitMountPath(rel)?.mountName ?? '')) continue;
      const path = logicalMountPath(name, rel);
      this.sql.exec(
        `INSERT INTO folder_shortcuts (accountId, space, path, starredAt, visitedAt) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (accountId, space, path) DO UPDATE SET
           starredAt = NULLIF(MAX(COALESCE(starredAt, 0), COALESCE(excluded.starredAt, 0)), 0),
           visitedAt = NULLIF(MAX(COALESCE(visitedAt, 0), COALESCE(excluded.visitedAt, 0)), 0)`,
        shortcut.accountId,
        row.space,
        path,
        shortcut.starredAt,
        shortcut.visitedAt,
      );
    }
  }

  private backendView(id: string) {
    const row = this.sql
      .exec<{ id: string; kind: BackendKind; name: string; config: string }>('SELECT id, kind, name, config FROM backends WHERE id = ?', id)
      .toArray()[0];
    if (!row) return null;
    const hasSecret = this.sql.exec('SELECT 1 FROM backend_secrets WHERE backendId = ? LIMIT 1', id).toArray().length > 0;
    const { count: mountCount } = this.sql.exec<{ count: number }>('SELECT COUNT(*) AS count FROM mounts WHERE backendId = ?', id).one();
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      config: JSON.parse(row.config) as BackendConfig,
      hasSecret,
      mountCount,
    };
  }

  private deleteShortcutSubtree(space: 'public' | 'private', mountName: string): void {
    if (mountName === ROOT_MOUNT_NAME) {
      this.sql.exec(`DELETE FROM folder_shortcuts WHERE space = ? AND ${ROOT_SHORTCUTS}`, space);
      return;
    }
    const prefix = `${mountName}/`;
    this.sql.exec(
      `DELETE FROM folder_shortcuts
       WHERE space = ? AND (path = ? OR substr(path, 1, length(?)) = ?)`,
      space,
      mountName,
      prefix,
      prefix,
    );
  }

  private writeBackend<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.backendWrites.then(operation);
    this.backendWrites = next.catch(() => undefined);
    return next;
  }

  private async guarded<T>(operation: () => T | Promise<T>): Promise<{ value: T } | { status: number; error: string; message: string }> {
    try {
      return { value: await operation() };
    } catch (error) {
      if (error instanceof HttpError) return { status: error.status, error: error.code, message: error.message };
      throw error;
    }
  }

  privateFile(ownerId: string, path: string) {
    return this.files.file(ownerId, path);
  }

  getFolderShortcuts(accountId: string) {
    return {
      favorites: this.sql
        .exec<FolderShortcut>(
          'SELECT space, path FROM folder_shortcuts WHERE accountId = ? AND starredAt IS NOT NULL ORDER BY starredAt DESC, path',
          accountId,
        )
        .toArray(),
      recent: this.sql
        .exec<FolderShortcut>(
          'SELECT space, path FROM folder_shortcuts WHERE accountId = ? AND visitedAt IS NOT NULL ORDER BY visitedAt DESC, path',
          accountId,
        )
        .toArray(),
    };
  }

  updateFolderShortcut(accountId: string, { space, path }: FolderShortcut, action: 'favorite' | 'unfavorite' | 'visit' | 'clear-recent') {
    return this.ctx.storage.transactionSync(() => {
      switch (action) {
        case 'favorite': {
          const { total } = this.sql
            .exec<{ total: number }>(
              'SELECT COUNT(*) AS total FROM folder_shortcuts WHERE accountId = ? AND starredAt IS NOT NULL',
              accountId,
            )
            .one();
          const existing = this.sql
            .exec(
              'SELECT 1 FROM folder_shortcuts WHERE accountId = ? AND space = ? AND path = ? AND starredAt IS NOT NULL',
              accountId,
              space,
              path,
            )
            .toArray().length;
          if (total >= 100 && !existing) return false;
          this.sql.exec(
            `INSERT INTO folder_shortcuts (accountId, space, path, starredAt) VALUES (?, ?, ?, ?)
             ON CONFLICT (accountId, space, path) DO UPDATE SET starredAt = excluded.starredAt`,
            accountId,
            space,
            path,
            Date.now(),
          );
          break;
        }
        case 'unfavorite':
          this.sql.exec(
            'UPDATE folder_shortcuts SET starredAt = NULL WHERE accountId = ? AND space = ? AND path = ?',
            accountId,
            space,
            path,
          );
          break;
        case 'visit':
          this.sql.exec(
            `INSERT INTO folder_shortcuts (accountId, space, path, visitedAt) VALUES (?, ?, ?, ?)
             ON CONFLICT (accountId, space, path) DO UPDATE SET visitedAt = excluded.visitedAt`,
            accountId,
            space,
            path,
            Date.now(),
          );
          this.sql.exec(
            `UPDATE folder_shortcuts SET visitedAt = NULL WHERE rowid IN (
               SELECT rowid FROM folder_shortcuts WHERE accountId = ? AND visitedAt IS NOT NULL
               ORDER BY visitedAt DESC, path LIMIT -1 OFFSET 30
             )`,
            accountId,
          );
          break;
        case 'clear-recent':
          this.sql.exec('UPDATE folder_shortcuts SET visitedAt = NULL WHERE accountId = ?', accountId);
          break;
      }
      this.sql.exec('DELETE FROM folder_shortcuts WHERE accountId = ? AND starredAt IS NULL AND visitedAt IS NULL', accountId);
      return true;
    });
  }

  privateUploadTarget(ownerId: string, path: string, key: string, mountId: string, size: number) {
    const file = this.files.file(ownerId, path);
    return {
      file,
      folder: this.files.hasFolder(ownerId, path),
      parentFile: this.files.hasFileAncestor(ownerId, path),
      owner: this.files.objectOwner(ownerId, mountId, key),
      exceedsQuota: size - (file?.size ?? 0) > this.remainingQuota(ownerId),
    };
  }

  movePrivateFiles(ownerId: string, moves: PrivateMove[], mountId: string, prefixRevision: number) {
    return this.files.moveFiles(
      ownerId,
      moves,
      ({ source, destination }, file) => {
        this.sql.exec(
          'UPDATE shares SET path = ? WHERE ownerId = ? AND path = ? AND objectKey = ? AND version = ?',
          destination,
          ownerId,
          source,
          file.objectKey,
          file.version,
        );
      },
      mountId,
      prefixRevision,
    );
  }

  listPrivate(ownerId: string, path: string, after: PrivateCursor | null) {
    return this.files.list(ownerId, path, after);
  }

  browsePrivate(
    ownerId: string,
    path: string,
    options: BrowseOptions,
    after: {
      position: EntryPosition;
      mountRevision: string;
    } | null,
  ) {
    const target = this.locatePath('private', path);
    if (path && !target) return { error: 'MOUNT_NOT_FOUND' as const };
    const mounts = path ? [] : this.listMounts('private', true).filter(({ name }) => name !== ROOT_MOUNT_NAME);
    const namedMounts = mounts.filter(({ enabled }) => enabled).map(({ name }) => name);
    const mount = target?.mount;
    const mountRevision = mount ? `${mount.id}:${mount.prefixRevision}` : '';
    if (after && after.mountRevision !== mountRevision) return { error: 'BAD_CURSOR' as const };
    const result = this.files.browse(
      ownerId,
      mount?.id ?? null,
      target ? catalogMountPath(target.mount.name, target.rel) : '',
      options,
      after?.position ?? null,
      namedMounts,
      mounts.map(({ name }) => name),
    );
    return {
      ...result,
      mountRevision,
      rootMount: !path && mount ? { writable: mount.writable, namedMounts } : undefined,
    };
  }

  searchPrivate(ownerId: string, path: string, query: string, after: string) {
    const target = path ? this.locatePath('private', path) : null;
    if (path && !target) return null;
    const mounts = target ? [target.mount] : this.listMounts('private', true);
    const active = new Set(mounts.filter(({ enabled }) => enabled).map(({ id }) => id));
    const rootId = mounts.find(({ name }) => name === ROOT_MOUNT_NAME)?.id;
    const reserved = new Set(path ? [] : mounts.filter(({ name }) => name !== ROOT_MOUNT_NAME).map(({ name }) => name));
    return this.files.search(
      ownerId,
      target ? catalogMountPath(target.mount.name, target.rel) : '',
      query,
      after,
      (mountId, entryPath) => active.has(mountId) && (mountId !== rootId || !reserved.has(splitMountPath(entryPath)?.mountName ?? '')),
    );
  }

  privateStats(ownerId: string, path: string) {
    return this.files.stats(ownerId, path);
  }

  makePrivateFolder(ownerId: string, path: string, mountId: string, prefixRevision: number) {
    return this.files.makeFolder(ownerId, path, mountId, prefixRevision);
  }

  deletePrivate(ownerId: string, path: string, folder: boolean, mountId: string, prefixRevision: number) {
    return this.files.delete(ownerId, path, folder, mountId, prefixRevision);
  }

  completePrivateUpload(upload: PrivateUpload, uploadId: string, parts: UploadedPart[], prefixRevision: number) {
    return this.files.complete(upload, uploadId, parts, prefixRevision);
  }

  saveChallenge(challenge: string, typ: 'reg' | 'auth', origin: string, expires: number): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM passkey_challenges WHERE expires <= ?', Date.now());
      this.sql.exec(
        `INSERT INTO passkey_challenges (challenge, typ, origin, expires) VALUES (?, ?, ?, ?)
         ON CONFLICT (challenge) DO UPDATE SET typ = excluded.typ, origin = excluded.origin, expires = excluded.expires`,
        challenge,
        typ,
        origin,
        expires,
      );
    });
  }

  consumeChallenge(challenge: string, typ: 'reg' | 'auth', origin: string): boolean {
    return this.ctx.storage.transactionSync(() => {
      const row = this.sql
        .exec<{ typ: string; origin: string; expires: number }>(
          'SELECT typ, origin, expires FROM passkey_challenges WHERE challenge = ?',
          challenge,
        )
        .toArray()[0];
      if (!row || row.typ !== typ || row.origin !== origin || row.expires <= Date.now()) return false;
      this.sql.exec('DELETE FROM passkey_challenges WHERE challenge = ?', challenge);
      return true;
    });
  }

  addSession(id: string, expires: number, accountId: string): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM sessions WHERE expires <= ?', Date.now());
      this.sql.exec('INSERT INTO sessions (id, expires, accountId) VALUES (?, ?, ?)', id, expires, accountId);
    });
  }

  getSessionAccount(id: string, accountId: string): Account | null {
    const row = this.sql
      .exec<AccountRow>(
        `SELECT accounts.id, accounts.username, accounts.role, accounts.password_hash,
              accounts.display_name, accounts.status, accounts.last_login_at,
              accounts.must_change_password, accounts.created_at, accounts.quota_bytes
       FROM sessions JOIN accounts ON accounts.id = sessions.accountId
       WHERE sessions.id = ? AND sessions.accountId = ? AND sessions.expires > ?
         AND accounts.status = 'active'`,
        id,
        accountId,
        Date.now(),
      )
      .toArray()[0];
    return row ? this.accountFromRow(row) : null;
  }

  revokeSession(id: string): void {
    this.sql.exec('DELETE FROM sessions WHERE id = ?', id);
  }

  async cleanup(now = Date.now()): Promise<void> {
    const retentionCutoff = now - 30 * 86_400_000;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM sessions WHERE expires <= ?', now);
      this.sql.exec('DELETE FROM passkey_challenges WHERE expires <= ?', now);
      this.sql.exec('DELETE FROM shares WHERE expiresAt <= ? OR (revoked = 1 AND createdAt <= ?)', retentionCutoff, retentionCutoff);
      this.sql.exec('DELETE FROM folder_shortcuts WHERE starredAt IS NULL AND visitedAt IS NULL');
    });
    await this.files.runExclusive(() => this.files.cleanup());
  }

  createShare(
    ownerId: string,
    path: string,
    version: string,
    days: number,
    createdBy: string,
    objectKey: string | null,
    mountId: string,
    id = crypto.randomUUID(),
    passwordProof: string | null = null,
  ): ShareRecord | null {
    if (objectKey !== null) {
      const file = this.files.file(ownerId, path);
      if (file?.objectKey !== objectKey || file.version !== version) return null;
    }
    const createdAt = Date.now();
    const expiresAt = createdAt + days * 86_400_000;
    this.sql.exec(
      `INSERT INTO shares (id, ownerId, path, objectKey, mountId, version, createdAt, createdBy, expiresAt, revoked, passwordProof)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      id,
      ownerId,
      path,
      objectKey,
      mountId,
      version,
      createdAt,
      createdBy,
      expiresAt,
      passwordProof,
    );
    return { id, ownerId, path, objectKey, mountId, version, createdAt, createdBy, expiresAt, revoked: 0, passwordProof, views: 0 };
  }

  getShare(id: string): ShareRecord | null {
    return (
      this.sql
        .exec<ShareRecord>(
          `SELECT shares.*, accounts.username AS ownerUsername FROM shares
       JOIN private_entries AS file
         ON file.ownerId = shares.ownerId AND file.path = shares.path AND file.type = 'file'
         AND file.objectKey = shares.objectKey AND file.version = shares.version
         AND file.mountId = shares.mountId
       JOIN accounts ON accounts.id = shares.ownerId AND accounts.status = 'active'
       WHERE shares.id = ?`,
          id,
        )
        .toArray()[0] ?? null
    );
  }

  shareOwner(id: string): string | null {
    return this.sql.exec<{ ownerId: string }>('SELECT ownerId FROM shares WHERE id = ?', id).toArray()[0]?.ownerId ?? null;
  }

  recordShareView(id: string): void {
    this.sql.exec('UPDATE shares SET views = views + 1 WHERE id = ? AND revoked = 0 AND expiresAt > ?', id, Date.now());
  }

  listShares(before: number | null, ownerId?: string): { shares: ShareRecord[]; cursor: number | null } {
    const rows = this.sql
      .exec<ShareRecord & { seq: number }>(
        `SELECT shares.*, accounts.username AS ownerUsername, accounts.status AS ownerStatus FROM shares
       JOIN accounts ON accounts.id = shares.ownerId
       WHERE shares.seq < ? ${ownerId ? 'AND shares.ownerId = ?' : ''}
       ORDER BY shares.seq DESC LIMIT 21`,
        ...(ownerId ? [before ?? Number.MAX_SAFE_INTEGER, ownerId] : [before ?? Number.MAX_SAFE_INTEGER]),
      )
      .toArray();
    const page = rows.slice(0, 20);
    return { shares: page.map(({ seq: _seq, ...share }) => share), cursor: rows.length > 20 ? page[19].seq : null };
  }

  revokeShare(id: string, ownerId?: string): boolean {
    const { rowsWritten } = ownerId
      ? this.sql.exec('UPDATE shares SET revoked = 1 WHERE id = ? AND ownerId = ?', id, ownerId)
      : this.sql.exec('UPDATE shares SET revoked = 1 WHERE id = ?', id);
    return rowsWritten > 0;
  }
}

export function driveState(env: Env) {
  return env.DRIVE_STATE.getByName('owner');
}

function mountRecord(row: MountRow): MountRecord {
  return {
    id: row.id,
    space: row.space,
    name: row.name,
    backendId: row.backendId,
    rootPrefix: row.rootPrefix,
    prefixRevision: row.prefixRevision,
    writable: Boolean(row.writable),
    enabled: Boolean(row.enabled),
    sortOrder: row.sortOrder,
  };
}

function resolvedMount(row: MountRow): ResolvedMount {
  return { ...mountRecord(row), kind: row.kind, config: JSON.parse(row.config) };
}

function backendIdentity(kind: BackendKind, config: BackendConfig): string {
  if (kind === 'r2') return `r2:${config.binding ?? ''}`;
  return `s3:${config.endpoint ?? ''}:${config.bucket ?? ''}`;
}

function backendKind(value: BackendKind): BackendKind {
  if (value !== 'r2' && value !== 's3') throw new HttpError(400, 'BAD_BACKEND_CONFIG', '不支持的存储后端类型。');
  return value;
}

function backendName(value: string): string {
  const name = String(value ?? '').trim();
  if (!name || name.length > 80) throw new HttpError(400, 'BAD_BACKEND_CONFIG', '后端名称不能为空且不能超过 80 个字符。');
  return name;
}

function backendConfig(kind: BackendKind, input: BackendConfig): BackendConfig {
  if (kind === 'r2') {
    const binding = input?.binding;
    if (binding !== 'BUCKET' && binding !== 'PRIVATE_BUCKET') {
      throw new HttpError(400, 'BAD_BACKEND_CONFIG', 'R2 后端必须指定 BUCKET 或 PRIVATE_BUCKET。');
    }
    return { binding };
  }
  const endpoint = String(input?.endpoint ?? '')
    .trim()
    .replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '端点必须是有效的 URL。');
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '端点必须使用 HTTPS（本地开发可用 localhost/127.0.0.1）。');
  }
  const region = String(input?.region ?? '').trim();
  if (!region || region.length > 64) throw new HttpError(400, 'BAD_BACKEND_CONFIG', '区域不能为空。');
  const bucket = String(input?.bucket ?? '').trim();
  if (!/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/i.test(bucket)) {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '桶名称无效。');
  }
  const addressingMode = input?.addressingMode;
  if (addressingMode !== 'path' && addressingMode !== 'virtual-host') {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '寻址方式必须是 path 或 virtual-host。');
  }
  return {
    endpoint,
    region,
    bucket,
    addressingMode,
    ...(typeof input.signPayload === 'boolean' ? { signPayload: input.signPayload } : {}),
  };
}

function backendConnectionChanged(kind: BackendKind, before: BackendConfig, after: BackendConfig): boolean {
  if (kind === 'r2') return before.binding !== after.binding;
  return (
    before.endpoint !== after.endpoint ||
    before.region !== after.region ||
    before.bucket !== after.bucket ||
    before.addressingMode !== after.addressingMode
  );
}

function s3Credentials(input: S3Credentials): S3Credentials {
  const accessKeyId = String(input?.accessKeyId ?? '').trim();
  const secretAccessKey = String(input?.secretAccessKey ?? '');
  const sessionToken = String(input?.sessionToken ?? '').trim();
  if (!accessKeyId || accessKeyId.length > 256 || !secretAccessKey || secretAccessKey.length > 512) {
    throw new HttpError(400, 'BAD_BACKEND_CONFIG', '访问密钥不完整。');
  }
  return { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
}

function mountName(value: string): string {
  const name = String(value ?? '').trim();
  if (name === ROOT_MOUNT_NAME) return name;
  if (!name || name.length > 64 || name === '.' || name === '..') {
    throw new HttpError(400, 'BAD_MOUNT_NAME', '挂载名无效。');
  }
  if (/[/\\\u0000-\u001f]/.test(name)) throw new HttpError(400, 'BAD_MOUNT_NAME', '挂载名可为 /，其他名称不能包含斜杠或控制字符。');
  return name;
}

function mountPrefix(value: string): string {
  const prefix = normalizeRel(String(value ?? '').replace(/^\/+/, ''));
  return prefix ? `${prefix}/` : '';
}
