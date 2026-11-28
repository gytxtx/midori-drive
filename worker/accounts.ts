import type { AccountRole } from '../shared/access';
import { HttpError } from './http';

export const ADMIN_ACCOUNT_ID = 'owner';

export type AccountStatus = 'active' | 'disabled';

export type Account = {
  id: string;
  username: string;
  role: AccountRole;
  displayName: string | null;
  status: AccountStatus;
  mustChangePassword: boolean;
  quotaBytes: number | null;
};

export type AccountWithSecret = Account & { passwordHash: string | null };

const USERNAME_PATTERN = /^[^\s/\\\u0000-\u001f]{3,32}$/u;
export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export function normalizeUsername(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase();
}

export function assertUsername(raw: string): string {
  const username = normalizeUsername(raw);
  if (!USERNAME_PATTERN.test(username) || username === '.' || username === '..') {
    throw new HttpError(400, 'BAD_USERNAME', '用户名需为 3–32 个字符，且不能包含空白、斜杠或控制字符。');
  }
  return username;
}

export function assertPassword(raw: string): string {
  const password = String(raw ?? '');
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new HttpError(400, 'BAD_PASSWORD', `密码长度需在 ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} 个字符之间。`);
  }
  return password;
}

export function assertDisplayName(raw: string | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const value = String(raw).trim();
  if (!value) return null;
  if (value.length > 40 || /[\u0000-\u001f]/.test(value)) {
    throw new HttpError(400, 'BAD_DISPLAY_NAME', '显示名不能超过 40 个字符。');
  }
  return value;
}

export function assertQuotaBytes(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new HttpError(400, 'BAD_QUOTA', '容量限额必须是非负整数（字节）或留空。');
  }
  return value;
}

export function quotaExceeded(): HttpError {
  return new HttpError(409, 'QUOTA_EXCEEDED', '私有空间剩余容量不足，请释放空间或联系管理员调整限额。');
}

export function addAccountColumn(sql: SqlStorage, table: 'sessions' | 'shares' | 'jobs', column: 'accountId' | 'createdBy'): void {
  const columns = sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
  if (!columns.some((entry) => entry.name === column)) {
    // All records from the single-account version belong to the configured administrator.
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT NOT NULL DEFAULT '${ADMIN_ACCOUNT_ID}'`);
  }
}
