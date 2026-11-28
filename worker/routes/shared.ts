import type { Account } from '../accounts';
import { bytesToHex, sha256 } from '../crypto';
import { encoder } from '../limits';

export function accountPayload(account: Account) {
  return {
    id: account.id,
    username: account.username,
    displayName: account.displayName,
    role: account.role,
    status: account.status,
    mustChangePassword: account.mustChangePassword,
    quotaBytes: account.quotaBytes,
  };
}

export async function inviteCodeHash(code: string): Promise<string> {
  return bytesToHex(await sha256(encoder.encode(code)));
}
