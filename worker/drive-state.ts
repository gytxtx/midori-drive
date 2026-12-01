import { DurableObject } from 'cloudflare:workers';
import type { AccountRole } from '../shared/access';
import { DEFAULT_DOWNLOAD_SETTINGS, type DownloadSettings, type RestoreTrashInput, type TrashPage } from '../shared/api';
import type { BrowseOptions, EntryPosition } from '../shared/browse';
import { type Account, type AccountStatus, type AccountWithSecret, ADMIN_ACCOUNT_ID, addAccountColumn } from './accounts';
import { decryptBackendSecret, encryptBackendSecret } from './backend-secrets';
import type { S3Credentials } from './backends/s3';
import type { StorageBackend, UploadedPart } from './backends/types';
import { bytesToHex, sha256, signJson, verifyJson } from './crypto';
import { HttpError } from './http';
import { encoder } from './limits';
import {
  type BackendConfig,
  type BackendKind,
  type BackendRecord,
  backendFor,
  catalogMountPath,
  ensurePrefix,
  LEGACY_PRIVATE_MOUNT_ID,
  logicalCatalogPath,
  logicalMountPath,
  type MountInput,
  type MountRecord,
  mountKeyPrefix,
  type ResolvedMount,
  ROOT_MOUNT_NAME,
  splitMountPath,
} from './mounts';
import { baseName, keyFor, normalizeRel, parentRel } from './paths';
import { PrivateCatalog, type PrivateCursor, type PrivateDirectoryMove, type PrivateMove, type PrivateUpload } from './private-catalog';
import { ensureColumn } from './sql';
import {
  backendConfig,
  backendConnectionChanged,
  backendIdentity,
  backendKind,
  backendName,
  mountName,
  mountPrefix,
  s3Credentials,
} from './storage-validation';
import type { Env } from './types';
import { type NewUploadSession, type UploadSession, UploadSessions, type UploadWorkResult } from './upload-sessions';
import type { StoredCredential } from './webauthn';

