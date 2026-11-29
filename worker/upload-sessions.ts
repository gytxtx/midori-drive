import type { UploadedPart } from './backends/types';
import { ensureColumn } from './sql';
import type { UploadToken } from './upload-token';

export type UploadSession = {
  id: string;
  backendId: string;
  path: string;
  size: number;
  target: UploadToken;
  status: 'active' | 'completed' | 'canceling' | 'handoff_pending';
};

export type NewUploadSession = Omit<UploadSession, 'status'> & { resumeKey: string | null };
type SessionRow = Omit<UploadSession, 'target'> & { target: string };
type PartRow = { partNumber: number; etag: string };
export type UploadWorkResult = UploadedPart | 'completed' | 'aborted' | 'canceling';

// Part zero reserves the whole session for completion or cancellation.
const CLAIM_MS = 10 * 60_000;
// Cleanup runs in batches until it drains the backlog or spends its budget. The
// daily cron used to delete at most 32 sessions, while init allows 60/minute.
const CLEANUP_BATCH = 200;
const CLEANUP_CONCURRENCY = 8;
const CLEANUP_BUDGET_MS = 20_000;
const CLEANUP_RETRY_MS = 60 * 60_000;
// Abort retries back off to 6h and stop entirely once the session is old enough:
// a session that can never be aborted must not pin the backend forever.
const ABORT_MAX_ATTEMPTS = 8;
const ABORT_HARD_TTL_MS = 24 * 60 * 60_000;
const ABORT_BACKOFF_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 6 * 3_600_000];

function deserializeSession(row: SessionRow): UploadSession {
  return { ...row, target: JSON.parse(row.target) as UploadToken };
}

export class UploadSessions {
  private readonly sql: SqlStorage;

