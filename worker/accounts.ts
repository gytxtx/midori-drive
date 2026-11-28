import type { AccountRole } from '../shared/access';

export const ADMIN_ACCOUNT_ID = 'owner';

export type Account = {
  id: string;
  username: string;
  role: AccountRole;
};

export function addAccountColumn(
  sql: SqlStorage,
  table: 'sessions' | 'shares' | 'jobs',
  column: 'accountId' | 'createdBy',
): void {
  const columns = sql.exec<{ name: string }>(`PRAGMA table_info(${table})`).toArray();
  if (!columns.some((entry) => entry.name === column)) {
    // All records from the single-account version belong to the configured administrator.
    sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} TEXT NOT NULL DEFAULT '${ADMIN_ACCOUNT_ID}'`);
  }
}