export type ShareRecord = {
  id: string;
  ownerId: string;
  path: string;
  objectKey: string | null;
  directoryId: string | null;
  directoryPath?: string | null;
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
  UNION ALL SELECT ownerId, size FROM private_inactive_entries WHERE type = 'file'
  UNION ALL SELECT ownerId, size FROM private_trash`;
const SHARE_DIRECTORY_JOIN = `LEFT JOIN private_entries AS directory
  ON shares.directoryId IS NOT NULL AND directory.ownerId = shares.ownerId AND directory.mountId = shares.mountId
  AND directory.directoryId = shares.directoryId AND directory.type = 'folder'`;

/**
 * F-15: a private browse cursor at the space root spans every named mount, not
 * one mount. Bind the signed cursor to a digest of that set so adding,
 * enabling, disabling or re-pointing a mount invalidates the cursor instead of
 * silently duplicating or skipping entries.
 */
async function privateMountSetRevision(mounts: ResolvedMount[]): Promise<string> {
  const summary = mounts
    .map(({ id, name, enabled, prefixRevision }) => [id, name, enabled, prefixRevision] as const)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return bytesToHex(await sha256(encoder.encode(JSON.stringify(summary))));
}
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
export type MountRenameIntent = { seq: number; mountId: string; oldName: string; newName: string };
const ROOT_SHORTCUTS = `path <> '' AND NOT EXISTS (
  SELECT 1 FROM mounts WHERE mounts.space = folder_shortcuts.space
  AND mounts.name = substr(folder_shortcuts.path, 1, instr(folder_shortcuts.path || '/', '/') - 1)
)`;
const MERGE_SHORTCUT_TIMESTAMPS = `ON CONFLICT (accountId, space, path) DO UPDATE SET
  starredAt = NULLIF(MAX(COALESCE(starredAt, 0), COALESCE(excluded.starredAt, 0)), 0),
  visitedAt = NULLIF(MAX(COALESCE(visitedAt, 0), COALESCE(excluded.visitedAt, 0)), 0)`;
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

export class DriveState extends DurableObject<Env> {
  private readonly files: PrivateCatalog;
  private readonly uploads: UploadSessions;
  private backendWrites: Promise<unknown> = Promise.resolve();

  private get sql() {
    return this.ctx.storage.sql;
  }

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.uploads = new UploadSessions(ctx.storage);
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
    // The constructor only fills missing hashes; login migrates legacy administrator hashes.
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
    this.sql.exec(`CREATE TABLE IF NOT EXISTS webauthn_credentials (
      id TEXT PRIMARY KEY, accountId TEXT NOT NULL, publicKey TEXT NOT NULL,
      signCount INTEGER NOT NULL, credential TEXT NOT NULL
    )`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS webauthn_credentials_account ON webauthn_credentials (accountId, id)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS webauthn_migration (
      id INTEGER PRIMARY KEY CHECK (id = 1), completedAt INTEGER NOT NULL
    )`);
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
    if (!shareColumns.has('directoryId')) this.sql.exec('ALTER TABLE shares ADD COLUMN directoryId TEXT');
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
    // Rename intents are committed with the catalog rewrite and drained by
    // PublishQueue.alarm(); a lost cross-DO call only delays the job path rewrite.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS mount_rename_pending (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, mountId TEXT NOT NULL,
      oldName TEXT NOT NULL, newName TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0, createdAt INTEGER NOT NULL
    )`);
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
  }

  findUploadSession(resumeKey: string) {
    const session = this.uploads.find(resumeKey, Date.now());
    return this.currentUploadDirectory(session?.target.privateUpload) ? session : null;
  }

  getDownloadSettings(): DownloadSettings {
    return this.ctx.storage.kv.get<DownloadSettings>('download-settings') ?? DEFAULT_DOWNLOAD_SETTINGS;
  }

  setDownloadSettings(settings: DownloadSettings): DownloadSettings {
    this.ctx.storage.kv.put('download-settings', settings);
    return settings;
  }

  private currentUploadDirectory(upload: Omit<PrivateUpload, 'objectKey'> | undefined): boolean {
    return !upload || this.files.uploadDirectoryRevision(upload.ownerId, upload.mountId, upload.path) === (upload.directoryRevision ?? 0);
  }

  createUploadSession(input: NewUploadSession, mountName: string) {
    const mount = this.mountById(input.target.m);
    if (
      !mount?.enabled ||
      !mount.writable ||
      mount.backendId !== input.backendId ||
      mount.name !== mountName ||
      mount.prefixRevision !== input.target.prefixRevision ||
      !this.currentUploadDirectory(input.target.privateUpload)
    )
      return null;
    return this.uploads.create(input);
  }

  getUploadSession(id: string) {
    return this.uploads.get(id);
  }

  uploadParts(id: string) {
    return this.uploads.parts(id);
  }

  uploadProgress(id: string) {
    const session = this.uploads.get(id);
    if (!session || session.status === 'canceling' || session.status === 'handoff_pending' || session.target.exp * 1000 <= Date.now()) {
      return null;
    }
    return { status: session.status, parts: session.status === 'active' ? this.uploads.parts(id) : [] };
  }

  claimUploadWork(id: string, partNumber: number, allowExpired = false) {
    return this.uploads.claim(id, partNumber, allowExpired);
  }

  releaseUploadWork(id: string, partNumber: number, claimId: string, result?: UploadWorkResult) {
    return this.uploads.release(id, partNumber, claimId, result);
  }

  abortUploadSession(id: string, space: MountRecord['space'], accountId: string) {
    const session = this.uploads.get(id);
    if (session?.target.space !== space || session.target.accountId !== accountId) return 'missing' as const;
    return this.uploads.abort(session, (input) => this.abortStoredUpload(input));
  }

  private async abortStoredUpload(session: UploadSession): Promise<void> {
    // Use the original backend and key even if the mount was removed or switched prefixes.
    const backend = this.backendView(session.backendId);
    if (!backend) throw new HttpError(503, 'BACKEND_UNAVAILABLE');
    const credentials = backend.kind === 's3' ? ((await this.backendCredentials(backend.id)) ?? undefined) : undefined;
    await backendFor(this.env, backend, credentials).abortMultipart(session.target.k, session.target.u);
  }

  /**
   * Aborts a multipart upload by backend id. PublishQueue owns the durable abort
   * queue, so this lookup has to survive the mount that created the upload.
   * Terminal statuses are returned instead of thrown: retrying an abort for a
   * backend that no longer exists (or whose key is gone) can never succeed.
   */
  async abortMultipartOnBackend(backendId: string, objectKey: string, uploadId: string): Promise<'OK' | 'GONE' | 'INVALID'> {
    const backend = this.backendView(backendId);
    if (!backend) return 'GONE';
    let credentials: S3Credentials | undefined;
    if (backend.kind === 's3') {
      try {
        credentials = (await this.backendCredentials(backend.id)) ?? undefined;
      } catch (error) {
        if (error instanceof HttpError && error.code === 'BACKEND_SECRET_INVALID') return 'INVALID';
        throw error;
      }
      if (!credentials) return 'INVALID';
    }
    await backendFor(this.env, backend, credentials).abortMultipart(objectKey, uploadId);
    return 'OK';
  }

  /**
   * Last resort for an upload session that will no longer be retried: move the
   * multipart upload to the publish queue so it keeps backing off without
   * blocking `deleteBackend()` forever.
   */
  private async handOffUploadAbort(session: UploadSession): Promise<void> {
    await this.env.PUBLISH_QUEUE.getByName('public').queueMultipartAbort(
      session.backendId,
      session.target.m,
      session.target.k,
      session.target.u,
    );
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

  async accountUsage(ownerId: string): Promise<AccountUsage> {
    await this.files.recoverBeforeRead(ownerId);
    return this.indexedUsage(ownerId);
  }

  private indexedUsage(ownerId: string): AccountUsage {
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
    return quotaBytes === null ? Infinity : Math.max(0, quotaBytes - this.indexedUsage(ownerId).bytes);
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
    // keyVersion identifies the envelope format, not the STORAGE_SECRET value.
    // Rotating STORAGE_SECRET therefore invalidates every stored envelope until
    // each S3 backend's credentials are re-entered (see backend-secrets.ts).
    if (row.keyVersion !== 1) {
      throw new HttpError(503, 'BACKEND_SECRET_INVALID', '存储凭证版本不受支持，请重新录入该后端的凭证。');
    }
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
          if (
            this.uploads.hasActiveForBackend(id) &&
            (input.credentials === null || backendConnectionChanged(existing.kind, existing.config, config))
          ) {
            throw new HttpError(409, 'BACKEND_IN_USE', '该后端仍有未完成的上传。');
          }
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

  async deleteBackend(id: string): Promise<'OK' | 'IN_USE' | 'TRASH_IN_USE' | 'NOT_FOUND'> {
    return this.files.runExclusive(() =>
      this.ctx.storage.transactionSync(() => {
        if (!this.backendView(id)) return 'NOT_FOUND';
        const mounts = this.sql
          .exec<{ id: string; space: 'public' | 'private'; name: string; enabled: number }>(
            'SELECT id, space, name, enabled FROM mounts WHERE backendId = ?',
            id,
          )
          .toArray();
        if (mounts.some((mount) => mount.enabled) || this.uploads.hasActiveForBackend(id)) return 'IN_USE';
        if (
          this.sql
            .exec('SELECT 1 FROM private_trash JOIN mounts ON mounts.id = private_trash.mountId WHERE mounts.backendId = ? LIMIT 1', id)
            .toArray().length
        ) {
          return 'TRASH_IN_USE' as const;
        }
        for (const mount of mounts) this.deleteMountRecord(mount.id, mount);
        this.deleteBackendRecord(id);
        return 'OK';
      }),
    );
  }

  private deleteMountRecord(id: string, mount?: Pick<MountRecord, 'space' | 'name'>): void {
    this.sql.exec('DELETE FROM private_entries WHERE mountId = ?', id);
    this.sql.exec('DELETE FROM private_inactive_entries WHERE mountId = ?', id);
    this.sql.exec('DELETE FROM private_directory_moves WHERE mountId = ?', id);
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
       WHERE (? IS NULL OR mounts.id <> ?)
       UNION SELECT private_trash.rootPrefix, backends.kind, backends.config
       FROM private_trash JOIN mounts ON mounts.id = private_trash.mountId JOIN backends ON backends.id = mounts.backendId
       WHERE (? IS NULL OR mounts.id <> ?)`,
        excludeId ?? null,
        excludeId ?? null,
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
           UNION ALL SELECT 1 FROM private_trash WHERE mountId = ?
           LIMIT 1`,
                id,
                id,
                id,
                id,
                id,
              )
              .toArray().length > 0;
          if (!hasData) {
            // No catalog rows means no file survives, so shares for this mount
            // are already dead. Use the same cascade as deleteBackend() instead
            // of dropping only the mounts row, which used to leave share rows
            // behind and show them as `invalid` forever.
            this.ctx.storage.transactionSync(() => this.deleteMountRecord(id, row));
            return 'OK';
          }
        } else {
          try {
            const backend = await this.backendForMountId(id);
            const probe = await backend.list({ prefix: row.rootPrefix, limit: 1 });
            if (!probe.objects.length && !probe.prefixes.length) {
              this.ctx.storage.transactionSync(() => this.deleteMountRecord(id, row));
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
          if (name !== row.name) {
            this.renameMountPaths(row, name);
            this.sql.exec(
              'INSERT INTO mount_rename_pending (mountId, oldName, newName, createdAt) VALUES (?, ?, ?, ?)',
              id,
              row.name,
              name,
              Date.now(),
            );
          }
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
          // Best-effort wakeup; the intent above survives if this RPC is lost.
          await this.env.PUBLISH_QUEUE.getByName('public')
            .wakeMountRenames()
            .catch(() => undefined);
        }
        return updated;
      }),
    );
  }

  /** Rename intents still waiting for the publish queue to rewrite in-flight jobs. */
  pendingMountRenames(limit: number): MountRenameIntent[] {
    return this.sql
      .exec<MountRenameIntent>('SELECT seq, mountId, oldName, newName FROM mount_rename_pending ORDER BY seq LIMIT ?', limit)
      .toArray();
  }

  completeMountRename(seq: number): void {
    this.sql.exec('DELETE FROM mount_rename_pending WHERE seq = ?', seq);
  }

  failMountRename(seq: number): void {
    this.sql.exec('UPDATE mount_rename_pending SET attempts = attempts + 1 WHERE seq = ?', seq);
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
    this.renameShortcuts(row, name);
  }

  /**
   * Rewrites shortcuts after a mount rename. Rows are merged at the destination
   * with INSERT ... ON CONFLICT so an existing shortcut cannot abort the rename;
   * collapsing into the root mount also drops shortcuts that another named mount
   * has taken over.
   */
  private renameShortcuts(row: ResolvedMount, name: string): void {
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
    // Only a rename into the root mount can expose a path whose first segment is
    // owned by another named mount; named targets keep their own namespace.
    const reserved =
      !fromRoot && name === ROOT_MOUNT_NAME
        ? new Set(
            this.listMounts(row.space, true)
              .filter(({ id }) => id !== row.id)
              .map(({ name: mountName }) => mountName),
          )
        : null;
    for (const shortcut of shortcuts) {
      const rel = fromRoot ? shortcut.path : shortcut.path.slice(prefix.length);
      if (reserved?.has(splitMountPath(rel)?.mountName ?? '')) continue;
      this.sql.exec(
        `INSERT INTO folder_shortcuts (accountId, space, path, starredAt, visitedAt) VALUES (?, ?, ?, ?, ?)
         ${MERGE_SHORTCUT_TIMESTAMPS}`,
        shortcut.accountId,
        row.space,
        logicalMountPath(name, rel),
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

  async privateFile(ownerId: string, path: string) {
    await this.files.recoverBeforeRead(ownerId);
    return this.files.file(ownerId, path);
  }

  /** Current catalog path of a private object, scoped to its owner and mount. */
  async privateObjectPath(ownerId: string, mountId: string, objectKey: string) {
    await this.files.recoverBeforeRead(ownerId);
    return this.files.objectOwner(ownerId, mountId, objectKey);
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

  async privateUploadTarget(ownerId: string, path: string, key: string, mountId: string, size: number) {
    await this.files.recoverBeforeRead(ownerId);
    const file = this.files.file(ownerId, path);
    return {
      file,
      folder: this.files.hasFolder(ownerId, path),
      parentFile: this.files.hasFileAncestor(ownerId, path),
      owner: this.files.objectOwner(ownerId, mountId, key),
      inTrash: this.files.trashReservesKey(mountId, key),
      exceedsQuota: size - (file?.size ?? 0) > this.remainingQuota(ownerId),
      directoryRevision: this.files.uploadDirectoryRevision(ownerId, mountId, path),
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

  movePrivateDirectory(ownerId: string, move: PrivateDirectoryMove, mountId: string, prefixRevision: number) {
    const { source, destination } = move;
    return this.files.moveDirectory(ownerId, move, mountId, prefixRevision, () => {
      const oldPath = logicalCatalogPath(source);
      const newPath = logicalCatalogPath(destination);
      // Recheck both paths after queued mount changes, including newly reserved names under the root mount.
      if (this.locatePath('private', oldPath)?.mount.id !== mountId || this.locatePath('private', newPath)?.mount.id !== mountId) {
        return false;
      }
      this.sql.exec(
        `UPDATE shares SET path = ? || substr(path, length(?) + 1)
         WHERE ownerId = ? AND mountId = ? AND path >= ? AND path < ?
           AND EXISTS (SELECT 1 FROM private_entries AS file
             WHERE file.ownerId = shares.ownerId AND file.mountId = shares.mountId AND file.path = shares.path
               AND file.type = 'file' AND file.objectKey = shares.objectKey AND file.version = shares.version)`,
        destination,
        source,
        ownerId,
        mountId,
        `${source}/`,
        `${source}0`,
      );
      const subtree = "accountId = ? AND space = 'private' AND (path = ? OR (path >= ? AND path < ?))";
      const args = [ownerId, oldPath, `${oldPath}/`, `${oldPath}0`];
      this.sql.exec(
        `INSERT INTO folder_shortcuts (accountId, space, path, starredAt, visitedAt)
         SELECT accountId, space, ? || substr(path, length(?) + 1), starredAt, visitedAt FROM folder_shortcuts WHERE ${subtree}
         ${MERGE_SHORTCUT_TIMESTAMPS}`,
        newPath,
        oldPath,
        ...args,
      );
      this.sql.exec(`DELETE FROM folder_shortcuts WHERE ${subtree}`, ...args);
      return true;
    });
  }

  async listPrivate(ownerId: string, path: string, after: PrivateCursor | null) {
    await this.files.recoverBeforeRead(ownerId);
    if (this.files.isFileOnly(ownerId, path)) return { error: 'NOT_A_DIRECTORY' as const };
    return this.files.list(ownerId, path, after);
  }

  async browsePrivate(
    ownerId: string,
    path: string,
    options: BrowseOptions,
    after: {
      position: EntryPosition;
      mountRevision: string;
    } | null,
  ) {
    await this.files.recoverBeforeRead(ownerId);
    const target = this.locatePath('private', path);
    if (path && !target) return { error: 'MOUNT_NOT_FOUND' as const };
    const catalogPath = target ? catalogMountPath(target.mount.name, target.rel) : '';
    if (target?.rel && this.files.isFileOnly(ownerId, catalogPath)) return { error: 'NOT_A_DIRECTORY' as const };
    const allMounts = path ? [] : this.listMounts('private', true);
    const mounts = allMounts.filter(({ name }) => name !== ROOT_MOUNT_NAME);
    const namedMounts = mounts.filter(({ enabled }) => enabled).map(({ name }) => name);
    const mount = target?.mount;
    // A directory cursor is bound to its single mount; the root cursor is bound
    // to the whole accessible mount set (empty at nested paths).
    const mountRevision = path ? (mount ? `${mount.id}:${mount.prefixRevision}` : '') : await privateMountSetRevision(allMounts);
    if (after && after.mountRevision !== mountRevision) return { error: 'BAD_CURSOR' as const };
    const result = this.files.browse(
      ownerId,
      mount?.id ?? null,
      catalogPath,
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

  async searchPrivate(ownerId: string, path: string, query: string, after: string) {
    await this.files.recoverBeforeRead(ownerId);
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

  async privateStats(ownerId: string, path: string) {
    await this.files.recoverBeforeRead(ownerId);
    return this.files.stats(ownerId, path);
  }

  makePrivateFolder(ownerId: string, path: string, mountId: string, prefixRevision: number) {
    return this.files.makeFolder(ownerId, path, mountId, prefixRevision);
  }

  deletePrivate(ownerId: string, path: string, folder: boolean, mountId: string, prefixRevision: number) {
    return this.files.delete(ownerId, path, folder, mountId, prefixRevision, (file) => {
      const mount = this.mountById(mountId);
      if (!mount || this.locatePath('private', logicalCatalogPath(path))?.mount.id !== mountId) {
        throw new HttpError(409, 'DESTINATION_CHANGED');
      }
      this.sql.exec(
        'UPDATE shares SET revoked = 1 WHERE ownerId = ? AND mountId = ? AND objectKey = ? AND version = ?',
        ownerId,
        mountId,
        file.objectKey,
        file.version,
      );
      return mount.rootPrefix;
    });
  }

  listPrivateTrash(ownerId: string, before: number | null): Omit<TrashPage, 'owner'> {
    const { items, ...page } = this.files.listTrash(ownerId, before);
    const mounts = new Map(this.listMounts('private', true).map((mount) => [mount.id, mount]));
    return {
      ...page,
      items: items.map(({ id, mountId, rootPrefix, path, size, deletedAt, expiresAt }) => {
        const mount = mounts.get(mountId);
        return {
          id,
          path: logicalMountPath(mount?.name ?? ROOT_MOUNT_NAME, path),
          size,
          deletedAt,
          expiresAt,
          canRestore: Boolean(mount?.enabled && mount.writable && mount.rootPrefix === rootPrefix),
        };
      }),
    };
  }

  restorePrivateTrash(ownerId: string, id: string, input: RestoreTrashInput) {
    return this.files.restoreTrash(ownerId, id, ({ mountId, rootPrefix, path }) => {
      const mount = this.mountById(mountId);
      if (!mount?.enabled || mount.rootPrefix !== rootPrefix) throw new HttpError(409, 'TRASH_MOUNT_UNAVAILABLE');
      if (!mount.writable) throw new HttpError(403, 'MOUNT_READ_ONLY');
      const owner = this.getAccount(ownerId);
      if (!owner) throw new HttpError(404, 'ACCOUNT_NOT_FOUND');
      const folder = input.folder ?? parentRel(logicalMountPath(mount.name, path));
      const name = input.name ?? baseName(path);
      const destination = folder ? `${folder}/${name}` : name;
      const target = this.locatePath('private', destination);
      if (target?.mount.id !== mountId || !target.rel) throw new HttpError(409, 'TRASH_RESTORE_MOUNT');
      keyFor(mountKeyPrefix(mount, owner.username), target.rel);
      return catalogMountPath(mount.name, target.rel);
    });
  }

  clearPrivateTrash(ownerId: string) {
    return this.files.clearTrash(ownerId);
  }

  completePrivateUpload(upload: PrivateUpload, uploadId: string, parts: UploadedPart[], prefixRevision: number) {
    return this.files.complete(upload, uploadId, parts, prefixRevision);
  }

  async ensurePasskeyMigration(): Promise<void> {
    if (this.sql.exec('SELECT 1 FROM webauthn_migration WHERE id = 1').toArray().length) return;

    const owners = new Map<string, string>();
    const accountIds = this.sql
      .exec<{ id: string }>('SELECT id FROM accounts ORDER BY id')
      .toArray()
      .map(({ id }) => id);
    const indexes: Array<{ key: string; accountId: string }> = [{ key: 'passkeys:index', accountId: ADMIN_ACCOUNT_ID }];
    for (const accountId of accountIds) indexes.push({ key: `passkeys:index:${accountId}`, accountId });
    for (const { key, accountId } of indexes) {
      const ids = (await this.env.AUTH.get(key, { type: 'json', cacheTtl: 30 })) as string[] | null;
      if (Array.isArray(ids)) for (const id of ids) owners.set(id, accountId);
    }

    let cursor: string | undefined;
    do {
      const page = await this.env.AUTH.list({ prefix: 'passkey:', cursor });
      for (const { name } of page.keys) {
        if (!name.startsWith('passkey:')) continue;
        const id = name.slice('passkey:'.length);
        const stored = (await this.env.AUTH.get(name, { type: 'json', cacheTtl: 30 })) as StoredCredential | null;
        if (!stored || typeof stored.id !== 'string' || !stored.jwk || !Number.isFinite(stored.alg)) continue;
        const credential = { ...stored, id, accountId: stored.accountId ?? owners.get(id) ?? ADMIN_ACCOUNT_ID };
        this.insertPasskey(credential);
      }
      cursor = page.list_complete ? undefined : page.cursor;
    } while (cursor);

    this.sql.exec('INSERT INTO webauthn_migration (id, completedAt) VALUES (1, ?) ON CONFLICT (id) DO NOTHING', Date.now());
  }

  private insertPasskey(credential: StoredCredential): boolean {
    const { rowsWritten } = this.sql.exec(
      `INSERT INTO webauthn_credentials (id, accountId, publicKey, signCount, credential)
       VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
      credential.id,
      credential.accountId,
      JSON.stringify(credential.jwk),
      credential.signCount,
      JSON.stringify(credential),
    );
    return rowsWritten > 0;
  }

  async listPasskeys(accountId: string): Promise<StoredCredential[]> {
    await this.ensurePasskeyMigration();
    return this.sql
      .exec<{ credential: string }>('SELECT credential FROM webauthn_credentials WHERE accountId = ? ORDER BY id', accountId)
      .toArray()
      .map(({ credential }) => JSON.parse(credential) as StoredCredential);
  }

  async getPasskey(id: string): Promise<StoredCredential | null> {
    await this.ensurePasskeyMigration();
    const row = this.sql.exec<{ credential: string }>('SELECT credential FROM webauthn_credentials WHERE id = ?', id).toArray()[0];
    return row ? (JSON.parse(row.credential) as StoredCredential) : null;
  }

  async savePasskey(credential: StoredCredential): Promise<boolean> {
    await this.ensurePasskeyMigration();
    return this.ctx.storage.transactionSync(() => this.insertPasskey(credential));
  }

  async deletePasskey(accountId: string, id: string): Promise<boolean> {
    await this.ensurePasskeyMigration();
    return this.ctx.storage.transactionSync(() => {
      const { rowsWritten } = this.sql.exec('DELETE FROM webauthn_credentials WHERE id = ? AND accountId = ?', id, accountId);
      return rowsWritten > 0;
    });
  }

  async clearPasskeys(accountId: string): Promise<void> {
    await this.ensurePasskeyMigration();
    this.sql.exec('DELETE FROM webauthn_credentials WHERE accountId = ?', accountId);
  }

  async updatePasskeyCounter(id: string, accountId: string, publicKey: StoredCredential['jwk'], signCount: number): Promise<void> {
    await this.ensurePasskeyMigration();
    const row = this.sql.exec<{ credential: string }>('SELECT credential FROM webauthn_credentials WHERE id = ?', id).toArray()[0];
    if (!row) return;
    const credential = JSON.parse(row.credential) as StoredCredential;
    if (credential.accountId !== accountId || JSON.stringify(credential.jwk) !== JSON.stringify(publicKey)) return;
    credential.signCount = signCount;
    this.sql.exec(
      'UPDATE webauthn_credentials SET signCount = ?, credential = ? WHERE id = ? AND accountId = ? AND publicKey = ?',
      signCount,
      JSON.stringify(credential),
      id,
      accountId,
      JSON.stringify(publicKey),
    );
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

  async cleanup(now = Date.now()): Promise<number> {
    const retentionCutoff = now - 30 * 86_400_000;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM sessions WHERE expires <= ?', now);
      this.sql.exec('DELETE FROM passkey_challenges WHERE expires <= ?', now);
      this.sql.exec('DELETE FROM shares WHERE expiresAt <= ? OR (revoked = 1 AND createdAt <= ?)', retentionCutoff, retentionCutoff);
      this.sql.exec('DELETE FROM folder_shortcuts WHERE starredAt IS NULL AND visitedAt IS NULL');
    });
    const [, cleaned] = await Promise.all([
      this.files.maintain(now),
      this.uploads.cleanup(
        now,
        (session) => this.abortStoredUpload(session),
        (session) => this.handOffUploadAbort(session),
      ),
    ]);
    return cleaned;
  }

  async createShare(
    ownerId: string,
    path: string,
    version: string,
    days: number,
    createdBy: string,
    objectKey: string | null,
    mountId: string,
    id = crypto.randomUUID(),
    passwordProof: string | null = null,
  ): Promise<ShareRecord | null> {
    if (objectKey !== null) {
      await this.files.recoverBeforeRead(ownerId);
      const file = this.files.file(ownerId, path);
      if (file?.objectKey !== objectKey || file.version !== version || file.mountId !== mountId) return null;
    }
    return this.insertShare({ id, ownerId, path, objectKey, directoryId: null, mountId, version, createdBy, passwordProof }, days);
  }

  createDirectoryShare(ownerId: string, logicalPath: string, days: number, id: string, passwordProof: string | null) {
    return this.files.runExclusive(async () => {
      await this.files.recover();
      return this.ctx.storage.transactionSync(() => {
        const target = this.locatePath('private', logicalPath);
        if (!target?.rel) return null;
        const { mount, rel } = target;
        const path = catalogMountPath(mount.name, rel);
        const directoryId = this.files.bindShareDirectory(ownerId, mount.id, path);
        if (!directoryId) return null;
        return this.insertShare(
          {
            id,
            ownerId,
            path,
            objectKey: null,
            directoryId,
            mountId: mount.id,
            version: '',
            createdBy: ownerId,
            passwordProof,
          },
          days,
        );
      });
    });
  }

  private insertShare(
    input: Pick<
      ShareRecord,
      'id' | 'ownerId' | 'path' | 'objectKey' | 'directoryId' | 'mountId' | 'version' | 'createdBy' | 'passwordProof'
    >,
    days: number,
  ): ShareRecord {
    const createdAt = Date.now();
    const expiresAt = createdAt + days * 86_400_000;
    const { id, ownerId, path, objectKey, directoryId, mountId, version, createdBy, passwordProof } = input;
    this.sql.exec(
      `INSERT INTO shares (id, ownerId, path, objectKey, directoryId, mountId, version, createdAt, createdBy, expiresAt, revoked, passwordProof)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
      id,
      ownerId,
      path,
      objectKey,
      directoryId,
      mountId,
      version,
      createdAt,
      createdBy,
      expiresAt,
      passwordProof,
    );
    return { ...input, createdAt, expiresAt, revoked: 0, views: 0 };
  }

  async getShare(id: string): Promise<ShareRecord | null> {
    return this.withShare(id, (share) => (share.directoryId && !this.directoryShareMount(share) ? null : share));
  }

  private async withShare<T>(id: string, read: (share: ShareRecord) => T | null): Promise<T | null> {
    const ownerId = this.shareOwner(id);
    if (!ownerId) return null;
    await this.files.recoverBeforeRead(ownerId);
    const share = this.sql
      .exec<ShareRecord>(
        `SELECT shares.*, accounts.username AS ownerUsername, directory.path AS directoryPath FROM shares
       LEFT JOIN private_entries AS file
         ON shares.directoryId IS NULL AND file.ownerId = shares.ownerId AND file.path = shares.path AND file.type = 'file'
         AND file.objectKey = shares.objectKey AND file.version = shares.version
         AND file.mountId = shares.mountId
       ${SHARE_DIRECTORY_JOIN}
       JOIN accounts ON accounts.id = shares.ownerId AND accounts.status = 'active'
       WHERE shares.id = ? AND (file.path IS NOT NULL OR directory.path IS NOT NULL)`,
        id,
      )
      .toArray()[0];
    return share ? read(share) : null;
  }

  private directoryShareMount(share: ShareRecord) {
    if (!share.directoryPath) return null;
    const target = this.locatePath('private', logicalCatalogPath(share.directoryPath));
    return target?.mount.id === share.mountId ? target.mount : null;
  }

  private withSharedDirectoryPath<T>(
    id: string,
    relativePath: string,
    read: (share: ShareRecord, path: string, mount: ResolvedMount) => T | null,
  ) {
    return this.withShare(id, (share) => {
      if (!share.directoryPath || share.revoked || share.expiresAt <= Date.now()) return null;
      const mount = this.directoryShareMount(share);
      if (!mount) return null;
      const relative = normalizeRel(relativePath);
      const path = relative ? `${share.directoryPath}/${relative}` : share.directoryPath;
      return read(share, path, mount);
    });
  }

  listSharedDirectory(id: string, relativePath: string, after: PrivateCursor | null) {
    return this.withSharedDirectoryPath(id, relativePath, ({ ownerId, mountId }, path) => {
      if (!this.files.hasFolder(ownerId, path, mountId)) return null;
      return this.files.list(ownerId, path, after, mountId);
    });
  }

  sharedDirectoryFile(id: string, relativePath: string) {
    return this.withSharedDirectoryPath(id, relativePath, ({ ownerId, mountId }, path, mount) => {
      const file = this.files.file(ownerId, path);
      return file?.mountId === mountId ? { ...file, prefixRevision: mount.prefixRevision } : null;
    });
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
        `SELECT shares.*, accounts.username AS ownerUsername, accounts.status AS ownerStatus, directory.path AS directoryPath FROM shares
       JOIN accounts ON accounts.id = shares.ownerId
       ${SHARE_DIRECTORY_JOIN}
       WHERE shares.seq < ? ${ownerId ? 'AND shares.ownerId = ?' : ''}
       ORDER BY shares.seq DESC LIMIT 21`,
        ...(ownerId ? [before ?? Number.MAX_SAFE_INTEGER, ownerId] : [before ?? Number.MAX_SAFE_INTEGER]),
      )
      .toArray();
    const page = rows.slice(0, 20);
    const shares = page.map(({ seq: _seq, ...share }) =>
      share.directoryId && !this.directoryShareMount(share) ? { ...share, directoryPath: null } : share,
    );
    return { shares, cursor: rows.length > 20 ? page[19].seq : null };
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