  constructor(private readonly storage: DurableObjectStorage) {
    this.sql = storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS upload_sessions (
      id TEXT PRIMARY KEY, backendId TEXT NOT NULL, path TEXT NOT NULL, size INTEGER NOT NULL,
      target TEXT NOT NULL, resumeKey TEXT, expiresAt INTEGER NOT NULL, retryAt INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', abort_attempts INTEGER NOT NULL DEFAULT 0
    )`);
    ensureColumn(this.sql, 'upload_sessions', 'abort_attempts', 'INTEGER NOT NULL DEFAULT 0');
    this.sql.exec('CREATE INDEX IF NOT EXISTS upload_resume ON upload_sessions (resumeKey, status, expiresAt)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS upload_cleanup ON upload_sessions (retryAt, expiresAt)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS upload_backend ON upload_sessions (backendId, status)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS upload_parts (
      sessionId TEXT NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
      partNumber INTEGER NOT NULL, etag TEXT NOT NULL, PRIMARY KEY (sessionId, partNumber)
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS upload_claims (
      sessionId TEXT NOT NULL REFERENCES upload_sessions(id) ON DELETE CASCADE,
      partNumber INTEGER NOT NULL, claimId TEXT NOT NULL, expiresAt INTEGER NOT NULL, PRIMARY KEY (sessionId, partNumber)
    )`);
  }

  get(id: string): UploadSession | null {
    const row = this.sql
      .exec<SessionRow>('SELECT id, backendId, path, size, status, target FROM upload_sessions WHERE id = ?', id)
      .toArray()[0];
    return row ? deserializeSession(row) : null;
  }

  find(resumeKey: string, now: number): UploadSession | null {
    const row = this.sql
      .exec<SessionRow>(
        `SELECT id, backendId, path, size, status, target FROM upload_sessions
         WHERE resumeKey = ? AND status = 'active' AND expiresAt > ? ORDER BY expiresAt DESC LIMIT 1`,
        resumeKey,
        now,
      )
      .toArray()[0];
    return row ? deserializeSession(row) : null;
  }

  create(input: NewUploadSession): UploadSession {
    return this.storage.transactionSync(() => {
      const { id, backendId, path, size, target, resumeKey } = input;
      const existing = resumeKey && this.find(resumeKey, Date.now());
      const expiresAt = target.exp * 1000;
      this.sql.exec(
        'INSERT INTO upload_sessions (id, backendId, path, size, target, resumeKey, expiresAt, retryAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id,
        backendId,
        path,
        size,
        JSON.stringify(target),
        existing ? null : resumeKey,
        expiresAt,
        expiresAt,
      );
      return existing || { id, backendId, path, size, target, status: 'active' };
    });
  }

  parts(id: string): UploadedPart[] {
    return this.sql.exec<PartRow>('SELECT partNumber, etag FROM upload_parts WHERE sessionId = ? ORDER BY partNumber', id).toArray();
  }

  claim(id: string, partNumber: number, allowExpired: boolean) {
    return this.storage.transactionSync(() => {
      const now = Date.now();
      const session = this.sql
        .exec<{ status: UploadSession['status']; expiresAt: number }>('SELECT status, expiresAt FROM upload_sessions WHERE id = ?', id)
        .toArray()[0];
      if (!session || (!allowExpired && session.expiresAt <= now)) {
        return { status: 'missing' } as const;
      }
      if (session.status === 'completed') return { status: 'completed' } as const;
      if (session.status === 'handoff_pending') return { status: 'missing' } as const;
      const existing = this.sql
        .exec<PartRow>('SELECT partNumber, etag FROM upload_parts WHERE sessionId = ? AND partNumber = ?', id, partNumber)
        .toArray()[0];
      if (existing) return { status: 'part', part: existing } as const;
      this.sql.exec('DELETE FROM upload_claims WHERE sessionId = ? AND expiresAt <= ?', id, now);
      const busy = this.sql
        .exec('SELECT 1 FROM upload_claims WHERE sessionId = ? AND (? = 0 OR partNumber IN (0, ?)) LIMIT 1', id, partNumber, partNumber)
        .toArray().length;
      if (busy) return { status: 'busy' } as const;
      const claimId = crypto.randomUUID();
      this.sql.exec('INSERT INTO upload_claims VALUES (?, ?, ?, ?)', id, partNumber, claimId, now + CLAIM_MS);
      return { status: 'claimed', claimId } as const;
    });
  }

  release(id: string, partNumber: number, claimId: string, result?: UploadWorkResult): boolean {
    return this.storage.transactionSync(() => {
      const { rowsWritten } = this.sql.exec(
        'DELETE FROM upload_claims WHERE sessionId = ? AND partNumber = ? AND claimId = ?',
        id,
        partNumber,
        claimId,
      );
      if (!rowsWritten) return false;
      if (result === 'completed') {
        this.sql.exec("UPDATE upload_sessions SET status = 'completed' WHERE id = ?", id);
        this.sql.exec('DELETE FROM upload_parts WHERE sessionId = ?', id);
      } else if (result === 'aborted') {
        this.sql.exec('DELETE FROM upload_sessions WHERE id = ?', id);
      } else if (result === 'canceling') {
        this.scheduleAbort(id);
      } else if (result) {
        this.sql.exec('INSERT INTO upload_parts (sessionId, partNumber, etag) VALUES (?, ?, ?)', id, result.partNumber, result.etag);
      }
      return true;
    });
  }

  /**
   * Only a live session may block backend credential changes or deletion.
   * Expired and canceling rows can linger while their abort is retried; they
   * must not make the backend permanently undeletable.
   */
  hasActiveForBackend(backendId: string, now = Date.now()): boolean {
    return (
      this.sql
        .exec("SELECT 1 FROM upload_sessions WHERE backendId = ? AND status = 'active' AND expiresAt > ? LIMIT 1", backendId, now)
        .toArray().length > 0
    );
  }

  async abort(session: UploadSession, abortProvider: (session: UploadSession) => Promise<void>) {
    this.scheduleAbort(session.id);
    const claim = this.claim(session.id, 0, true);
    if (claim.status !== 'claimed') return claim.status;
    let aborted = false;
    try {
      await abortProvider(session);
      aborted = true;
    } finally {
      this.release(session.id, 0, claim.claimId, aborted ? 'aborted' : undefined);
    }
    return 'aborted' as const;
  }

  private scheduleAbort(id: string) {
    const now = Date.now();
    this.sql.exec(
      "UPDATE upload_sessions SET status = 'canceling', expiresAt = MIN(expiresAt, ?), retryAt = MIN(retryAt, ?) WHERE id = ? AND status = 'active'",
      now,
      now,
      id,
    );
  }

  /**
   * Aborts expired sessions until the backlog is drained or the time budget is
   * spent. Returns how many session rows this run handled (completed rows
   * removed plus aborts attempted) so tests can assert throughput.
   *
   * When an abort keeps failing, `onGiveUp` receives the session after its row
   * is durably marked for handoff. The row is removed only after the provider
   * multipart is accepted by the queue that can keep retrying it.
   */
  async cleanup(
    now: number,
    abortProvider: (session: UploadSession) => Promise<void>,
    onGiveUp?: (session: UploadSession) => Promise<void>,
  ): Promise<number> {
    let cleaned = this.sql.exec(
      "DELETE FROM upload_sessions WHERE id IN (SELECT id FROM upload_sessions WHERE status = 'completed' AND expiresAt <= ? LIMIT 512)",
      now,
    ).rowsWritten;
    const deadline = Date.now() + CLEANUP_BUDGET_MS;
    while (Date.now() < deadline) {
      const rows = this.sql
        .exec<SessionRow>(
          `SELECT id, backendId, path, size, status, target FROM upload_sessions
           WHERE status != 'completed' AND retryAt <= ? AND expiresAt <= ? ORDER BY retryAt, expiresAt LIMIT ?`,
          now,
          now,
          CLEANUP_BATCH,
        )
        .toArray();
      if (!rows.length) break;
      for (let offset = 0; offset < rows.length; offset += CLEANUP_CONCURRENCY) {
        await Promise.all(
          rows.slice(offset, offset + CLEANUP_CONCURRENCY).map(async (row) => {
            const session = deserializeSession(row);
            cleaned += 1;
            if (row.status === 'handoff_pending') {
              await this.handOff(session, now, onGiveUp);
              return;
            }
            try {
              const result = await this.abort(session, abortProvider);
              if (result === 'completed') {
                this.sql.exec("DELETE FROM upload_sessions WHERE id = ? AND status = 'completed'", row.id);
              } else if (result === 'busy') {
                this.deferCleanup(row.id, now);
              }
            } catch (error) {
              const outcome = this.recordAbortFailure(row.id, now);
              console.error(
                'Unable to abort expired multipart upload',
                row.id,
                outcome === 'handoff' ? '(handing off)' : '(will retry)',
                error,
              );
              if (outcome === 'handoff') await this.handOff(session, now, onGiveUp);
            }
          }),
        );
      }
      if (rows.length < CLEANUP_BATCH) break;
    }
    return cleaned;
  }

  private async handOff(session: UploadSession, now: number, onGiveUp?: (session: UploadSession) => Promise<void>): Promise<void> {
    try {
      if (!onGiveUp) throw new Error('Multipart abort handoff is unavailable');
      await onGiveUp(session);
      this.sql.exec("DELETE FROM upload_sessions WHERE id = ? AND status = 'handoff_pending'", session.id);
    } catch (error) {
      this.deferCleanup(session.id, now);
      console.error('Unable to hand off an orphaned multipart upload abort', session.id, error);
    }
  }

  private deferCleanup(id: string, now: number) {
    this.sql.exec('UPDATE upload_sessions SET retryAt = MAX(retryAt, ?) WHERE id = ?', now + CLEANUP_RETRY_MS, id);
  }

  /**
   * Counts a failed abort and either schedules the next retry or durably marks
   * the session for queue handoff. `expiresAt` is clamped to the cancel time by
   * scheduleAbort(), so the hard TTL effectively means "24h after expiry or cancellation".
   */
  private recordAbortFailure(id: string, now: number): 'retry' | 'handoff' | 'missing' {
    const row = this.sql
      .exec<{ attempts: number; expiresAt: number }>('SELECT abort_attempts AS attempts, expiresAt FROM upload_sessions WHERE id = ?', id)
      .toArray()[0];
    if (!row) return 'missing';
    const attempts = row.attempts + 1;
    if (attempts >= ABORT_MAX_ATTEMPTS || now >= row.expiresAt + ABORT_HARD_TTL_MS) {
      this.sql.exec(
        "UPDATE upload_sessions SET status = 'handoff_pending', abort_attempts = ?, retryAt = ? WHERE id = ?",
        attempts,
        now,
        id,
      );
      return 'handoff';
    }
    const delay = ABORT_BACKOFF_MS[Math.min(attempts - 1, ABORT_BACKOFF_MS.length - 1)]!;
    this.sql.exec('UPDATE upload_sessions SET abort_attempts = ?, retryAt = ? WHERE id = ?', attempts, now + delay, id);
    return 'retry';
  }
}
